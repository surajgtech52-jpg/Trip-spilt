import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileDown,
  Undo2,
} from 'lucide-react';
import { explainSuggestedTransfers } from '../shared/ledgerExplain';
import {
  formatMajorInput,
  formatMoney,
  formatTimestamp,
  getCurrencySymbol,
  toMinorUnits,
} from '../shared/splitMath';
import type {
  AppMode,
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberRecord,
  SettlementRecord,
  SuggestedTransfer,
  TripComputedSummary,
} from '../shared/types';
import { TransferExplanationPanel } from './TransferExplanationPanel';
import { MemberAvatar } from './uiPrimitives';

interface SettleUpViewProps {
  summary: TripComputedSummary;
  members: MemberRecord[];
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
  mode: AppMode;
  preselectedFromMemberId?: string | null;
  onMarkTransferPaid: (transfer: SuggestedTransfer) => Promise<void>;
  onRecordCustomPayment: (payload: {
    fromMemberId: string;
    toMemberId: string;
    amountMinor: number;
    note: string;
  }) => Promise<void>;
  onUndoSettlement: (settlementId: string) => Promise<void>;
  onCopyWhatsAppSummary: () => void;
  onExportPdf: () => void;
}

export function SettleUpView({
  summary,
  members,
  expenses,
  participants,
  settlements,
  mode,
  preselectedFromMemberId,
  onMarkTransferPaid,
  onRecordCustomPayment,
  onUndoSettlement,
  onCopyWhatsAppSummary,
  onExportPdf,
}: SettleUpViewProps) {
  const isViewer = mode === 'viewer';
  const { trip, suggestedTransfers } = summary;
  const symbol = getCurrencySymbol(trip.currency);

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

  const defaultFrom =
    preselectedFromMemberId && members.some((m) => m.id === preselectedFromMemberId)
      ? preselectedFromMemberId
      : suggestedTransfers[0]?.fromMemberId ?? members[0]?.id ?? '';
  const defaultTo =
    suggestedTransfers.find((t) => t.fromMemberId === defaultFrom)?.toMemberId ??
    members.find((m) => m.id !== defaultFrom)?.id ??
    members[0]?.id ??
    '';

  const [fromMemberId, setFromMemberId] = useState(defaultFrom);
  const [toMemberId, setToMemberId] = useState(defaultTo);

  useEffect(() => {
    if (preselectedFromMemberId && members.some((m) => m.id === preselectedFromMemberId)) {
      setFromMemberId(preselectedFromMemberId);
      const nextTo =
        suggestedTransfers.find((t) => t.fromMemberId === preselectedFromMemberId)?.toMemberId ??
        members.find((m) => m.id !== preselectedFromMemberId)?.id ??
        '';
      if (nextTo) setToMemberId(nextTo);
    }
  }, [preselectedFromMemberId, members, suggestedTransfers]);
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);

  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [customKey, setCustomKey] = useState<string | null>(null);
  const [customAmountInput, setCustomAmountInput] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function handleCustomSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const n = parseFloat(amountInput);
    const amountMinor = Number.isFinite(n) && n > 0 ? toMinorUnits(n) : 0;

    if (fromMemberId === toMemberId) {
      setFormError('Choose two different members.');
      return;
    }
    if (amountMinor <= 0) {
      setFormError('Enter an amount greater than 0.');
      return;
    }

    setSubmitting(true);
    try {
      await onRecordCustomPayment({
        fromMemberId,
        toMemberId,
        amountMinor,
        note: noteInput.trim() || 'UPI',
      });
      setAmountInput('');
      setNoteInput('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleCopyClick() {
    onCopyWhatsAppSummary();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Pending Transfers (with Math Proof) + Completed Payments */}
      <div className="lg:col-span-7 flex flex-col gap-6">
        <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-4 ts-rise-1">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="font-headline text-[18px] font-bold text-on-surface">
                Still to Pay
              </h2>
              <p className="font-body text-[12px] text-on-surface-variant mt-0.5">
                Tap Mark Paid after sending money.
              </p>
            </div>
            <span
              className={`font-mono tabular-nums text-[13px] font-semibold shrink-0 ${
                summary.totalPendingMinor === 0 ? 'text-secondary' : 'text-error'
              }`}
            >
              {summary.totalPendingMinor === 0
                ? 'All settled'
                : `${formatMoney(summary.totalPendingMinor, trip.currency)} left`}
            </span>
          </div>

          {transferExplanations.length === 0 ? (
            <div className="py-5 border-t border-outline-variant/60 text-[13px] text-secondary font-medium">
              Everyone is paid up!
            </div>
          ) : (
            <div className="divide-y divide-outline-variant/60 border-t border-outline-variant/60">
              {transferExplanations.map((explanation) => {
                const { transfer } = explanation;
                const key = `${transfer.fromMemberId}->${transfer.toMemberId}`;
                const fromM = memberById.get(transfer.fromMemberId);
                const toM = memberById.get(transfer.toMemberId);
                const isExpanded = Boolean(expandedKeys[key]);
                const isCustomOpen = customKey === key;
                const busy = busyKey === key;

                return (
                  <div key={key} className="py-4 flex flex-col gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex -space-x-1.5 shrink-0">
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
                          <span className="font-title text-[16px] font-bold text-on-surface flex items-center gap-1.5 flex-wrap">
                            <span>{transfer.fromMemberName}</span>
                            <span className="font-body font-normal text-[14px] text-on-surface-variant">
                              pays
                            </span>
                            <span>{transfer.toMemberName}</span>
                            <ArrowRight
                              className="w-3.5 h-3.5 text-on-surface-variant shrink-0 hidden sm:inline"
                              aria-hidden="true"
                            />
                            <span className="font-mono tabular-nums text-error font-bold">
                              {formatMoney(transfer.amountMinor, trip.currency)}
                            </span>
                          </span>
                          <div className="flex items-center gap-2 text-[12px] text-on-surface-variant flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
                              }
                              aria-expanded={isExpanded}
                              className="inline-flex items-center gap-0.5 font-label text-on-surface-variant underline underline-offset-2 hover:text-on-surface cursor-pointer"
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
                      </div>

                      {!isViewer ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setCustomError(null);
                              if (isCustomOpen) {
                                setCustomKey(null);
                              } else {
                                setCustomKey(key);
                                setCustomAmountInput(formatMajorInput(transfer.amountMinor));
                              }
                            }}
                            className="bg-surface-container-low text-on-surface px-3 py-2 rounded-lg font-label text-[12px] hover:bg-surface-container disabled:opacity-60 ts-btn cursor-pointer whitespace-nowrap"
                          >
                            Other amount
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyKey(key);
                              try {
                                await onMarkTransferPaid(transfer);
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="bg-secondary text-on-secondary px-4 py-2 rounded-lg font-label text-[12px] hover:opacity-90 disabled:opacity-60 ts-btn shadow-sm cursor-pointer whitespace-nowrap"
                          >
                            {busy ? 'Saving...' : 'Mark Paid'}
                          </button>
                        </div>
                      ) : (
                        <span className="font-label text-[12px] text-error shrink-0">Pending</span>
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
                            setCustomError('Enter an amount greater than 0.');
                            return;
                          }
                          setBusyKey(key);
                          try {
                            await onRecordCustomPayment({
                              fromMemberId: transfer.fromMemberId,
                              toMemberId: transfer.toMemberId,
                              amountMinor,
                              note:
                                amountMinor < transfer.amountMinor
                                  ? 'Partial payment'
                                  : 'Custom payment',
                            });
                            setCustomKey(null);
                            setCustomAmountInput('');
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="pt-2.5 border-t border-outline-variant/60 flex flex-col gap-2 ts-panel-reveal"
                      >
                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                          <div className="relative flex items-center flex-1 min-w-[150px]">
                            <span className="absolute left-3 font-label text-[12px] text-on-surface-variant">
                              {symbol}
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              inputMode="decimal"
                              value={customAmountInput}
                              onChange={(e) => setCustomAmountInput(e.target.value)}
                              autoFocus
                              className="w-full bg-surface-container-low border-0 rounded-lg pl-7 pr-3 py-2 text-[13px] font-mono tabular-nums text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={busy}
                            className="bg-primary text-on-primary px-4 py-2 rounded-lg font-label text-[12px] hover:bg-tertiary disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {busy ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomKey(null);
                              setCustomError(null);
                            }}
                            className="bg-surface-container-low text-on-surface px-3 py-2 rounded-lg font-label text-[12px] hover:bg-surface-container cursor-pointer whitespace-nowrap"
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

        {/* Completed Settlements */}
        <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-3 ts-rise-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-headline text-[17px] font-bold text-on-surface">
              Already Paid
            </h2>
            <span className="font-mono tabular-nums text-[12px] text-on-surface-variant">
              {settlements.length}
            </span>
          </div>

          {settlements.length === 0 ? (
            <p className="font-body text-[13px] text-on-surface-variant pt-2 border-t border-outline-variant/60">
              No payments yet.
            </p>
          ) : (
            <div className="divide-y divide-outline-variant/50 border-t border-outline-variant/60">
              {settlements.map((s) => {
                const fromName = memberById.get(s.fromMemberId)?.name ?? 'Member';
                const toName = memberById.get(s.toMemberId)?.name ?? 'Member';
                return (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BadgeCheck className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                          {fromName} → {toName}
                        </span>
                        <span className="font-body text-[12px] text-on-surface-variant break-words">
                          {formatTimestamp(s.paidAt)} · {s.note}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-[14px] font-bold text-secondary">
                        {formatMoney(s.amountMinor, trip.currency)}
                      </span>
                      {!isViewer && (
                        <button
                          type="button"
                          onClick={() => void onUndoSettlement(s.id)}
                          aria-label={`Undo payment from ${fromName} to ${toName}`}
                          title="Undo payment"
                          className="w-8 h-8 rounded-lg hover:bg-surface-container-low text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer"
                        >
                          <Undo2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Right Column: Record Custom Payment + Share */}
      <div className="lg:col-span-5 flex flex-col gap-6">
        {!isViewer && members.length >= 2 && (
          <section className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-4 ts-rise-2">
            <h2 className="font-headline text-[17px] font-bold text-on-surface">
              Add Payment
            </h2>

            <form onSubmit={handleCustomSubmit} className="flex flex-col gap-3.5">
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[12px] text-on-surface-variant">Who paid</span>
                  <select
                    value={fromMemberId}
                    onChange={(e) => setFromMemberId(e.target.value)}
                    className="w-full bg-surface-container-low border-0 rounded-lg px-3 py-2.5 font-body text-[14px] text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-[12px] text-on-surface-variant">To whom</span>
                  <select
                    value={toMemberId}
                    onChange={(e) => setToMemberId(e.target.value)}
                    className="w-full bg-surface-container-low border-0 rounded-lg px-3 py-2.5 font-body text-[14px] text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
                  >
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="font-label text-[12px] text-on-surface-variant">Amount</span>
                  <div className="relative flex items-center">
                    <span className="absolute left-3 font-label text-[13px] text-on-surface-variant">
                      {symbol}
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="850"
                      className="w-full bg-surface-container-low border-0 rounded-lg pl-8 pr-3 py-2.5 font-mono text-[13px] text-on-surface tabular-nums focus:ring-2 focus:ring-primary focus:outline-none"
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-[12px] text-on-surface-variant">Note</span>
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="e.g., GPay"
                    className="w-full bg-surface-container-low border-0 rounded-lg px-3 py-2.5 font-body text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
                  />
                </label>
              </div>

              {formError && (
                <p className="text-[12px] font-label text-error bg-error-container/70 rounded-lg px-3 py-2">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-5 py-2.5 rounded-lg font-label text-[13px] hover:bg-tertiary disabled:opacity-60 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-[17px] h-[17px]" aria-hidden="true" />
                <span>{submitting ? 'Saving...' : 'Save Payment'}</span>
              </button>
            </form>
          </section>
        )}

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleCopyClick}
            className="w-full inline-flex items-center justify-center gap-2 bg-surface-container-lowest text-on-surface px-5 py-3 rounded-xl ts-card font-label text-[13px] hover:bg-surface-container-low ts-btn cursor-pointer"
          >
            <Copy className="w-[17px] h-[17px]" aria-hidden="true" />
            <span>{copied ? 'Copied!' : 'Share on WhatsApp'}</span>
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="w-full inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-5 py-3 rounded-xl shadow-sm font-label text-[13px] hover:bg-tertiary ts-btn cursor-pointer"
          >
            <FileDown className="w-[17px] h-[17px]" aria-hidden="true" />
            <span>Save PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
