import type {
  CategoryBreakdownItem,
  CurrencyCode,
  ExpenseCategory,
  ExpenseItemLine,
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberBalanceSummary,
  MemberItemizedExpense,
  MemberRecord,
  SettlementRecord,
  SplitMode,
  SuggestedTransfer,
  TripComputedSummary,
  TripRecord,
} from './types';

export const CURRENCY_META: Record<CurrencyCode, { symbol: string; locale: string; label: string }> = {
  INR: { symbol: '₹', locale: 'en-IN', label: '₹ INR' },
  USD: { symbol: '$', locale: 'en-US', label: '$ USD' },
  EUR: { symbol: '€', locale: 'de-DE', label: '€ EUR' },
  GBP: { symbol: '£', locale: 'en-GB', label: '£ GBP' },
};

export function toMinorUnits(majorAmount: number): number {
  if (!Number.isFinite(majorAmount)) return 0;
  return Math.round(majorAmount * 100);
}

export function fromMinorUnits(minorAmount: number): number {
  return minorAmount / 100;
}

export function formatMoney(
  minorAmount: number,
  currency: CurrencyCode = 'INR',
  options?: { signed?: boolean; showZeroDecimals?: boolean }
): string {
  const { symbol, locale } = CURRENCY_META[currency];
  const isNegative = minorAmount < 0;
  const absMinor = Math.abs(Math.round(minorAmount));
  const major = absMinor / 100;
  const hasCents = absMinor % 100 !== 0;

  const formatted = major.toLocaleString(locale, {
    minimumFractionDigits: hasCents || options?.showZeroDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });

  if (options?.signed) {
    if (absMinor === 0) return `${symbol}0`;
    return `${isNegative ? '-' : '+'}${symbol}${formatted}`;
  }
  return `${isNegative ? '-' : ''}${symbol}${formatted}`;
}

