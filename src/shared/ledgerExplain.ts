import type {
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberRecord,
  SettlementRecord,
  SuggestedTransfer,
  TripComputedSummary,
} from './types';

export interface PairBillItem {
  expenseId: string;
  title: string;
  date: string;
  totalAmountMinor: number;
  amountMinor: number; // What the debtor owes the creditor on this single bill
}

/**
 * Exact bilateral breakdown between `memberA` and `memberB`:
 * - aOwesBItems: bills where B paid upfront and A used/shared a portion
 * - bOwesAItems: bills where A paid upfront and B used/shared a portion (offset!)
 * - aSentToB / bSentToA: recorded cash/UPI settlements
 *
 * Sign convention:
 * - netAOwesBMinor > 0  =>  A owes B (A must pay B)
 * - netAOwesBMinor < 0  =>  B owes A (B must pay A)
 */
export interface PairwiseBreakdown {
  memberAId: string;
  memberAName: string;
  memberATone: MemberRecord['avatarTone'];
  memberBId: string;
  memberBName: string;
  memberBTone: MemberRecord['avatarTone'];
  aOwesBItems: PairBillItem[];
  bOwesAItems: PairBillItem[];
  grossAOwesBMinor: number;
  grossBOwesAMinor: number;
  offsetAmountMinor: number; // min(grossAOwesB, grossBOwesA) — cancelled between them!
  aSentToBMinor: number;
  bSentToAMinor: number;
  aSentSettlements: SettlementRecord[];
  bSentSettlements: SettlementRecord[];
  netBeforeSettlementsMinor: number; // grossAOwesB - grossBOwesA
  netAOwesBMinor: number; // grossAOwesB - grossBOwesA - aSentToB + bSentToA
}

export interface ExpenseMemberEffect {
  memberId: string;
  memberName: string;
  memberTone: MemberRecord['avatarTone'];
  paidMinor: number;
  shareMinor: number;
  netMinor: number; // paidMinor - shareMinor
  isSelected: boolean;
  /** Who this member primarily owes on this specific bill (when netMinor < 0) */
  owesToNames: string[];
  /** Whether this debtor also paid a DIFFERENT bill that the payer shared (offset hint) */
  offsetNote?: string;
}

export interface ExpenseExplanation {
  expense: ExpenseRecord;
  payers: Array<{ member: MemberRecord; amountMinor: number }>;
  memberEffects: ExpenseMemberEffect[];
  selectedCount: number;
  equalShareMinor: number | null; // non-null if splitMode === 'equal' and all selected share within 1 minor unit
}

export interface TransferExplanation {
  transfer: SuggestedTransfer;
  direct: PairwiseBreakdown;
  /** Difference between final simplified transfer and the direct pairwise net. */
  groupAdjustmentMinor: number; // transfer.amountMinor - Math.max(0, direct.netAOwesBMinor)
  isSimplified: boolean;
}

/**
 * Allocates each expense's shares proportionally to its payers so multi-payer bills
 * never double-count or drop a single minor unit.
 * Remainder paise/cents go deterministically to the largest payer.
 */
