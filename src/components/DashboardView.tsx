import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  explainExpenses,
  explainSuggestedTransfers,
} from '../shared/ledgerExplain';
import {
  formatMajorInput,
  formatMoney,
  formatShortDate,
  getCurrencySymbol,
  toMinorUnits,
} from '../shared/splitMath';
import type {
  AppMode,
  ExpenseCategory,
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberRecord,
  SettlementRecord,
  SuggestedTransfer,
  TripComputedSummary,
} from '../shared/types';
import { TransferExplanationPanel } from './TransferExplanationPanel';
import { CategoryIcon, getCategoryBarColor, MemberAvatar } from './uiPrimitives';

interface DashboardViewProps {
  summary: TripComputedSummary;
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  members: MemberRecord[];
  settlements: SettlementRecord[];
  mode: AppMode;
  onNavigateMembers: (memberId?: string) => void;
  onNavigateSettleUp: () => void;
  onOpenAddExpense: () => void;
  onEditExpense: (expenseId: string) => void;
  onDeleteExpense: (expenseId: string) => Promise<void>;
  onMarkTransferPaid: (transfer: SuggestedTransfer) => Promise<void>;
  onRecordCustomPayment: (payload: {
    fromMemberId: string;
    toMemberId: string;
    amountMinor: number;
    note: string;
  }) => Promise<void>;
}

