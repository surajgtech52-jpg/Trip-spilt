import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Plus,
  Trash2,
  UserCog,
  Wallet,
  X,
} from 'lucide-react';
import { computeMemberPairwiseList } from '../shared/ledgerExplain';
import {
  formatMoney,
  formatShortDate,
  formatTimestamp,
} from '../shared/splitMath';
import type {
  AppMode,
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberBalanceSummary,
  MemberRecord,
  SettlementRecord,
  SuggestedTransfer,
  TripComputedSummary,
} from '../shared/types';
import { CategoryIcon, MemberAvatar } from './uiPrimitives';

interface MemberBreakdownViewProps {
  summary: TripComputedSummary;
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
  initialMemberId?: string | null;
  mode: AppMode;
  onEditExpense: (expenseId: string) => void;
  onRecordSettlementForMember: (memberId: string) => void;
  onMarkMemberPaidZero: (memberSummary: MemberBalanceSummary) => Promise<void>;
  onMarkTransferPaid: (transfer: SuggestedTransfer) => Promise<void>;
  onAddMemberMidTrip: (name: string) => Promise<void>;
  onRemoveMember: (memberId: string, memberName: string) => Promise<void>;
}

type TimelineFilter = 'all' | 'paid' | 'shared' | 'cash';

export function MemberBreakdownView({
  summary,
  expenses,
  participants,
  settlements,
  initialMemberId,
  mode,
  onEditExpense,
  onRecordSettlementForMember,
  onMarkMemberPaidZero,
  onMarkTransferPaid,
  onAddMemberMidTrip,
  onRemoveMember,
}: MemberBreakdownViewProps) {
  const isViewer = mode === 'viewer';
  const { trip, memberSummaries } = summary;
  const members: MemberRecord[] = useMemo(
    () => memberSummaries.map((m) => m.member),
    [memberSummaries]
  );

  const [selectedId, setSelectedId] = useState<string>(
    initialMemberId && memberSummaries.some((m) => m.member.id === initialMemberId)
      ? initialMemberId
      : memberSummaries[0]?.member.id ?? ''
  );
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');
  const [expandedPairIds, setExpandedPairIds] = useState<Record<string, boolean>>({});
  const [showManageMembers, setShowManageMembers] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [manageError, setManageError] = useState<string | null>(null);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [markingPaid, setMarkingPaid] = useState(false);

  const selected = useMemo(() => {
    return memberSummaries.find((m) => m.member.id === selectedId) ?? memberSummaries[0];
  }, [memberSummaries, selectedId]);

  const memberNameById = useMemo(
    () => new Map(members.map((m) => [m.id, m.name])),
    [members]
  );

  const memberToneById = useMemo(
    () => new Map(members.map((m) => [m.id, m.avatarTone])),
    [members]
  );

  // Pairwise bilateral bill + offset breakdown with every other member
  const pairwiseList = useMemo(() => {
    if (!selected) return [];
    return computeMemberPairwiseList({
      member: selected.member,
      members,
      expenses,
      participants,
      settlements,
    });
  }, [selected, members, expenses, participants, settlements]);

  // Final simplified transfers involving this member
  const incomingTransfers = useMemo(() => {
    if (!selected) return [];
    return summary.suggestedTransfers.filter((t) => t.toMemberId === selected.member.id);
  }, [summary.suggestedTransfers, selected]);

  const outgoingTransfers = useMemo(() => {
    if (!selected) return [];
    return summary.suggestedTransfers.filter((t) => t.fromMemberId === selected.member.id);
  }, [summary.suggestedTransfers, selected]);

  // Unified chronological bill timeline (shows Paid + Share + Net Effect in ONE row!)
  const unifiedBills = useMemo(() => {
    if (!selected) return [];
    const paidByExp = new Map<string, number>();
    for (const p of selected.paidItems) {
      paidByExp.set(p.expenseId, (paidByExp.get(p.expenseId) ?? 0) + p.amountMinor);
    }
    const shareByExp = new Map<string, number>();
    for (const o of selected.owedItems) {
      shareByExp.set(o.expenseId, (shareByExp.get(o.expenseId) ?? 0) + o.amountMinor);
    }

    const touchedIds = new Set<string>([...paidByExp.keys(), ...shareByExp.keys()]);
    const rows = expenses
      .filter((e) => touchedIds.has(e.id))
      .map((exp) => {
        const paidMinor = paidByExp.get(exp.id) ?? 0;
        const shareMinor = shareByExp.get(exp.id) ?? 0;
        return {
          expense: exp,
          paidMinor,
          shareMinor,
          netMinor: paidMinor - shareMinor,
        };
      })
      .sort(
        (a, b) =>
          b.expense.date.localeCompare(a.expense.date) ||
          b.expense.createdAt.localeCompare(a.expense.createdAt)
      );

    if (timelineFilter === 'paid') return rows.filter((r) => r.paidMinor > 0);
    if (timelineFilter === 'shared') return rows.filter((r) => r.shareMinor > 0);
    return rows;
  }, [selected, expenses, timelineFilter]);

  async function handleAddMemberSubmit(e: React.FormEvent) {
    e.preventDefault();
    setManageError(null);
    if (!newMemberName.trim()) {
      setManageError('Enter a member name.');
      return;
    }
    try {
      await onAddMemberMidTrip(newMemberName.trim());
      setNewMemberName('');
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Could not add member.');
    }
  }

  async function handleRemoveMemberClick(member: MemberRecord) {
    setManageError(null);
    setRemovingMemberId(member.id);
    try {
      await onRemoveMember(member.id, member.name);
      if (selectedId === member.id) {
        const next = memberSummaries.find((m) => m.member.id !== member.id);
        setSelectedId(next?.member.id ?? '');
      }
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Could not remove member.');
    } finally {
      setRemovingMemberId(null);
    }
  }

  async function handleMarkZero() {
    if (!selected) return;
    setMarkingPaid(true);
    try {
      await onMarkMemberPaidZero(selected);
    } finally {
      setMarkingPaid(false);
    }
  }

  if (!selected) {
    return (
      <div className="bg-surface-container-lowest rounded-xl p-6 shadow-sm text-center">
        <p className="font-title text-[15px] text-on-surface">No members in this trip yet.</p>
      </div>
    );
  }

  const isPositive = selected.netBalanceMinor > 0;
  const isNegative = selected.netBalanceMinor < 0;

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Member Switcher Bar with live net balance right inside each tab */}
      <section aria-label="Select member" className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {memberSummaries.map((ms) => {
          const active = ms.member.id === selected.member.id;
          const pos = ms.netBalanceMinor > 0;
          const neg = ms.netBalanceMinor < 0;
          return (
            <button
              key={ms.member.id}
              type="button"
              onClick={() => setSelectedId(ms.member.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl font-label text-[13px] shrink-0 ts-btn cursor-pointer ${
                active
                  ? 'bg-primary text-on-primary shadow-sm'
                  : 'bg-surface-container-lowest text-on-surface ts-card hover:bg-surface-container-low'
              }`}
            >
              <span>{ms.member.name}</span>
              <span
                className={`font-mono tabular-nums text-[12px] ${
                  active
                    ? 'opacity-90'
                    : pos
                      ? 'text-secondary'
                      : neg
                        ? 'text-error'
                        : 'text-on-surface-variant'
                }`}
              >
                {ms.netBalanceMinor === 0
                  ? formatMoney(0, trip.currency)
                  : formatMoney(ms.netBalanceMinor, trip.currency, { signed: true })}
              </span>
            </button>
          );
        })}

        {!isViewer && (
          <button
            type="button"
            onClick={() => {
              setManageError(null);
              setShowManageMembers((v) => !v);
            }}
            aria-expanded={showManageMembers}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg shadow-sm font-label text-[12px] shrink-0 cursor-pointer whitespace-nowrap transition-colors ${
              showManageMembers
                ? 'bg-primary text-on-primary'
                : 'bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'
            }`}
          >
            {showManageMembers ? (
              <>
                <X className="w-4 h-4" aria-hidden="true" />
                <span>Done</span>
              </>
            ) : (
              <>
                <UserCog className="w-4 h-4" aria-hidden="true" />
                <span>Add / Remove Friends</span>
              </>
            )}
          </button>
        )}
      </section>

      {/* Inline Manage Members Panel (Add & Remove) */}
      {showManageMembers && !isViewer && (
        <section
          aria-label="Manage members"
          className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-4 max-w-2xl ts-panel-reveal"
        >
          <div className="flex flex-col gap-0.5">
            <h3 className="font-headline text-[16px] font-semibold text-on-surface">
              Friends ({memberSummaries.length})
            </h3>
            <p className="font-body text-[12px] text-on-surface-variant">
              Add a friend or remove someone with no bills.
            </p>
          </div>

          <form onSubmit={handleAddMemberSubmit} className="flex items-stretch gap-2">
            <input
              type="text"
              value={newMemberName}
              onChange={(e) => setNewMemberName(e.target.value)}
              placeholder="Add member name (e.g., Kabir)"
              aria-label="New member name"
              className="flex-1 bg-surface-container-low border-0 rounded-lg px-3.5 py-2 text-[14px] text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-on-primary font-label text-[13px] hover:bg-tertiary cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add</span>
            </button>
          </form>

          {manageError && (
            <p className="text-[12px] font-label text-error bg-error-container/60 rounded-lg px-3 py-2">
              {manageError}
            </p>
          )}

          <div className="divide-y divide-outline-variant/50 border-t border-outline-variant/60">
            {memberSummaries.map((ms) => {
              const hasActivity =
                ms.paidItems.length > 0 ||
                ms.owedItems.length > 0 ||
                ms.settlements.length > 0;
              const isOnlyMember = memberSummaries.length <= 1;
              const blocked = hasActivity || isOnlyMember;
              const busy = removingMemberId === ms.member.id;

              return (
                <div
                  key={ms.member.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MemberAvatar
                      name={ms.member.name}
                      tone={ms.member.avatarTone}
                      size="sm"
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                        {ms.member.name}
                      </span>
                      <span className="font-body text-[11px] text-on-surface-variant">
                        {isOnlyMember
                          ? 'Only member in trip'
                          : hasActivity
                            ? 'In bills or payments'
                            : 'Can be removed'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={blocked || busy}
                    onClick={() => void handleRemoveMemberClick(ms.member)}
                    aria-label={`Remove ${ms.member.name}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-label text-error bg-error-container/50 hover:bg-error-container disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{busy ? 'Removing...' : 'Remove'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Plain-English Money Equation Card */}
      <section
        key={`eq-${selected.member.id}`}
        className="bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-5 ts-rise-1"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <MemberAvatar name={selected.member.name} tone={selected.member.avatarTone} size="lg" />
            <div className="flex flex-col">
              <h2
                className={`font-headline text-[21px] sm:text-[23px] font-bold ${
                  isPositive ? 'text-secondary' : isNegative ? 'text-error' : 'text-on-surface'
                }`}
              >
                {isPositive
                  ? `${selected.member.name} will get ${formatMoney(selected.netBalanceMinor, trip.currency)}`
                  : isNegative
                    ? `${selected.member.name} needs to pay ${formatMoney(Math.abs(selected.netBalanceMinor), trip.currency)}`
                    : `${selected.member.name} is all clear!`}
              </h2>
              <p className="font-body text-[13px] text-on-surface-variant mt-0.5">
                Paid <strong className="font-mono font-medium text-on-surface">{formatMoney(selected.paidUpfrontMinor, trip.currency)}</strong>
                {' · '}
                Share <strong className="font-mono font-medium text-on-surface">{formatMoney(selected.billShareMinor, trip.currency)}</strong>
                {selected.settledOutMinor > 0 && (
                  <>
                    {' · '}Gave <strong className="font-mono font-medium text-secondary">{formatMoney(selected.settledOutMinor, trip.currency)}</strong>
                  </>
                )}
                {selected.settledInMinor > 0 && (
                  <>
                    {' · '}Got <strong className="font-mono font-medium text-on-surface">{formatMoney(selected.settledInMinor, trip.currency)}</strong>
                  </>
                )}
              </p>
            </div>
          </div>

          {!isViewer && (
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {isNegative && (
                <button
                  type="button"
                  disabled={markingPaid}
                  onClick={() => void handleMarkZero()}
                  className="inline-flex items-center gap-1.5 bg-secondary text-on-secondary px-4 py-2 rounded-lg font-label text-[12px] hover:opacity-95 disabled:opacity-60 ts-btn cursor-pointer whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>{markingPaid ? 'Saving...' : 'Paid All'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onRecordSettlementForMember(selected.member.id)}
                className="inline-flex items-center gap-1.5 bg-surface-container-low text-on-surface px-4 py-2 rounded-lg font-label text-[12px] hover:bg-surface-container ts-btn cursor-pointer whitespace-nowrap"
              >
                <Wallet className="w-4 h-4" aria-hidden="true" />
                <span>Add Payment</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 3. Final Transfers Involving This Member (To Receive & To Pay) */}
      {(incomingTransfers.length > 0 || outgoingTransfers.length > 0) && (
        <section
          key={`tx-${selected.member.id}`}
          className="bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-4 ts-rise-2"
        >
          <div className="flex flex-col gap-0.5">
            <h3 className="font-headline text-[17px] font-bold text-on-surface">
              Payments for {selected.member.name}
            </h3>
            <p className="font-body text-[12px] text-on-surface-variant">
              What to send or get.
            </p>
          </div>

          <div className="divide-y divide-outline-variant/50 border-t border-outline-variant/60">
            {incomingTransfers.map((transfer) => (
              <div
                key={`in-${transfer.fromMemberId}->${transfer.toMemberId}`}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <MemberAvatar
                    name={transfer.fromMemberName}
                    tone={memberToneById.get(transfer.fromMemberId) ?? 'mint'}
                    size="sm"
                  />
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-[14px] font-semibold text-on-surface flex items-center gap-1.5 flex-wrap">
                      <span>{transfer.fromMemberName}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-on-surface-variant shrink-0" aria-hidden="true" />
                      <span>{selected.member.name}</span>
                    </span>
                    <span className="font-body text-[12px] text-secondary font-mono tabular-nums">
                      Has to give {formatMoney(transfer.amountMinor, trip.currency)} to {selected.member.name}
                    </span>
                  </div>
                </div>
                {!isViewer ? (
                  <button
                    type="button"
                    onClick={() => void onMarkTransferPaid(transfer)}
                    className="bg-secondary text-on-secondary px-3.5 py-1.5 rounded-lg font-label text-[12px] hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Mark Paid
                  </button>
                ) : (
                  <span className="font-mono tabular-nums text-[13px] font-semibold text-secondary shrink-0">
                    +{formatMoney(transfer.amountMinor, trip.currency)}
                  </span>
                )}
              </div>
            ))}

            {outgoingTransfers.map((transfer) => (
              <div
                key={`out-${transfer.fromMemberId}->${transfer.toMemberId}`}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <MemberAvatar
                    name={transfer.toMemberName}
                    tone={memberToneById.get(transfer.toMemberId) ?? 'rose'}
                    size="sm"
                  />
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-[14px] font-semibold text-on-surface flex items-center gap-1.5 flex-wrap">
                      <span>{selected.member.name}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-on-surface-variant shrink-0" aria-hidden="true" />
                      <span>{transfer.toMemberName}</span>
                    </span>
                    <span className="font-body text-[12px] text-error font-mono tabular-nums">
                      Needs to pay {formatMoney(transfer.amountMinor, trip.currency)} to {transfer.toMemberName}
                    </span>
                  </div>
                </div>
                {!isViewer ? (
                  <button
                    type="button"
                    onClick={() => void onMarkTransferPaid(transfer)}
                    className="bg-secondary text-on-secondary px-3.5 py-1.5 rounded-lg font-label text-[12px] hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    Mark Paid
                  </button>
                ) : (
                  <span className="font-mono tabular-nums text-[13px] font-semibold text-error shrink-0">
                    -{formatMoney(transfer.amountMinor, trip.currency)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. How Bills Cancel Out With Each Person (Direct Pairwise Offset Proof) */}
      {pairwiseList.length > 0 && (
        <section
          key={`pw-${selected.member.id}`}
          className="bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-4 ts-rise-2"
        >
          <div className="flex flex-col gap-0.5">
            <h3 className="font-headline text-[17px] font-bold text-on-surface">
              Between {selected.member.name} &amp; Others
            </h3>
            <p className="font-body text-[12px] text-on-surface-variant">
              Tap a friend to see shared bills.
            </p>
          </div>

          <div className="divide-y divide-outline-variant/60 border-t border-outline-variant/60">
            {pairwiseList.map((pair) => {
              const pairKey = pair.memberBId;
              const isExpanded =
                expandedPairIds[pairKey] ?? pairwiseList.length <= 2;
              const owesOther = pair.netAOwesBMinor > 0;
              const otherOwes = pair.netAOwesBMinor < 0;

              return (
                <div key={pairKey} className="py-3.5 flex flex-col gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPairIds((prev) => ({
                        ...prev,
                        [pairKey]: !isExpanded,
                      }))
                    }
                    aria-expanded={isExpanded}
                    className="w-full flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <MemberAvatar
                        name={pair.memberBName}
                        tone={pair.memberBTone}
                        size="sm"
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                          With {pair.memberBName}
                        </span>
                        <span className="font-body text-[12px] text-on-surface-variant break-words">
                          {pair.offsetAmountMinor > 0
                            ? `${formatMoney(pair.offsetAmountMinor, trip.currency)} cancelled out`
                            : `${pair.aOwesBItems.length + pair.bOwesAItems.length} shared ${
                                pair.aOwesBItems.length + pair.bOwesAItems.length === 1
                                  ? 'bill'
                                  : 'bills'
                              }`}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-10 sm:pl-0">
                      <span
                        className={`font-mono tabular-nums text-[13px] font-semibold ${
                          otherOwes
                            ? 'text-secondary'
                            : owesOther
                              ? 'text-error'
                              : 'text-on-surface-variant'
                        }`}
                      >
                        {otherOwes
                          ? `${pair.memberBName} owes ${formatMoney(Math.abs(pair.netAOwesBMinor), trip.currency)}`
                          : owesOther
                            ? `${selected.member.name} owes ${formatMoney(pair.netAOwesBMinor, trip.currency)}`
                            : `Even (${formatMoney(0, trip.currency)})`}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-on-surface-variant transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="pl-10 flex flex-col gap-2.5 text-[12px] ts-panel-reveal">
                      {pair.bOwesAItems.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-secondary font-medium">
                            <span>
                              Bills {selected.member.name} paid that {pair.memberBName} shared
                            </span>
                            <span className="font-mono tabular-nums">
                              +{formatMoney(pair.grossBOwesAMinor, trip.currency)}
                            </span>
                          </div>
                          {pair.bOwesAItems.map((b) => (
                            <div
                              key={`in-${b.expenseId}`}
                              className="flex items-start justify-between gap-2 text-on-surface-variant pl-3"
                            >
                              <span className="break-words min-w-0">
                                {b.title} · {formatShortDate(b.date)}
                              </span>
                              <span className="font-mono tabular-nums shrink-0">
                                {formatMoney(b.amountMinor, trip.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {pair.aOwesBItems.length > 0 && (
                        <div className="flex flex-col gap-1">
                          <div className="flex justify-between text-error font-medium">
                            <span>
                              Bills {pair.memberBName} paid that {selected.member.name} shared
                            </span>
                            <span className="font-mono tabular-nums">
                              -{formatMoney(pair.grossAOwesBMinor, trip.currency)}
                            </span>
                          </div>
                          {pair.aOwesBItems.map((b) => (
                            <div
                              key={`out-${b.expenseId}`}
                              className="flex items-start justify-between gap-2 text-on-surface-variant pl-3"
                            >
                              <span className="break-words min-w-0">
                                {b.title} · {formatShortDate(b.date)}
                              </span>
                              <span className="font-mono tabular-nums shrink-0">
                                {formatMoney(b.amountMinor, trip.currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {pair.aSentToBMinor > 0 && (
                        <div className="flex justify-between text-secondary">
                          <span>Cash sent to {pair.memberBName}</span>
                          <span className="font-mono tabular-nums">
                            +{formatMoney(pair.aSentToBMinor, trip.currency)}
                          </span>
                        </div>
                      )}

                      {pair.bSentToAMinor > 0 && (
                        <div className="flex justify-between text-on-surface-variant">
                          <span>Cash received from {pair.memberBName}</span>
                          <span className="font-mono tabular-nums">
                            -{formatMoney(pair.bSentToAMinor, trip.currency)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Unified Bill Table — Paid, Share & Net Effect SIDE BY SIDE in One Row */}
      <section
        key={`hist-${selected.member.id}`}
        className="bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-4 ts-rise-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-headline text-[17px] font-bold text-on-surface">
            {selected.member.name}&apos;s Bills
          </h3>

          <div
            role="tablist"
            aria-label="Filter member history"
            className="inline-flex items-center bg-surface-container-low p-1 rounded-lg self-start sm:self-auto"
          >
            {(
              [
                { id: 'all', label: 'All Bills' },
                { id: 'paid', label: 'Paid' },
                { id: 'shared', label: 'Shared' },
                { id: 'cash', label: 'Cash' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={timelineFilter === tab.id}
                onClick={() => setTimelineFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md font-label text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
                  timelineFilter === tab.id
                    ? 'bg-surface-container-lowest text-on-surface shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {timelineFilter === 'cash' ? (
          selected.settlements.length === 0 ? (
            <p className="font-body text-[13px] text-on-surface-variant py-6 text-center border-t border-outline-variant/60">
              No direct cash or UPI payments recorded for {selected.member.name} yet.
            </p>
          ) : (
            <div className="divide-y divide-outline-variant/50 border-t border-outline-variant/60">
              {selected.settlements.map((s) => {
                const isSender = s.fromMemberId === selected.member.id;
                const otherName =
                  memberNameById.get(isSender ? s.toMemberId : s.fromMemberId) ?? 'Member';
                return (
                  <div
                    key={s.id}
                    className="py-3 flex items-center justify-between gap-3 text-[13px]"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-title font-medium text-on-surface">
                        {isSender ? `Paid ${otherName}` : `Received from ${otherName}`}
                      </span>
                      <span className="text-[12px] text-on-surface-variant">
                        {formatTimestamp(s.paidAt)} · {s.note}
                      </span>
                    </div>
                    <span
                      className={`font-mono tabular-nums font-semibold shrink-0 ${
                        isSender ? 'text-secondary' : 'text-on-surface'
                      }`}
                    >
                      {isSender ? '+' : '-'}
                      {formatMoney(s.amountMinor, trip.currency)}
                    </span>
                  </div>
                );
              })}
            </div>
          )
        ) : unifiedBills.length === 0 ? (
          <p className="font-body text-[13px] text-on-surface-variant py-6 text-center border-t border-outline-variant/60">
            No bills match this filter for {selected.member.name}.
          </p>
        ) : (
          <>
            {/* Mobile stacked bill history rows (no horizontal clipping) */}
            <div className="md:hidden divide-y divide-outline-variant/40 border-t border-outline-variant/60">
              {unifiedBills.map(({ expense, paidMinor, shareMinor, netMinor }) => {
                const rowContent = (
                  <>
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                          <CategoryIcon category={expense.category} className="w-4 h-4" />
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                            {expense.title}
                          </span>
                          <span className="font-body text-[11px] text-on-surface-variant">
                            {formatShortDate(expense.date)} · Total{' '}
                            {formatMoney(expense.totalAmountMinor, trip.currency)}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-[12px] font-semibold text-right shrink-0">
                        {netMinor > 0 ? (
                          <span className="text-secondary">
                            +{formatMoney(netMinor, trip.currency)} gets back
                          </span>
                        ) : netMinor < 0 ? (
                          <span className="text-error">
                            -{formatMoney(Math.abs(netMinor), trip.currency)} owes
                          </span>
                        ) : (
                          <span className="text-on-surface-variant">
                            Even ({formatMoney(0, trip.currency)})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-[11px] pl-10 text-on-surface-variant">
                      <span>
                        Paid{' '}
                        <span className="font-mono tabular-nums text-on-surface font-medium">
                          {paidMinor > 0 ? formatMoney(paidMinor, trip.currency) : '—'}
                        </span>
                      </span>
                      <span>
                        Share{' '}
                        <span className="font-mono tabular-nums text-on-surface font-medium">
                          {shareMinor > 0 ? formatMoney(shareMinor, trip.currency) : '—'}
                        </span>
                      </span>
                    </div>
                  </>
                );

                return isViewer ? (
                  <div key={expense.id} className="py-3 flex flex-col gap-1.5">
                    {rowContent}
                  </div>
                ) : (
                  <button
                    key={expense.id}
                    type="button"
                    onClick={() => onEditExpense(expense.id)}
                    className="w-full text-left py-3 flex flex-col gap-1.5 hover:bg-surface-container-low/60 transition-colors cursor-pointer"
                  >
                    {rowContent}
                  </button>
                );
              })}
            </div>

            {/* Desktop bill history table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-y border-outline-variant/60 text-[12px] font-label text-on-surface-variant">
                    <th className="py-2 pr-3 font-medium">Bill</th>
                    <th className="py-2 px-3 font-medium text-right">They paid</th>
                    <th className="py-2 px-3 font-medium text-right">Their share</th>
                    <th className="py-2 pl-3 font-medium text-right">Net effect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40">
                  {unifiedBills.map(({ expense, paidMinor, shareMinor, netMinor }) => (
                    <tr
                      key={expense.id}
                      onClick={() => {
                        if (!isViewer) onEditExpense(expense.id);
                      }}
                      className={
                        isViewer
                          ? ''
                          : 'hover:bg-surface-container-low/60 transition-colors cursor-pointer'
                      }
                    >
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                            <CategoryIcon category={expense.category} className="w-4 h-4" />
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                              {expense.title}
                            </span>
                            <span className="font-body text-[11px] text-on-surface-variant">
                              {formatShortDate(expense.date)} · Total{' '}
                              {formatMoney(expense.totalAmountMinor, trip.currency)}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[13px] text-on-surface">
                        {paidMinor > 0 ? formatMoney(paidMinor, trip.currency) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[13px] text-on-surface-variant">
                        {shareMinor > 0 ? formatMoney(shareMinor, trip.currency) : '—'}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono tabular-nums text-[13px] font-semibold whitespace-nowrap">
                        {netMinor > 0 ? (
                          <span className="text-secondary">
                            +{formatMoney(netMinor, trip.currency)} gets back
                          </span>
                        ) : netMinor < 0 ? (
                          <span className="text-error">
                            -{formatMoney(Math.abs(netMinor), trip.currency)} owes
                          </span>
                        ) : (
                          <span className="text-on-surface-variant">Even ({formatMoney(0, trip.currency)})</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