function attributeExpensePairDebts(
  expense: ExpenseRecord,
  expParticipants: ExpenseParticipantRecord[],
  memberIds: Set<string>
): Array<{ fromId: string; toId: string; amountMinor: number }> {
  const activePayers = expense.payers.filter((p) => p.amountMinor > 0 && memberIds.has(p.memberId));
  const totalPaid = activePayers.reduce((s, p) => s + p.amountMinor, 0);
  if (totalPaid <= 0 || activePayers.length === 0) return [];

  const rows: Array<{ fromId: string; toId: string; amountMinor: number }> = [];

  for (const part of expParticipants) {
    if (!part.isSelected || part.shareAmountMinor <= 0 || !memberIds.has(part.memberId)) continue;

    // Single payer fast-path (exact, zero rounding needed)
    if (activePayers.length === 1) {
      const payerId = activePayers[0].memberId;
      if (payerId !== part.memberId) {
        rows.push({ fromId: part.memberId, toId: payerId, amountMinor: part.shareAmountMinor });
      }
      continue;
    }

    // Multi-payer proportional attribution with largest-remainder rounding
    const raw = activePayers.map((payer) => {
      const exact = (part.shareAmountMinor * payer.amountMinor) / totalPaid;
      const floorVal = Math.floor(exact);
      return { memberId: payer.memberId, floorVal, frac: exact - floorVal, paid: payer.amountMinor };
    });

    const floorSum = raw.reduce((s, r) => s + r.floorVal, 0);
    let rem = part.shareAmountMinor - floorSum;
    const ranked = [...raw].sort(
      (a, b) => b.frac - a.frac || b.paid - a.paid || a.memberId.localeCompare(b.memberId)
    );
    for (let i = 0; i < rem; i++) {
      ranked[i].floorVal += 1;
    }

    for (const r of ranked) {
      if (r.memberId !== part.memberId && r.floorVal > 0) {
        rows.push({ fromId: part.memberId, toId: r.memberId, amountMinor: r.floorVal });
      }
    }
  }

  return rows;
}

/**
 * Computes exact pairwise bill-and-offset breakdown for memberA vs memberB.
 */
export function computePairwiseBreakdown(params: {
  memberA: MemberRecord;
  memberB: MemberRecord;
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
}): PairwiseBreakdown {
  const { memberA, memberB, expenses, participants, settlements } = params;
  const memberIds = new Set([memberA.id, memberB.id]);

  // Build map of expenseId -> participants
  const partsByExp = new Map<string, ExpenseParticipantRecord[]>();
  for (const p of participants) {
    const list = partsByExp.get(p.expenseId) ?? [];
    list.push(p);
    partsByExp.set(p.expenseId, list);
  }

  // Track all member IDs appearing in expenses so multi-payer ratios stay accurate
  const allExpMemberIds = new Set<string>(memberIds);
  for (const e of expenses) {
    for (const p of e.payers) allExpMemberIds.add(p.memberId);
  }
  for (const p of participants) allExpMemberIds.add(p.memberId);

  const aOwesBItems: PairBillItem[] = [];
  const bOwesAItems: PairBillItem[] = [];

  const chronological = [...expenses].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  );

  for (const exp of chronological) {
    const expParts = partsByExp.get(exp.id) ?? [];
    const debts = attributeExpensePairDebts(exp, expParts, allExpMemberIds);

    let aToB = 0;
    let bToA = 0;
    for (const d of debts) {
      if (d.fromId === memberA.id && d.toId === memberB.id) aToB += d.amountMinor;
      else if (d.fromId === memberB.id && d.toId === memberA.id) bToA += d.amountMinor;
    }

    if (aToB > 0) {
      aOwesBItems.push({
        expenseId: exp.id,
        title: exp.title,
        date: exp.date,
        totalAmountMinor: exp.totalAmountMinor,
        amountMinor: aToB,
      });
    }
    if (bToA > 0) {
      bOwesAItems.push({
        expenseId: exp.id,
        title: exp.title,
        date: exp.date,
        totalAmountMinor: exp.totalAmountMinor,
        amountMinor: bToA,
      });
    }
  }

  const grossAOwesBMinor = aOwesBItems.reduce((s, x) => s + x.amountMinor, 0);
  const grossBOwesAMinor = bOwesAItems.reduce((s, x) => s + x.amountMinor, 0);
  const offsetAmountMinor = Math.min(grossAOwesBMinor, grossBOwesAMinor);

  const aSentSettlements = settlements.filter(
    (s) => s.fromMemberId === memberA.id && s.toMemberId === memberB.id
  );
  const bSentSettlements = settlements.filter(
    (s) => s.fromMemberId === memberB.id && s.toMemberId === memberA.id
  );

  const aSentToBMinor = aSentSettlements.reduce((s, x) => s + x.amountMinor, 0);
  const bSentToAMinor = bSentSettlements.reduce((s, x) => s + x.amountMinor, 0);

  const netBeforeSettlementsMinor = grossAOwesBMinor - grossBOwesAMinor;
  const netAOwesBMinor = netBeforeSettlementsMinor - aSentToBMinor + bSentToAMinor;

  return {
    memberAId: memberA.id,
    memberAName: memberA.name,
    memberATone: memberA.avatarTone,
    memberBId: memberB.id,
    memberBName: memberB.name,
    memberBTone: memberB.avatarTone,
    aOwesBItems,
    bOwesAItems,
    grossAOwesBMinor,
    grossBOwesAMinor,
    offsetAmountMinor,
    aSentToBMinor,
    bSentToAMinor,
    aSentSettlements,
    bSentSettlements,
    netBeforeSettlementsMinor,
    netAOwesBMinor,
  };
}

