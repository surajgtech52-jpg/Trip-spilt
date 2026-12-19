import React, { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { generateLocalId } from '../shared/ids';
import {
  buildParticipantRecords,
  formatMajorInput,
  formatMoney,
  getCurrencySymbol,
  toMinorUnits,
} from '../shared/splitMath';
import type {
  ExpenseCategory,
  ExpenseItemLine,
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberRecord,
  SplitMode,
  TripRecord,
} from '../shared/types';
import { MemberAvatar } from './uiPrimitives';

const CATEGORIES: ExpenseCategory[] = [
  'Food',
  'Stay',
  'Transport',
  'Drinks',
  'Activities',
  'Other',
];

const SPLIT_MODES: Array<{ id: SplitMode; label: string }> = [
  { id: 'equal', label: 'Equal' },
  { id: 'exact', label: 'Custom' },
  { id: 'item_wise', label: 'By Item' },
];

interface ExpenseFormViewProps {
  trip: TripRecord;
  members: MemberRecord[];
  existingExpense?: ExpenseRecord | null;
  existingParticipants?: ExpenseParticipantRecord[];
  onCancel: () => void;
  onSave: (payload: {
    expenseId?: string;
    title: string;
    totalAmountMinor: number;
    date: string;
    category: ExpenseCategory;
    splitMode: SplitMode;
    payers: Array<{ memberId: string; amountMinor: number }>;
    selectedMemberIds: string[];
    exactByMemberMinor: Record<string, number>;
    percentByMember: Record<string, number>;
    items: ExpenseItemLine[];
  }) => Promise<void>;
  onDelete?: (expenseId: string) => Promise<void>;
}

export function ExpenseFormView({
  trip,
  members,
  existingExpense,
  existingParticipants = [],
  onCancel,
  onSave,
  onDelete,
}: ExpenseFormViewProps) {
  const isEdit = Boolean(existingExpense);
  const symbol = getCurrencySymbol(trip.currency);
  const allMemberIds = useMemo(() => members.map((m) => m.id), [members]);

  const [title, setTitle] = useState(existingExpense?.title ?? '');
  const [totalInput, setTotalInput] = useState(
    existingExpense ? formatMajorInput(existingExpense.totalAmountMinor) : ''
  );
  const [date, setDate] = useState(
    existingExpense?.date ?? trip.startDate ?? new Date().toISOString().slice(0, 10)
  );
  const [category, setCategory] = useState<ExpenseCategory>(
    existingExpense?.category ?? 'Food'
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(() =>
    existingExpense?.splitMode && existingExpense.splitMode !== 'percent'
      ? existingExpense.splitMode
      : 'equal'
  );

  // Payers state
  const [payerChecked, setPayerChecked] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    if (existingExpense) {
      for (const p of existingExpense.payers) {
        if (p.amountMinor > 0) map[p.memberId] = true;
      }
    } else if (members[0]) {
      map[members[0].id] = true;
    }
    return map;
  });

  const [payerInputs, setPayerInputs] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (existingExpense) {
      for (const p of existingExpense.payers) {
        map[p.memberId] = formatMajorInput(p.amountMinor);
      }
    }
    return map;
  });

  // Selective participants state
  const [selectedSplit, setSelectedSplit] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    if (existingExpense && existingParticipants.length > 0) {
      const partMap = new Map(existingParticipants.map((p) => [p.memberId, p]));
      for (const m of members) {
        const rec = partMap.get(m.id);
        map[m.id] = Boolean(rec?.isSelected);
      }
    } else {
      for (const m of members) map[m.id] = true;
    }
    return map;
  });

  const [exactInputs, setExactInputs] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (existingExpense && existingParticipants.length > 0) {
      for (const p of existingParticipants) {
        if (p.isSelected) map[p.memberId] = formatMajorInput(p.shareAmountMinor);
      }
    }
    return map;
  });

  const [items, setItems] = useState<ExpenseItemLine[]>(() => {
    if (existingExpense?.items && existingExpense.items.length > 0) {
      return existingExpense.items;
    }
    return [
      {
        id: generateLocalId(6),
        label: '',
        amountMinor: 0,
        memberIds: members.map((m) => m.id),
      },
    ];
  });

  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totalAmountMinor = useMemo(() => {
    const n = parseFloat(totalInput);
    return Number.isFinite(n) && n > 0 ? toMinorUnits(n) : 0;
  }, [totalInput]);

  // Compute payer sum & remaining
  const payerEntries = useMemo(() => {
    return members
      .filter((m) => payerChecked[m.id])
      .map((m) => {
        const val = parseFloat(payerInputs[m.id] ?? '');
        return {
          memberId: m.id,
          amountMinor: Number.isFinite(val) && val > 0 ? toMinorUnits(val) : 0,
        };
      });
  }, [members, payerChecked, payerInputs]);

  const paidSumMinor = payerEntries.reduce((sum, p) => sum + p.amountMinor, 0);
  const remainingToAllocateMinor = totalAmountMinor - paidSumMinor;

  const selectedMemberIds = useMemo(
    () => members.filter((m) => selectedSplit[m.id]).map((m) => m.id),
    [members, selectedSplit]
  );

  const exactByMemberMinor = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of members) {
      const val = parseFloat(exactInputs[m.id] ?? '');
      map[m.id] = Number.isFinite(val) && val > 0 ? toMinorUnits(val) : 0;
    }
    return map;
  }, [members, exactInputs]);

  const computedSplit = useMemo(() => {
    return buildParticipantRecords({
      tripId: trip.id,
      expenseId: existingExpense?.id ?? 'preview',
      splitMode,
      totalAmountMinor,
      allMemberIds,
      selectedMemberIds,
      exactByMemberMinor,
      percentByMember: {},
      items,
    }).result;
  }, [
    trip.id,
    existingExpense?.id,
    splitMode,
    totalAmountMinor,
    allMemberIds,
    selectedMemberIds,
    exactByMemberMinor,
    items,
  ]);

  function handleTotalChange(raw: string) {
    setTotalInput(raw);
    const checkedIds = members.filter((m) => payerChecked[m.id]).map((m) => m.id);
    if (checkedIds.length === 1) {
      setPayerInputs((prev) => ({ ...prev, [checkedIds[0]]: raw }));
    }
  }

  function togglePayer(memberId: string, checked: boolean) {
    setPayerChecked((prev) => {
      const next = { ...prev, [memberId]: checked };
      const checkedIds = members.filter((m) => next[m.id]).map((m) => m.id);
      if (checkedIds.length === 1 && totalAmountMinor > 0) {
        setPayerInputs((pi) => ({
          ...pi,
          [checkedIds[0]]: formatMajorInput(totalAmountMinor),
        }));
      }
      if (!checked) {
        setPayerInputs((pi) => ({ ...pi, [memberId]: '' }));
      }
      return next;
    });
  }

  function splitPayersEvenly() {
    const checkedIds = members.filter((m) => payerChecked[m.id]).map((m) => m.id);
    if (checkedIds.length === 0 || totalAmountMinor <= 0) return;
    const base = Math.floor(totalAmountMinor / checkedIds.length);
    const rem = totalAmountMinor - base * checkedIds.length;
    const next: Record<string, string> = { ...payerInputs };
    checkedIds.forEach((id, idx) => {
      next[id] = formatMajorInput(base + (idx < rem ? 1 : 0));
    });
    setPayerInputs(next);
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      {
        id: generateLocalId(6),
        label: '',
        amountMinor: 0,
        memberIds: selectedMemberIds.length > 0 ? selectedMemberIds : allMemberIds,
      },
    ]);
  }

  function syncTotalFromItems() {
    const sum = items.reduce((s, item) => s + item.amountMinor, 0);
    if (sum > 0) {
      setTotalInput(formatMajorInput(sum));
      const checkedIds = members.filter((m) => payerChecked[m.id]).map((m) => m.id);
      if (checkedIds.length === 1) {
        setPayerInputs((prev) => ({ ...prev, [checkedIds[0]]: formatMajorInput(sum) }));
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!title.trim()) {
      setFormError('Enter an expense title.');
      return;
    }
    if (totalAmountMinor <= 0) {
      setFormError('Enter a valid amount greater than 0.');
      return;
    }
    if (remainingToAllocateMinor !== 0) {
      setFormError(
        `Upfront payer amounts must equal ${formatMoney(totalAmountMinor, trip.currency)}.`
      );
      return;
    }
    if (!computedSplit.isValid) {
      setFormError(computedSplit.validationError || 'Please balance the split shares.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        expenseId: existingExpense?.id,
        title: title.trim(),
        totalAmountMinor,
        date,
        category,
        splitMode,
        payers: payerEntries,
        selectedMemberIds,
        exactByMemberMinor,
        percentByMember: {},
        items,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-surface ts-ambient-bg text-on-surface flex flex-col ts-view-enter">
      {/* Modal Top Header */}
      <header className="sticky top-0 z-30 bg-surface/85 backdrop-blur-md border-b border-outline-variant/50 px-4 pt-3.5 pb-3">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close expense form"
              className="w-11 h-11 rounded-full bg-surface-container-lowest ts-card hover:bg-surface-container-low flex items-center justify-center text-on-surface ts-btn cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
            <h1 className="font-display text-[20px] sm:text-[24px] font-bold text-on-surface break-words">
              {isEdit ? 'Edit Bill' : 'Add Bill'}
            </h1>
          </div>
          <span className="font-mono text-[12px] text-on-surface bg-surface-container-lowest shadow-sm px-3.5 py-1.5 rounded-full shrink-0">
            {trip.viewerCode ?? trip.id}
          </span>
        </div>
      </header>

      {/* Form Body */}
      <form
        id="expense-form"
        onSubmit={handleSubmit}
        className="flex-1 w-full max-w-xl mx-auto px-4 pt-3 pb-32 flex flex-col gap-5"
      >
        {/* Core Details Card */}
        <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-4 ts-rise-1">
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-[12px] text-on-surface">Bill Name</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Dinner, Taxi, Hotel"
              className="w-full bg-surface-container-low border-0 rounded-md px-3.5 py-2.5 font-body text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-[12px] text-on-surface">Amount</span>
              <div className="relative flex items-center">
                <span
                  aria-hidden="true"
                  className="absolute left-3.5 font-label text-[14px] text-on-surface-variant"
                >
                  {symbol}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  value={totalInput}
                  onChange={(e) => handleTotalChange(e.target.value)}
                  placeholder="0"
                  className="w-full bg-surface-container-low border-0 rounded-md pl-8 pr-3 py-2.5 font-headline text-[17px] font-bold text-on-surface tabular-nums focus:ring-2 focus:ring-primary focus:outline-none"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-label text-[12px] text-on-surface">Date</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full bg-surface-container-low border-0 rounded-md px-3 py-2.5 font-body text-[14px] text-on-surface tabular-nums focus:ring-2 focus:ring-primary focus:outline-none"
              />
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="font-label text-[12px] text-on-surface">Category</span>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-3.5 py-1.5 rounded-full font-label text-[12px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface-container-low text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Who Paid Upfront? (Multi-Payer Support) */}
        <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-3.5 ts-rise-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-[18px] font-semibold text-on-surface">
                Who Paid?
              </h2>
              <p className="font-body text-[12px] text-on-surface-variant">
                Tick who gave money and type how much.
              </p>
            </div>
            {payerEntries.length >= 2 && totalAmountMinor > 0 && (
              <button
                type="button"
                onClick={splitPayersEvenly}
                className="inline-flex items-center px-3.5 py-1.5 rounded-full bg-surface-container-low border border-outline-variant text-on-surface font-label text-[12px] hover:bg-surface-container transition-colors shrink-0 cursor-pointer whitespace-nowrap"
              >
                Split even
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {members.map((m) => {
              const checked = Boolean(payerChecked[m.id]);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 bg-surface-container-low rounded-lg px-3 py-2.5"
                >
                  <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => togglePayer(m.id, e.target.checked)}
                      className="w-4 h-4 rounded accent-primary cursor-pointer"
                    />
                    <MemberAvatar name={m.name} tone={m.avatarTone} size="sm" />
                    <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                      {m.name}
                    </span>
                  </label>
                  <div className="relative flex items-center w-28 shrink-0">
                    <span className="absolute left-3 font-label text-[12px] text-on-surface-variant">
                      {symbol}
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      disabled={!checked}
                      value={checked ? (payerInputs[m.id] ?? '') : '0'}
                      onChange={(e) =>
                        setPayerInputs((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                      aria-label={`Amount paid by ${m.name}`}
                      className={`w-full border-0 rounded-full pl-6 pr-3 py-1.5 font-label text-[12px] text-right tabular-nums focus:outline-none focus:ring-2 focus:ring-primary ${
                        checked
                          ? 'bg-surface-container-lowest text-on-surface shadow-sm'
                          : 'bg-transparent text-on-surface-variant opacity-60'
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className={`flex items-center justify-between rounded-full px-4 py-2.5 ${
              remainingToAllocateMinor === 0
                ? 'bg-primary-container text-on-primary-container'
                : 'bg-error-container text-on-error-container'
            }`}
          >
            <span className="font-label text-[12px]">
              {remainingToAllocateMinor === 0
                ? 'All matched!'
                : remainingToAllocateMinor > 0
                  ? 'Left to add:'
                  : 'Too much by:'}
            </span>
            <span className="font-headline text-[15px] font-bold tabular-nums">
              {formatMoney(Math.abs(remainingToAllocateMinor), trip.currency)}
            </span>
          </div>
        </section>

        {/* How to Split? (Selective Split Math) */}
        <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-3.5 ts-rise-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-[18px] font-semibold text-on-surface">
              Who Shares?
            </h2>
            <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
              {selectedMemberIds.length}/{members.length} friends
            </span>
          </div>

          {/* Segmented Pill Tabs */}
          <div
            role="tablist"
            aria-label="Split mode"
            className="grid grid-cols-3 bg-surface-container-low p-1 rounded-full gap-1"
          >
            {SPLIT_MODES.map((tab) => {
              const active = splitMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSplitMode(tab.id)}
                  className={`py-2 px-1 rounded-full font-label text-[12px] transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Quick Select All Helper */}
          {splitMode !== 'item_wise' && (
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => {
                  const allSelected = selectedMemberIds.length === members.length;
                  const next: Record<string, boolean> = {};
                  for (const m of members) next[m.id] = !allSelected;
                  setSelectedSplit(next);
                }}
                className="font-label text-on-surface-variant hover:text-on-surface underline cursor-pointer"
              >
                {selectedMemberIds.length === members.length ? 'Clear all' : 'Select all'}
              </button>
            </div>
          )}

          {/* Member Split Rows */}
          {splitMode === 'item_wise' ? (
            <div className="flex flex-col gap-3">
              {items.map((item, idx) => (
                <div
                  key={item.id}
                  className="bg-surface-container-low rounded-lg p-3 flex flex-col gap-2.5"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={item.label}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row) =>
                            row.id === item.id ? { ...row, label: e.target.value } : row
                          )
                        )
                      }
                      placeholder={`Item ${idx + 1} (e.g., Starters)`}
                      className="flex-1 bg-surface-container-lowest border-0 rounded-md px-3 py-1.5 text-[13px] text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
                    />
                    <div className="relative flex items-center w-24 shrink-0">
                      <span className="absolute left-2.5 text-[12px] text-on-surface-variant">
                        {symbol}
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        inputMode="decimal"
                        value={item.amountMinor > 0 ? formatMajorInput(item.amountMinor) : ''}
                        onChange={(e) => {
                          const n = parseFloat(e.target.value);
                          const minor = Number.isFinite(n) && n > 0 ? toMinorUnits(n) : 0;
                          setItems((prev) =>
                            prev.map((row) =>
                              row.id === item.id ? { ...row, amountMinor: minor } : row
                            )
                          );
                        }}
                        placeholder="0"
                        className="w-full bg-surface-container-lowest border-0 rounded-md pl-6 pr-2 py-1.5 text-[13px] text-right tabular-nums focus:ring-2 focus:ring-primary focus:outline-none"
                      />
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) => prev.filter((row) => row.id !== item.id))
                        }
                        aria-label="Remove item"
                        className="w-8 h-8 rounded-full hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {members.map((m) => {
                      const assigned = item.memberIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setItems((prev) =>
                              prev.map((row) =>
                                row.id === item.id
                                  ? {
                                      ...row,
                                      memberIds: assigned
                                        ? row.memberIds.filter((id) => id !== m.id)
                                        : [...row.memberIds, m.id],
                                    }
                                  : row
                              )
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-label cursor-pointer transition-colors ${
                            assigned
                              ? 'bg-primary text-on-primary'
                              : 'bg-surface-container-lowest text-on-surface-variant'
                          }`}
                        >
                          {m.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={addItemRow}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-surface-container-low text-on-surface font-label text-[12px] hover:bg-surface-container cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Item</span>
                </button>
                <button
                  type="button"
                  onClick={syncTotalFromItems}
                  className="text-[12px] font-label text-on-surface underline cursor-pointer"
                >
                  Use item total
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {members.map((m) => {
                const included = Boolean(selectedSplit[m.id]);
                const computedMinor = computedSplit.sharesByMemberId[m.id] ?? 0;

                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-3 bg-surface-container-low rounded-lg px-3 py-2.5"
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={included}
                        onChange={(e) =>
                          setSelectedSplit((prev) => ({
                            ...prev,
                            [m.id]: e.target.checked,
                          }))
                        }
                        className="w-4 h-4 rounded accent-primary cursor-pointer"
                      />
                      <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                        {m.name}
                      </span>
                    </label>

                    {splitMode === 'exact' && included ? (
                      <div className="relative flex items-center w-28 shrink-0">
                        <span className="absolute left-3 text-[12px] text-on-surface-variant">
                          {symbol}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          value={exactInputs[m.id] ?? ''}
                          onChange={(e) =>
                            setExactInputs((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          placeholder="0"
                          className="w-full bg-surface-container-lowest border-0 rounded-full pl-6 pr-3 py-1.5 font-label text-[12px] text-right tabular-nums shadow-sm focus:ring-2 focus:ring-primary focus:outline-none"
                        />
                      </div>
                    ) : (
                      <span
                        className={`px-3 py-1 rounded-full font-label text-[12px] tabular-nums shadow-sm ${
                          included
                            ? 'bg-surface-container-lowest text-on-surface'
                            : 'bg-transparent text-on-surface-variant shadow-none'
                        }`}
                      >
                        {formatMoney(included ? computedMinor : 0, trip.currency, {
                          showZeroDecimals: true,
                        })}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {computedSplit.remainderDistributedMinor > 0 && splitMode === 'equal' && (
            <p className="text-[11px] text-on-surface-variant">
              Adjusted by {formatMoney(1, trip.currency)} so total stays {formatMoney(totalAmountMinor, trip.currency)}.
            </p>
          )}

          {!computedSplit.isValid && computedSplit.validationError && (
            <p className="text-[12px] font-label text-error bg-error-container/70 rounded-md px-3 py-2">
              {computedSplit.validationError}
            </p>
          )}
        </section>

        {formError && (
          <p className="text-[12px] font-label text-error bg-error-container rounded-md px-3 py-2">
            {formError}
          </p>
        )}

        {isEdit && onDelete && existingExpense && (
          <button
            type="button"
            onClick={() => void onDelete(existingExpense.id)}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-full bg-error-container text-on-error-container font-label text-[13px] hover:opacity-90 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            <span>Delete Bill</span>
          </button>
        )}
      </form>

      {/* Sticky Bottom Action Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-30 bg-inverse-surface text-inverse-on-surface rounded-t-2xl px-4 py-3.5 shadow-[var(--shadow-floating)]">
        <div className="max-w-xl mx-auto grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center justify-center bg-white/15 text-white px-4 py-3 rounded-full font-label text-[14px] hover:bg-white/25 transition-colors ts-btn cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="expense-form"
            disabled={saving}
            className="inline-flex items-center justify-center bg-secondary text-on-secondary font-bold px-4 py-3 rounded-full font-label text-[14px] hover:opacity-90 disabled:opacity-60 transition-opacity ts-btn cursor-pointer"
          >
            {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Save Bill'}
          </button>
        </div>
      </footer>
    </div>
  );
}