export function formatMajorInput(minorAmount: number): string {
  if (minorAmount === 0) return '0';
  const val = minorAmount / 100;
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

export function getCurrencySymbol(currency: CurrencyCode): string {
  return CURRENCY_META[currency].symbol;
}

export interface ComputedShareResult {
  sharesByMemberId: Record<string, number>;
  selectedMemberIds: string[];
  remainderDistributedMinor: number;
  isValid: boolean;
  validationError?: string;
}

/**
 * Deterministic equal split across ONLY the selected members.
 * Formula: base = floor(total / k), remainder = total - base * k.
 * First `remainder` selected members (sorted deterministically by memberId) receive +1 minor unit.
 * All unselected members strictly receive 0.
 */
export function splitEqualMinor(
  totalAmountMinor: number,
  allMemberIds: string[],
  selectedMemberIds: string[]
): ComputedShareResult {
  const safeTotal = Math.max(0, Math.round(totalAmountMinor));
  const selectedSet = new Set(selectedMemberIds.filter((id) => allMemberIds.includes(id)));
  const orderedSelected = Array.from(selectedSet).sort();

  const sharesByMemberId: Record<string, number> = {};
  for (const id of allMemberIds) {
    sharesByMemberId[id] = 0;
  }

  if (orderedSelected.length === 0) {
    return {
      sharesByMemberId,
      selectedMemberIds: [],
      remainderDistributedMinor: 0,
      isValid: safeTotal === 0,
      validationError: safeTotal > 0 ? 'Select at least one member for the split.' : undefined,
    };
  }

  const count = orderedSelected.length;
  const baseShare = Math.floor(safeTotal / count);
  const remainder = safeTotal - baseShare * count;

  for (let i = 0; i < count; i++) {
    const memberId = orderedSelected[i];
    sharesByMemberId[memberId] = baseShare + (i < remainder ? 1 : 0);
  }

  return {
    sharesByMemberId,
    selectedMemberIds: orderedSelected,
    remainderDistributedMinor: remainder,
    isValid: true,
  };
}

/**
 * Exact split across selected members. Unselected members always receive 0.
 */
export function splitExactMinor(
  totalAmountMinor: number,
  allMemberIds: string[],
  selectedMemberIds: string[],
  exactByMemberMinor: Record<string, number>
): ComputedShareResult {
  const safeTotal = Math.max(0, Math.round(totalAmountMinor));
  const selectedSet = new Set(selectedMemberIds.filter((id) => allMemberIds.includes(id)));

  const sharesByMemberId: Record<string, number> = {};
  let allocated = 0;

  for (const id of allMemberIds) {
    if (selectedSet.has(id)) {
      const value = Math.max(0, Math.round(exactByMemberMinor[id] ?? 0));
      sharesByMemberId[id] = value;
      allocated += value;
    } else {
      sharesByMemberId[id] = 0;
    }
  }

  const diff = safeTotal - allocated;
  return {
    sharesByMemberId,
    selectedMemberIds: Array.from(selectedSet),
    remainderDistributedMinor: 0,
    isValid: diff === 0 && (safeTotal === 0 || selectedSet.size > 0),
    validationError:
      diff !== 0
        ? `Exact split amounts are ${diff > 0 ? 'short' : 'over'} by ${(Math.abs(diff) / 100).toFixed(2)}.`
        : undefined,
  };
}

/**
 * Percentage split using basis points (10000 bps = 100.00%) with deterministic
 * largest-remainder rounding so shares strictly sum to totalAmountMinor.
 */
export function splitPercentMinor(
  totalAmountMinor: number,
  allMemberIds: string[],
  selectedMemberIds: string[],
  percentByMember: Record<string, number> // 0–100 numbers
): ComputedShareResult {
  const safeTotal = Math.max(0, Math.round(totalAmountMinor));
  const selectedSet = new Set(selectedMemberIds.filter((id) => allMemberIds.includes(id)));
  const orderedSelected = Array.from(selectedSet).sort();

  const sharesByMemberId: Record<string, number> = {};
  for (const id of allMemberIds) {
    sharesByMemberId[id] = 0;
  }

  if (orderedSelected.length === 0) {
    return {
      sharesByMemberId,
      selectedMemberIds: [],
      remainderDistributedMinor: 0,
      isValid: safeTotal === 0,
      validationError: safeTotal > 0 ? 'Select at least one member for the split.' : undefined,
    };
  }

  let totalBps = 0;
  const rawAllocations: Array<{ memberId: string; floorVal: number; frac: number }> = [];
  let floorSum = 0;

  for (const memberId of orderedSelected) {
    const pct = Math.max(0, Number(percentByMember[memberId] ?? 0));
    const bps = Math.round(pct * 100);
    totalBps += bps;
    const exact = (safeTotal * bps) / 10000;
    const floorVal = Math.floor(exact);
    floorSum += floorVal;
    rawAllocations.push({ memberId, floorVal, frac: exact - floorVal });
  }

  if (totalBps !== 10000) {
    for (const row of rawAllocations) {
      sharesByMemberId[row.memberId] = row.floorVal;
    }
    return {
      sharesByMemberId,
      selectedMemberIds: orderedSelected,
      remainderDistributedMinor: 0,
      isValid: false,
      validationError: `Percentages must sum to 100% (currently ${(totalBps / 100).toFixed(2)}%).`,
    };
  }

  const remainder = safeTotal - floorSum;
  // Deterministic largest-remainder sort, tie-breaking by memberId
  const ranked = [...rawAllocations].sort((a, b) => {
    if (b.frac !== a.frac) return b.frac - a.frac;
    return a.memberId.localeCompare(b.memberId);
  });

  for (const row of rawAllocations) {
    sharesByMemberId[row.memberId] = row.floorVal;
  }
  for (let i = 0; i < remainder; i++) {
    sharesByMemberId[ranked[i].memberId] += 1;
  }

  return {
    sharesByMemberId,
    selectedMemberIds: orderedSelected,
    remainderDistributedMinor: remainder,
    isValid: true,
  };
}

/**
 * Item-wise split rolls up each line item across its selected members using equal deterministic split.
 */
export function splitItemWiseMinor(
  totalAmountMinor: number,
  allMemberIds: string[],
  items: ExpenseItemLine[]
): ComputedShareResult {
  const safeTotal = Math.max(0, Math.round(totalAmountMinor));
  const sharesByMemberId: Record<string, number> = {};
  for (const id of allMemberIds) {
    sharesByMemberId[id] = 0;
  }

  if (!items || items.length === 0) {
    return {
      sharesByMemberId,
      selectedMemberIds: [],
      remainderDistributedMinor: 0,
      isValid: safeTotal === 0,
      validationError: safeTotal > 0 ? 'Add at least one line item.' : undefined,
    };
  }

  let itemsSum = 0;
  let totalRemainder = 0;
  const activeMembers = new Set<string>();

  for (const item of items) {
    const itemAmt = Math.max(0, Math.round(item.amountMinor));
    itemsSum += itemAmt;
    const validAssignees = item.memberIds.filter((id) => allMemberIds.includes(id));
    if (validAssignees.length === 0 && itemAmt > 0) {
      return {
        sharesByMemberId,
        selectedMemberIds: Array.from(activeMembers),
        remainderDistributedMinor: totalRemainder,
        isValid: false,
        validationError: `Assign at least one member to "${item.label || 'Untitled item'}".`,
      };
    }
    const lineSplit = splitEqualMinor(itemAmt, allMemberIds, validAssignees);
    totalRemainder += lineSplit.remainderDistributedMinor;
    for (const id of validAssignees) {
      activeMembers.add(id);
      sharesByMemberId[id] += lineSplit.sharesByMemberId[id];
    }
  }

  const diff = safeTotal - itemsSum;
  return {
    sharesByMemberId,
    selectedMemberIds: Array.from(activeMembers).sort(),
    remainderDistributedMinor: totalRemainder,
    isValid: diff === 0,
    validationError:
      diff !== 0
        ? `Item totals differ from expense amount by ${(Math.abs(diff) / 100).toFixed(2)}.`
        : undefined,
  };
}

export function buildParticipantRecords(params: {
  tripId: string;
  expenseId: string;
  splitMode: SplitMode;
  totalAmountMinor: number;
  allMemberIds: string[];
  selectedMemberIds: string[];
  exactByMemberMinor?: Record<string, number>;
  percentByMember?: Record<string, number>;
  items?: ExpenseItemLine[];
  nowIso?: string;
}): { participants: ExpenseParticipantRecord[]; result: ComputedShareResult } {
  const {
    tripId,
    expenseId,
    splitMode,
    totalAmountMinor,
    allMemberIds,
    selectedMemberIds,
    exactByMemberMinor = {},
    percentByMember = {},
    items = [],
    nowIso = new Date().toISOString(),
  } = params;

  let result: ComputedShareResult;
  if (splitMode === 'exact') {
    result = splitExactMinor(totalAmountMinor, allMemberIds, selectedMemberIds, exactByMemberMinor);
  } else if (splitMode === 'percent') {
    result = splitPercentMinor(totalAmountMinor, allMemberIds, selectedMemberIds, percentByMember);
  } else if (splitMode === 'item_wise') {
    result = splitItemWiseMinor(totalAmountMinor, allMemberIds, items);
  } else {
    result = splitEqualMinor(totalAmountMinor, allMemberIds, selectedMemberIds);
  }

  const selectedSet = new Set(result.selectedMemberIds);
  const participants: ExpenseParticipantRecord[] = allMemberIds.map((memberId) => ({
    id: `${expenseId}:${memberId}`,
    tripId,
    expenseId,
    memberId,
    isSelected: selectedSet.has(memberId),
    shareAmountMinor: selectedSet.has(memberId) ? result.sharesByMemberId[memberId] ?? 0 : 0,
    percentBps:
      splitMode === 'percent' && selectedSet.has(memberId)
        ? Math.round((percentByMember[memberId] ?? 0) * 100)
        : undefined,
    updatedAt: nowIso,
    syncStatus: 'pending',
  }));

  return { participants, result };
}

/**
 * Greedy minimum-cash-flow settlement algorithm.
 * Minimizes the number of transfers required to bring all members to net ₹0.
 */
export function computeMinimumTransfers(
  balances: Array<{ memberId: string; memberName: string; netBalanceMinor: number }>
): SuggestedTransfer[] {
  const debtors = balances
    .filter((b) => b.netBalanceMinor < 0)
    .map((b) => ({ ...b, remaining: -b.netBalanceMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.memberName.localeCompare(b.memberName));

  const creditors = balances
    .filter((b) => b.netBalanceMinor > 0)
    .map((b) => ({ ...b, remaining: b.netBalanceMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.memberName.localeCompare(b.memberName));

  const transfers: SuggestedTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = Math.min(debtor.remaining, creditor.remaining);

    if (amount > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        fromMemberName: debtor.memberName,
        toMemberId: creditor.memberId,
        toMemberName: creditor.memberName,
        amountMinor: amount,
      });
    }

    debtor.remaining -= amount;
    creditor.remaining -= amount;

    if (debtor.remaining === 0) i++;
    if (creditor.remaining === 0) j++;
  }

  return transfers;
}

/**
 * Computes full financial state for a trip directly from normalized relational records.
 * Crucially, adding a new member mid-trip NEVER corrupts prior expense splits because
 * historical expense_participants rows remain untouched (missing rows imply ₹0 share).
 */
export function computeTripSummary(params: {
  trip: TripRecord;
  members: MemberRecord[];
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
}): TripComputedSummary {
  const { trip, members, expenses, participants, settlements } = params;

  const totalSpendMinor = expenses.reduce((sum, e) => sum + e.totalAmountMinor, 0);
  const totalSettledMinor = settlements.reduce((sum, s) => sum + s.amountMinor, 0);
  const memberCount = members.length;
  const perPersonAverageMinor =
    memberCount > 0 ? Math.round(totalSpendMinor / memberCount) : 0;

  const participantsByExpense = new Map<string, ExpenseParticipantRecord[]>();
  for (const p of participants) {
    const list = participantsByExpense.get(p.expenseId) ?? [];
    list.push(p);
    participantsByExpense.set(p.expenseId, list);
  }

  const paidMap = new Map<string, number>();
  const shareMap = new Map<string, number>();
  const settledOutMap = new Map<string, number>();
  const settledInMap = new Map<string, number>();
  const paidItemsMap = new Map<string, MemberItemizedExpense[]>();
  const owedItemsMap = new Map<string, MemberItemizedExpense[]>();
  const memberSettlementsMap = new Map<string, SettlementRecord[]>();

  for (const m of members) {
    paidMap.set(m.id, 0);
    shareMap.set(m.id, 0);
    settledOutMap.set(m.id, 0);
    settledInMap.set(m.id, 0);
    paidItemsMap.set(m.id, []);
    owedItemsMap.set(m.id, []);
    memberSettlementsMap.set(m.id, []);
  }

  const categoryTotals = new Map<ExpenseCategory, { totalMinor: number; count: number }>();
  const expensesByDate: Record<string, ExpenseRecord[]> = {};

  const sortedExpenses = [...expenses].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
  );

  for (const exp of sortedExpenses) {
    // Category aggregation
    const prevCat = categoryTotals.get(exp.category) ?? { totalMinor: 0, count: 0 };
    categoryTotals.set(exp.category, {
      totalMinor: prevCat.totalMinor + exp.totalAmountMinor,
      count: prevCat.count + 1,
    });

    // Date grouping
    if (!expensesByDate[exp.date]) expensesByDate[exp.date] = [];
    expensesByDate[exp.date].push(exp);

    const expParticipants = participantsByExpense.get(exp.id) ?? [];
    const selectedParticipants = expParticipants.filter((p) => p.isSelected && p.shareAmountMinor > 0);
    const selectedCount = selectedParticipants.length;

    // Payers
    for (const payer of exp.payers) {
      if (payer.amountMinor <= 0) continue;
      paidMap.set(payer.memberId, (paidMap.get(payer.memberId) ?? 0) + payer.amountMinor);
      const list = paidItemsMap.get(payer.memberId);
      if (list) {
        list.push({
          expenseId: exp.id,
          title: exp.title,
          date: exp.date,
          category: exp.category,
          totalAmountMinor: exp.totalAmountMinor,
          splitMode: exp.splitMode,
          amountMinor: payer.amountMinor,
          selectedCount,
          detailLabel: `${formatShortDate(exp.date)} · Total bill ${formatMoney(exp.totalAmountMinor, trip.currency)}`,
        });
      }
    }

    // Selective shares — ONLY selected participants are charged; missing/unselected = ₹0
    for (const p of selectedParticipants) {
      shareMap.set(p.memberId, (shareMap.get(p.memberId) ?? 0) + p.shareAmountMinor);
      const list = owedItemsMap.get(p.memberId);
      if (list) {
        let modeText = `1/${selectedCount} equal share`;
        if (exp.splitMode === 'exact') modeText = 'Exact share';
        else if (exp.splitMode === 'percent' && p.percentBps !== undefined) {
          modeText = `${(p.percentBps / 100).toFixed(p.percentBps % 100 === 0 ? 0 : 1)}% share`;
        } else if (exp.splitMode === 'item_wise') modeText = 'Item-wise share';

        list.push({
          expenseId: exp.id,
          title: exp.title,
          date: exp.date,
          category: exp.category,
          totalAmountMinor: exp.totalAmountMinor,
          splitMode: exp.splitMode,
          amountMinor: p.shareAmountMinor,
          selectedCount,
          detailLabel: `${modeText} of ${formatMoney(exp.totalAmountMinor, trip.currency)}`,
        });
      }
    }
  }

  for (const s of settlements) {
    settledOutMap.set(s.fromMemberId, (settledOutMap.get(s.fromMemberId) ?? 0) + s.amountMinor);
    settledInMap.set(s.toMemberId, (settledInMap.get(s.toMemberId) ?? 0) + s.amountMinor);
    memberSettlementsMap.get(s.fromMemberId)?.push(s);
    memberSettlementsMap.get(s.toMemberId)?.push(s);
  }

  const memberSummaries: MemberBalanceSummary[] = members.map((member) => {
    const paidUpfrontMinor = paidMap.get(member.id) ?? 0;
    const billShareMinor = shareMap.get(member.id) ?? 0;
    const settledOutMinor = settledOutMap.get(member.id) ?? 0;
    const settledInMinor = settledInMap.get(member.id) ?? 0;
    const netBeforeSettlementsMinor = paidUpfrontMinor - billShareMinor;
    const netBalanceMinor = netBeforeSettlementsMinor + settledOutMinor - settledInMinor;

    const status: 'gets_back' | 'owes' | 'settled' =
      netBalanceMinor > 0 ? 'gets_back' : netBalanceMinor < 0 ? 'owes' : 'settled';

    return {
      member,
      paidUpfrontMinor,
      billShareMinor,
      settledOutMinor,
      settledInMinor,
      netBeforeSettlementsMinor,
      netBalanceMinor,
      status,
      paidItems: paidItemsMap.get(member.id) ?? [],
      owedItems: owedItemsMap.get(member.id) ?? [],
      settlements: memberSettlementsMap.get(member.id) ?? [],
    };
  });

  const suggestedTransfers = computeMinimumTransfers(
    memberSummaries.map((s) => ({
      memberId: s.member.id,
      memberName: s.member.name,
      netBalanceMinor: s.netBalanceMinor,
    }))
  );

  const totalPendingMinor = suggestedTransfers.reduce((sum, t) => sum + t.amountMinor, 0);

  const categoryBreakdown: CategoryBreakdownItem[] = Array.from(categoryTotals.entries())
    .map(([category, { totalMinor, count }]) => ({
      category,
      totalMinor,
      count,
      percentage: totalSpendMinor > 0 ? Math.round((totalMinor / totalSpendMinor) * 100) : 0,
    }))
    .sort((a, b) => b.totalMinor - a.totalMinor);

  return {
    trip,
    totalSpendMinor,
    totalSettledMinor,
    totalPendingMinor,
    perPersonAverageMinor,
    expenseCount: expenses.length,
    memberCount,
    memberSummaries,
    suggestedTransfers,
    categoryBreakdown,
    expensesByDate,
  };
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function formatMonthYear(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function formatTimestamp(isoTimestamp: string): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function buildWeekStrip(anchorDateIso: string): Array<{
  iso: string;
  weekday: string;
  dayNumber: number;
}> {
  const parts = anchorDateIso.split('-').map(Number);
  const base =
    parts.length === 3 && !parts.some(Number.isNaN)
      ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
      : new Date();

  // Center around the trip date, showing 7 consecutive days
  const weekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const result: Array<{ iso: string; weekday: string; dayNumber: number }> = [];
  for (let offset = -3; offset <= 3; offset++) {
    const d = new Date(base);
    d.setUTCDate(base.getUTCDate() + offset);
    const iso = d.toISOString().slice(0, 10);
    result.push({
      iso,
      weekday: weekdays[d.getUTCDay()],
      dayNumber: d.getUTCDate(),
    });
  }
  return result;
}