/**
 * Computes pairwise breakdowns for a single focused member against every other member
 * that has any shared bill or settlement history.
 */
export function computeMemberPairwiseList(params: {
  member: MemberRecord;
  members: MemberRecord[];
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
}): PairwiseBreakdown[] {
  const { member, members, expenses, participants, settlements } = params;
  const list: PairwiseBreakdown[] = [];

  for (const other of members) {
    if (other.id === member.id) continue;
    const pair = computePairwiseBreakdown({
      memberA: member,
      memberB: other,
      expenses,
      participants,
      settlements,
    });
    const hasActivity =
      pair.grossAOwesBMinor > 0 ||
      pair.grossBOwesAMinor > 0 ||
      pair.aSentToBMinor > 0 ||
      pair.bSentToAMinor > 0;
    if (hasActivity) list.push(pair);
  }

  return list.sort((a, b) => Math.abs(b.netAOwesBMinor) - Math.abs(a.netAOwesBMinor));
}

/**
 * Explains every suggested minimum transfer with exact bilateral bills + offset + any
 * 3-way group simplification adjustment.
 */
export function explainSuggestedTransfers(params: {
  summary: TripComputedSummary;
  members: MemberRecord[];
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
}): TransferExplanation[] {
  const { summary, members, expenses, participants, settlements } = params;
  const memberById = new Map(members.map((m) => [m.id, m]));

  return summary.suggestedTransfers.map((transfer) => {
    const fromM = memberById.get(transfer.fromMemberId);
    const toM = memberById.get(transfer.toMemberId);

    const direct: PairwiseBreakdown =
      fromM && toM
        ? computePairwiseBreakdown({
            memberA: fromM,
            memberB: toM,
            expenses,
            participants,
            settlements,
          })
        : {
            memberAId: transfer.fromMemberId,
            memberAName: transfer.fromMemberName,
            memberATone: 'rose',
            memberBId: transfer.toMemberId,
            memberBName: transfer.toMemberName,
            memberBTone: 'mint',
            aOwesBItems: [],
            bOwesAItems: [],
            grossAOwesBMinor: 0,
            grossBOwesAMinor: 0,
            offsetAmountMinor: 0,
            aSentToBMinor: 0,
            bSentToAMinor: 0,
            aSentSettlements: [],
            bSentSettlements: [],
            netBeforeSettlementsMinor: 0,
            netAOwesBMinor: 0,
          };

    const directOwed = direct.netAOwesBMinor;
    const groupAdjustmentMinor = transfer.amountMinor - directOwed;
    const isSimplified = Math.abs(groupAdjustmentMinor) > 0;

    return {
      transfer,
      direct,
      groupAdjustmentMinor,
      isSimplified,
    };
  });
}

/**
 * Explains every individual expense cleanly:
 * who paid upfront, every member's share, their net effect on THIS bill,
 * and whether a cross-bill offset exists with the bill's payer.
 */