export function DashboardView({
  summary,
  expenses,
  participants,
  members,
  settlements,
  mode,
  onNavigateMembers,
  onNavigateSettleUp,
  onOpenAddExpense,
  onEditExpense,
  onDeleteExpense,
  onMarkTransferPaid,
  onRecordCustomPayment,
}: DashboardViewProps) {
  const isViewer = mode === 'viewer';
  const { trip } = summary;

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMemberFilter, setSelectedMemberFilter] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<ExpenseCategory | null>(null);

  // Expand states
  const [expandedExpenseIds, setExpandedExpenseIds] = useState<Record<string, boolean>>({});
  const [expandedTransferKeys, setExpandedTransferKeys] = useState<Record<string, boolean>>({});

  // Payment states
  const [busyTransferKey, setBusyTransferKey] = useState<string | null>(null);
  const [customTransferKey, setCustomTransferKey] = useState<string | null>(null);
  const [customAmountInput, setCustomAmountInput] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const memberById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members]
  );

  const transferExplanations = useMemo(
    () =>
      explainSuggestedTransfers({
        summary,
        members,
        expenses,
        participants,
        settlements,
      }),
    [summary, members, expenses, participants, settlements]
  );

  const expenseExplanations = useMemo(
    () => explainExpenses({ expenses, participants, members, settlements }),
    [expenses, participants, members, settlements]
  );

  const maxAbsBalance = useMemo(() => {
    const vals = summary.memberSummaries.map((m) => Math.abs(m.netBalanceMinor));
    return Math.max(1, ...vals);
  }, [summary.memberSummaries]);

  const sortedMemberSummaries = useMemo(() => {
    return [...summary.memberSummaries].sort(
      (a, b) => b.netBalanceMinor - a.netBalanceMinor
    );
  }, [summary.memberSummaries]);

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (selectedCategory && exp.category !== selectedCategory) return false;
      if (q) {
        const expInfo = expenseExplanations.get(exp.id);
        const payerText = expInfo?.payers.map((p) => p.member.name.toLowerCase()).join(' ') ?? '';
        const matches =
          exp.title.toLowerCase().includes(q) ||
          exp.category.toLowerCase().includes(q) ||
          payerText.includes(q);
        if (!matches) return false;
      }
      if (selectedMemberFilter !== 'all') {
        const expInfo = expenseExplanations.get(exp.id);
        const involved = expInfo?.memberEffects.some((e) => e.memberId === selectedMemberFilter);
        if (!involved) return false;
      }
      return true;
    });
  }, [expenses, selectedCategory, searchQuery, selectedMemberFilter, expenseExplanations]);

  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; items: ExpenseRecord[]; dayTotalMinor: number }> = [];
    const map = new Map<string, ExpenseRecord[]>();
    const sorted = [...filteredExpenses].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
    );
    for (const exp of sorted) {
      const list = map.get(exp.date) ?? [];
      list.push(exp);
      map.set(exp.date, list);
    }
    for (const [date, items] of map.entries()) {
      groups.push({
        date,
        items,
        dayTotalMinor: items.reduce((s, e) => s + e.totalAmountMinor, 0),
      });
    }
    return groups;
  }, [filteredExpenses]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() || selectedCategory || selectedMemberFilter !== 'all'
  );

  async function handleQuickPay(transfer: SuggestedTransfer) {
    const key = `${transfer.fromMemberId}->${transfer.toMemberId}`;
    setBusyTransferKey(key);
    try {
      await onMarkTransferPaid(transfer);
    } finally {
      setBusyTransferKey(null);
    }
  }

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      {/* 1. Simple 3-Number Summary Strip */}
      <section
        aria-label="Trip summary"
        className="bg-surface-container-lowest rounded-2xl ts-card p-5 ts-rise-1"
      >
        <div className="grid grid-cols-3 gap-3 sm:gap-6 divide-x divide-outline-variant/60">
          <div className="flex flex-col gap-0.5 pr-2">
            <span className="font-body text-[12px] text-on-surface-variant">Total spent</span>
            <span className="font-headline text-[19px] sm:text-[24px] font-bold text-on-surface font-mono tabular-nums break-words">
              {formatMoney(summary.totalSpendMinor, trip.currency)}
            </span>
            <span className="font-body text-[11px] sm:text-[12px] text-on-surface-variant">
              {summary.expenseCount} {summary.expenseCount === 1 ? 'bill' : 'bills'}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 pl-3 sm:pl-6 pr-2">
            <span className="font-body text-[12px] text-on-surface-variant">Left to pay</span>
            <span
              className={`font-headline text-[19px] sm:text-[24px] font-bold font-mono tabular-nums break-words ${
                summary.totalPendingMinor > 0 ? 'text-error' : 'text-secondary'
              }`}
            >
              {summary.totalPendingMinor === 0
                ? formatMoney(0, trip.currency)
                : formatMoney(summary.totalPendingMinor, trip.currency)}
            </span>
            <span className="font-body text-[11px] sm:text-[12px] text-on-surface-variant">
              {summary.suggestedTransfers.length === 0
                ? 'All clear'
                : `${summary.suggestedTransfers.length} left`}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 pl-3 sm:pl-6">
            <span className="font-body text-[12px] text-on-surface-variant">Each person</span>
            <span className="font-headline text-[19px] sm:text-[24px] font-bold text-on-surface font-mono tabular-nums break-words">
              {formatMoney(summary.perPersonAverageMinor, trip.currency)}
            </span>
            <span className="font-body text-[11px] sm:text-[12px] text-on-surface-variant">
              {summary.memberCount} {summary.memberCount === 1 ? 'friend' : 'friends'}
            </span>
          </div>
        </div>
      </section>

      {/* 2. WHO PAYS WHOM — Put FIRST because it answers the #1 question in 1 second */}
      <section
        aria-label="Who pays whom"
        className="bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-3.5 ts-rise-2"
      >
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h2 className="font-headline text-[19px] font-bold text-on-surface">
              Who Pays Whom
            </h2>
            <p className="font-body text-[12px] text-on-surface-variant mt-0.5">
              {transferExplanations.length === 0
                ? 'No one owes money.'
                : 'Final amounts after all bills are added.'}
            </p>
          </div>
          {transferExplanations.length > 0 && (
            <button
              type="button"
              onClick={onNavigateSettleUp}
              className="text-[12px] font-label font-semibold text-secondary hover:opacity-80 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Pay
            </button>
          )}
        </div>

        {transferExplanations.length === 0 ? (
          <div className="py-5 border-t border-outline-variant/60 flex items-center gap-3 text-secondary">
            <CheckCircle2 className="w-6 h-6 shrink-0" aria-hidden="true" />
            <div className="flex flex-col">
              <span className="font-title text-[15px] font-semibold">
                Everyone is paid up!
              </span>
              <span className="font-body text-[12px] text-on-surface-variant">
                Every friend is at {formatMoney(0, trip.currency)}.
              </span>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-outline-variant/60 border-t border-outline-variant/60">
            {transferExplanations.map((explanation) => {
              const { transfer } = explanation;
              const key = `${transfer.fromMemberId}->${transfer.toMemberId}`;
              const fromM = memberById.get(transfer.fromMemberId);
              const toM = memberById.get(transfer.toMemberId);
              const busy = busyTransferKey === key;
              const isCustomOpen = customTransferKey === key;
              const isExpanded = Boolean(expandedTransferKeys[key]);

              return (
                <div key={key} className="py-4 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex items-center -space-x-1.5 shrink-0">
                        <MemberAvatar
                          name={transfer.fromMemberName}
                          tone={fromM?.avatarTone ?? 'rose'}
                          size="sm"
                          bordered
                        />
                        <MemberAvatar
                          name={transfer.toMemberName}
                          tone={toM?.avatarTone ?? 'mint'}
                          size="sm"
                          bordered
                        />
                      </div>

                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 font-title text-[16px] font-bold text-on-surface flex-wrap">
                          <span>{transfer.fromMemberName}</span>
                          <span className="font-body font-normal text-[14px] text-on-surface-variant">
                            pays
                          </span>
                          <span>{transfer.toMemberName}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-on-surface-variant shrink-0 hidden sm:inline" aria-hidden="true" />
                          <span className="font-mono tabular-nums text-error font-bold">
                            {formatMoney(transfer.amountMinor, trip.currency)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTransferKeys((prev) => ({
                              ...prev,
                              [key]: !prev[key],
                            }))
                          }
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1 font-label text-[12px] text-on-surface-variant hover:text-on-surface underline underline-offset-2 self-start cursor-pointer"
                        >
                          <span>{isExpanded ? 'Hide reason' : 'See why'}</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-200 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    {!isViewer ? (
                      <div className="flex items-center gap-2 shrink-0 sm:pl-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCustomError(null);
                            if (isCustomOpen) {
                              setCustomTransferKey(null);
                            } else {
                              setCustomTransferKey(key);
                              setCustomAmountInput(formatMajorInput(transfer.amountMinor));
                            }
                          }}
                          className="inline-flex items-center bg-surface-container-low text-on-surface px-3.5 py-2 rounded-lg font-label text-[12px] hover:bg-surface-container disabled:opacity-60 ts-btn cursor-pointer whitespace-nowrap"
                        >
                          Other amount
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleQuickPay(transfer)}
                          className="inline-flex items-center bg-secondary text-on-secondary px-4 py-2 rounded-lg font-label text-[12px] hover:opacity-90 disabled:opacity-60 ts-btn shadow-sm cursor-pointer whitespace-nowrap"
                        >
                          {busy ? 'Saving...' : 'Mark Paid'}
                        </button>
                      </div>
                    ) : (
                      <span className="font-label text-[12px] text-error shrink-0">Not paid yet</span>
                    )}
                  </div>

                  {isExpanded && (
                    <TransferExplanationPanel
                      explanation={explanation}
                      currency={trip.currency}
                    />
                  )}

                  {!isViewer && isCustomOpen && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setCustomError(null);
                        const num = parseFloat(customAmountInput);
                        const amountMinor = Number.isFinite(num) && num > 0 ? toMinorUnits(num) : 0;
                        if (amountMinor <= 0) {
                          setCustomError('Enter an amount more than 0.');
                          return;
                        }
                        setBusyTransferKey(key);
                        try {
                          await onRecordCustomPayment({
                            fromMemberId: transfer.fromMemberId,
                            toMemberId: transfer.toMemberId,
                            amountMinor,
                            note:
                              amountMinor < transfer.amountMinor
                                ? 'Part payment'
                                : 'Paid',
                          });
                          setCustomTransferKey(null);
                          setCustomAmountInput('');
                        } finally {
                          setBusyTransferKey(null);
                        }
                      }}
                      className="pt-2.5 border-t border-outline-variant/60 flex flex-col gap-2 ts-panel-reveal"
                    >
                      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                        <div className="relative flex items-center flex-1 min-w-[160px]">
                          <span className="absolute left-3 font-label text-[12px] text-on-surface-variant">
                            {getCurrencySymbol(trip.currency)}
                          </span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            inputMode="decimal"
                            value={customAmountInput}
                            onChange={(e) => setCustomAmountInput(e.target.value)}
                            placeholder="How much was paid?"
                            aria-label={`Amount paid by ${transfer.fromMemberName} to ${transfer.toMemberName}`}
                            autoFocus
                            className="w-full bg-surface-container-low border-0 rounded-lg pl-7 pr-3 py-2 text-[13px] font-mono tabular-nums text-on-surface focus:ring-2 focus:ring-accent focus:outline-none"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="inline-flex items-center bg-primary text-on-primary px-4 py-2 rounded-lg font-label text-[12px] hover:bg-tertiary disabled:opacity-60 ts-btn cursor-pointer whitespace-nowrap"
                        >
                          {busy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCustomTransferKey(null);
                            setCustomError(null);
                          }}
                          className="inline-flex items-center bg-surface-container-low text-on-surface px-3 py-2 rounded-lg font-label text-[12px] hover:bg-surface-container ts-btn cursor-pointer whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                      {customError && (
                        <p className="text-[12px] font-label text-error">{customError}</p>
                      )}
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Simple Money Summary per Friend (NO scary 5-column spreadsheet!) */}
      <section
        aria-label="Friends summary"
        className="bg-surface-container-lowest rounded-2xl ts-card overflow-hidden ts-rise-3"
      >
        <div className="px-5 pt-5 pb-3 flex items-baseline justify-between gap-2">
          <h2 className="font-headline text-[18px] font-semibold text-on-surface">
            Each Friend
          </h2>
          <span className="font-body text-[12px] text-on-surface-variant">
            Tap a name for details
          </span>
        </div>

        <div className="divide-y divide-outline-variant/40 border-t border-outline-variant/60">
          {sortedMemberSummaries.map((ms) => {
            const netCashMinor = ms.settledOutMinor - ms.settledInMinor;
            const ratio = Math.min(
              100,
              Math.round((Math.abs(ms.netBalanceMinor) / maxAbsBalance) * 100)
            );
            const isPos = ms.netBalanceMinor > 0;
            const isNeg = ms.netBalanceMinor < 0;

            return (
              <button
                key={ms.member.id}
                type="button"
                onClick={() => onNavigateMembers(ms.member.id)}
                className="w-full text-left px-5 py-3.5 hover:bg-surface-container-low/60 active:bg-surface-container-low transition-colors cursor-pointer flex items-center justify-between gap-3 group"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <MemberAvatar name={ms.member.name} tone={ms.member.avatarTone} size="md" />
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <span className="font-title text-[15px] font-semibold text-on-surface break-words">
                      {ms.member.name}
                    </span>
                    <span className="font-body text-[12px] text-on-surface-variant break-words">
                      Paid{' '}
                      <strong className="font-mono font-medium text-on-surface">
                        {formatMoney(ms.paidUpfrontMinor, trip.currency)}
                      </strong>
                      {' · '}Share{' '}
                      <strong className="font-mono font-medium text-on-surface">
                        {formatMoney(ms.billShareMinor, trip.currency)}
                      </strong>
                      {netCashMinor > 0 && (
                        <>
                          {' · '}Gave {formatMoney(netCashMinor, trip.currency)}
                        </>
                      )}
                      {netCashMinor < 0 && (
                        <>
                          {' · '}Got {formatMoney(Math.abs(netCashMinor), trip.currency)}
                        </>
                      )}
                    </span>
                    <div className="w-28 sm:w-36 h-1.5 bg-surface-container-low rounded-full grid grid-cols-2 overflow-hidden mt-0.5">
                      <div className="flex justify-end">
                        {isNeg && (
                          <div
                            className="h-full bg-error rounded-l-full ts-bar-left"
                            style={{ width: `${Math.max(8, ratio)}%` }}
                          />
                        )}
                      </div>
                      <div className="flex justify-start border-l border-outline-variant">
                        {isPos && (
                          <div
                            className="h-full bg-secondary rounded-r-full ts-bar-right"
                            style={{ width: `${Math.max(8, ratio)}%` }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`font-mono tabular-nums text-[13px] sm:text-[14px] font-bold text-right ${
                      isPos
                        ? 'text-secondary'
                        : isNeg
                          ? 'text-error'
                          : 'text-on-surface-variant'
                    }`}
                  >
                    {isPos
                      ? `Will get ${formatMoney(ms.netBalanceMinor, trip.currency)}`
                      : isNeg
                        ? `Pay ${formatMoney(Math.abs(ms.netBalanceMinor), trip.currency)}`
                        : 'All clear'}
                  </span>
                  <ChevronRight
                    className="w-4 h-4 text-on-surface-variant group-hover:text-on-surface transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Bills + Compact Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          id="expenses-feed"
          aria-label="Bills"
          className="lg:col-span-8 bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-4 ts-rise-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-[18px] font-semibold text-on-surface">
                Bills
              </h2>
              <p className="font-body text-[12px] text-on-surface-variant mt-0.5">
                Tap a bill to edit it.
              </p>
            </div>

            {!isViewer && (
              <button
                type="button"
                onClick={onOpenAddExpense}
                className="inline-flex items-center justify-center gap-1.5 bg-primary text-on-primary px-4 py-2 rounded-lg font-label text-[13px] hover:bg-tertiary ts-btn shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Add Bill</span>
              </button>
            )}
          </div>

          {expenses.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-4 h-4 text-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search bills..."
                  aria-label="Search bills"
                  className="w-full bg-surface-container-low border-0 rounded-lg pl-9 pr-3 py-2 text-[13px] text-on-surface placeholder:text-on-surface-variant focus:ring-2 focus:ring-accent focus:outline-none"
                />
              </div>

              <select
                value={selectedMemberFilter}
                onChange={(e) => setSelectedMemberFilter(e.target.value)}
                aria-label="Filter by friend"
                className="bg-surface-container-low border-0 rounded-lg px-3 py-2 text-[13px] font-label text-on-surface focus:ring-2 focus:ring-accent focus:outline-none cursor-pointer"
              >
                <option value="all">All friends</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory(null);
                    setSelectedMemberFilter('all');
                  }}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-surface-container-low text-[12px] font-label text-on-surface hover:bg-surface-container ts-btn cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          )}

          {groupedByDate.length === 0 ? (
            <div className="py-10 text-center flex flex-col items-center gap-3 border-t border-outline-variant/60">
              <p className="font-title text-[15px] font-semibold text-on-surface">
                {expenses.length === 0 ? 'No bills yet' : 'No bills found'}
              </p>
              <p className="font-body text-[13px] text-on-surface-variant max-w-xs">
                {expenses.length === 0
                  ? isViewer
                    ? 'No bills have been added to this trip yet.'
                    : 'Tap the button below to add your first bill.'
                  : 'Try another search or clear the filter.'}
              </p>
              {!isViewer && expenses.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenAddExpense}
                  className="px-5 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[13px] hover:bg-tertiary ts-btn shadow-sm cursor-pointer"
                >
                  Add First Bill
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {groupedByDate.map((group) => (
                <div key={group.date} className="flex flex-col">
                  <div className="flex items-center justify-between py-2 border-b border-outline-variant/70 text-[12px] font-label text-on-surface-variant">
                    <span>{formatShortDate(group.date)}</span>
                    <span className="font-mono tabular-nums">
                      Total {formatMoney(group.dayTotalMinor, trip.currency)}
                    </span>
                  </div>

                  <div className="divide-y divide-outline-variant/40">
                    {group.items.map((exp) => {
                      const info = expenseExplanations.get(exp.id);
                      const isExpanded = Boolean(expandedExpenseIds[exp.id]);
                      const payers = info?.payers ?? [];
                      const payerSummary =
                        payers.length === 0
                          ? 'No payer'
                          : payers.length === 1
                            ? `${payers[0].member.name} paid`
                            : `${payers.map((p) => `${p.member.name} (${formatMoney(p.amountMinor, trip.currency)})`).join(' & ')} paid`;

                      return (
                        <article key={exp.id} className="py-3.5 flex flex-col gap-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                            {!isViewer ? (
                              <button
                                type="button"
                                onClick={() => onEditExpense(exp.id)}
                                aria-label={`Edit ${exp.title}`}
                                className="flex items-start sm:items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                              >
                                <div className="w-10 h-10 rounded-xl bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                                  <CategoryIcon category={exp.category} className="w-[18px] h-[18px]" />
                                </div>
                                <div className="flex flex-col gap-0.5 min-w-0">
                                  <h3 className="font-title text-[15px] font-semibold text-on-surface group-hover:underline underline-offset-2 break-words">
                                    {exp.title}
                                  </h3>
                                  <p className="font-body text-[12px] text-on-surface-variant break-words">
                                    {payerSummary} · {info?.selectedCount ?? 0} sharing
                                  </p>
                                </div>
                              </button>
                            ) : (
                              <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                                <div className="w-10 h-10 rounded-xl bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                                  <CategoryIcon category={exp.category} className="w-[18px] h-[18px]" />
                                </div>
                                <div className="flex flex-col gap-0.5 min-w-0">
                                  <h3 className="font-title text-[15px] font-semibold text-on-surface break-words">
                                    {exp.title}
                                  </h3>
                                  <p className="font-body text-[12px] text-on-surface-variant break-words">
                                    {payerSummary} · {info?.selectedCount ?? 0} sharing
                                  </p>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0 pl-13 sm:pl-0">
                              <span className="font-mono tabular-nums text-[15px] font-bold text-on-surface whitespace-nowrap">
                                {formatMoney(exp.totalAmountMinor, trip.currency)}
                              </span>

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedExpenseIds((prev) => ({
                                    ...prev,
                                    [exp.id]: !prev[exp.id],
                                  }))
                                }
                                aria-expanded={isExpanded}
                                aria-label={`${isExpanded ? 'Hide' : 'Show'} split for ${exp.title}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container text-[12px] font-label text-on-surface-variant hover:text-on-surface ts-btn cursor-pointer whitespace-nowrap"
                              >
                                <span>{isExpanded ? 'Hide' : 'See split'}</span>
                                <ChevronDown
                                  className={`w-4 h-4 transition-transform duration-200 ${
                                    isExpanded ? 'rotate-180' : ''
                                  }`}
                                  aria-hidden="true"
                                />
                              </button>

                              {!isViewer && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteExpense(exp.id)}
                                  aria-label={`Delete ${exp.title}`}
                                  className="w-8 h-8 rounded-lg hover:bg-error-container flex items-center justify-center text-on-surface-variant hover:text-error ts-btn cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && info && (
                            <div className="ml-0 sm:ml-13 pt-2.5 border-t border-outline-variant/40 flex flex-col gap-1.5 ts-panel-reveal text-[13px]">
                              {info.memberEffects.map((row) => (
                                <div
                                  key={row.memberId}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-3 py-1.5"
                                >
                                  <div className="flex flex-col min-w-0">
                                    <span className="font-title font-medium text-on-surface break-words">
                                      {row.memberName}
                                    </span>
                                    <span className="text-[11px] text-on-surface-variant">
                                      Paid {row.paidMinor > 0 ? formatMoney(row.paidMinor, trip.currency) : formatMoney(0, trip.currency)}
                                      {' · '}
                                      Share {row.shareMinor > 0 ? formatMoney(row.shareMinor, trip.currency) : formatMoney(0, trip.currency)}
                                    </span>
                                  </div>

                                  <span
                                    className={`font-mono tabular-nums text-[12px] font-semibold ${
                                      row.netMinor >= 0 ? 'text-secondary' : 'text-error'
                                    }`}
                                  >
                                    {row.netMinor > 0
                                      ? `Gets ${formatMoney(row.netMinor, trip.currency)}`
                                      : row.netMinor < 0
                                        ? `Owes ${formatMoney(Math.abs(row.netMinor), trip.currency)} to ${row.owesToNames.join(' & ')}`
                                        : 'Paid own share'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Compact Category Breakdown */}
        <section
          aria-label="Spending by type"
          className="lg:col-span-4 bg-surface-container-lowest rounded-2xl ts-card p-5 flex flex-col gap-4 ts-rise-4"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-headline text-[18px] font-semibold text-on-surface">
              By Type
            </h2>
            {selectedCategory && (
              <button
                type="button"
                onClick={() => setSelectedCategory(null)}
                className="text-[12px] font-label font-semibold text-secondary hover:opacity-80 cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>

          {summary.categoryBreakdown.length === 0 ? (
            <p className="font-body text-[13px] text-on-surface-variant">
              Shows up after you add bills.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {summary.categoryBreakdown.map((item) => {
                const isSelected = selectedCategory === item.category;
                return (
                  <button
                    key={item.category}
                    type="button"
                    onClick={() =>
                      setSelectedCategory((prev) =>
                        prev === item.category ? null : item.category
                      )
                    }
                    className={`flex flex-col gap-1.5 text-left w-full rounded-xl p-2 -mx-2 transition-colors cursor-pointer ${
                      isSelected ? 'bg-surface-container-low' : 'hover:bg-surface-container-low/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="font-title font-medium text-on-surface">
                        {item.category}
                      </span>
                      <span className="font-mono tabular-nums text-on-surface">
                        {formatMoney(item.totalMinor, trip.currency)}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-surface-container-low overflow-hidden">
                      <div
                        className={`h-full ${getCategoryBarColor(item.category)} rounded-full ts-bar-right`}
                        style={{ width: `${Math.max(4, item.percentage)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