export function explainExpenses(params: {
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  members: MemberRecord[];
  settlements: SettlementRecord[];
}): Map<string, ExpenseExplanation> {
  const { expenses, participants, members, settlements } = params;
  const memberById = new Map(members.map((m) => [m.id, m]));
  const partsByExp = new Map<string, ExpenseParticipantRecord[]>();
  for (const p of participants) {
    const list = partsByExp.get(p.expenseId) ?? [];
    list.push(p);
    partsByExp.set(p.expenseId, list);
  }

  // Pre-compute pairwise net offsets so each bill can hint if a debtor also paid other bills
  const offsetMap = new Map<string, number>(); // `${debtorId}->${payerId}` => payer also owes debtor this much
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const pair = computePairwiseBreakdown({
        memberA: members[i],
        memberB: members[j],
        expenses,
        participants,
        settlements,
      });
      if (pair.grossBOwesAMinor > 0) {
        offsetMap.set(`${members[i].id}->${members[j].id}`, pair.grossBOwesAMinor);
      }
      if (pair.grossAOwesBMinor > 0) {
        offsetMap.set(`${members[j].id}->${members[i].id}`, pair.grossAOwesBMinor);
      }
    }
  }

  const result = new Map<string, ExpenseExplanation>();

  for (const expense of expenses) {
    const expParts = partsByExp.get(expense.id) ?? [];
    const partByMember = new Map(expParts.map((p) => [p.memberId, p]));

    const payers = expense.payers
      .filter((p) => p.amountMinor > 0)
      .map((p) => {
        const m = memberById.get(p.memberId);
        return m ? { member: m, amountMinor: p.amountMinor } : null;
      })
      .filter((x): x is { member: MemberRecord; amountMinor: number } => Boolean(x));

    const payerNames = payers.map((p) => p.member.name);
    const payerIds = new Set(payers.map((p) => p.member.id));

    const memberEffects: ExpenseMemberEffect[] = [];
    let selectedCount = 0;
    const selectedShares: number[] = [];

    for (const member of members) {
      const paidMinor = expense.payers
        .filter((p) => p.memberId === member.id && p.amountMinor > 0)
        .reduce((s, p) => s + p.amountMinor, 0);
      const part = partByMember.get(member.id);
      const isSelected = Boolean(part?.isSelected && (part.shareAmountMinor ?? 0) > 0);
      const shareMinor = isSelected ? part!.shareAmountMinor : 0;

      if (isSelected) {
        selectedCount += 1;
        selectedShares.push(shareMinor);
      }

      if (paidMinor === 0 && !isSelected) continue;

      const netMinor = paidMinor - shareMinor;
      let offsetNote: string | undefined;
      if (netMinor < 0) {
        // Check if this debtor paid another bill that one of this bill's payers shared
        const offsettingPayer = payers.find(
          (p) => !payerIds.has(member.id) && (offsetMap.get(`${member.id}->${p.member.id}`) ?? 0) > 0
        );
        if (offsettingPayer) {
          offsetNote = `Offset in balance (${member.name} paid other bills for ${offsettingPayer.member.name})`;
        }
      }

      memberEffects.push({
        memberId: member.id,
        memberName: member.name,
        memberTone: member.avatarTone,
        paidMinor,
        shareMinor,
        netMinor,
        isSelected,
        owesToNames: netMinor < 0 ? payerNames.filter((n) => n !== member.name) : [],
        offsetNote,
      });
    }

    // Sort: payers first, then debtors descending by share
    memberEffects.sort((a, b) => b.netMinor - a.netMinor || b.shareMinor - a.shareMinor);

    let equalShareMinor: number | null = null;
    if (expense.splitMode === 'equal' && selectedShares.length > 0) {
      const min = Math.min(...selectedShares);
      const max = Math.max(...selectedShares);
      if (max - min <= 1) equalShareMinor = selectedShares[0];
    }

    result.set(expense.id, {
      expense,
      payers,
      memberEffects,
      selectedCount,
      equalShareMinor,
    });
  }

  return result;
}
