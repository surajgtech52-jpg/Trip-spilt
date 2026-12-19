import React from 'react';
import { formatMoney, formatShortDate } from '../shared/splitMath';
import type { TransferExplanation } from '../shared/ledgerExplain';
import type { CurrencyCode } from '../shared/types';

interface TransferExplanationPanelProps {
  explanation: TransferExplanation;
  currency: CurrencyCode;
}

export function TransferExplanationPanel({
  explanation,
  currency,
}: TransferExplanationPanelProps) {
  const { transfer, direct, groupAdjustmentMinor, isSimplified } = explanation;
  const { fromMemberName: fromName, toMemberName: toName } = transfer;
  const hasAnyDirect =
    direct.aOwesBItems.length > 0 ||
    direct.bOwesAItems.length > 0 ||
    direct.aSentToBMinor > 0 ||
    direct.bSentToAMinor > 0;

  return (
    <div className="pt-3 border-t border-outline-variant/60 flex flex-col gap-3 text-[13px] ts-panel-reveal bg-surface-container-low/50 rounded-xl p-3.5">
      {!hasAnyDirect && isSimplified ? (
        <p className="font-body text-on-surface-variant leading-relaxed">
          Adjusted from other bills so fewer people need to send money.
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {direct.aOwesBItems.length > 0 && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[12px] text-on-surface">
                <span className="font-medium">
                  {toName} paid for {fromName}
                </span>
                <span className="font-mono tabular-nums text-error font-semibold shrink-0">
                  {formatMoney(direct.grossAOwesBMinor, currency)}
                </span>
              </div>
              <ul className="pl-3 flex flex-col gap-0.5 text-[12px] text-on-surface-variant">
                {direct.aOwesBItems.map((item) => (
                  <li key={`ab-${item.expenseId}`} className="flex items-start justify-between gap-3">
                    <span className="break-words min-w-0">
                      {item.title} · {formatShortDate(item.date)}
                    </span>
                    <span className="font-mono tabular-nums shrink-0 text-on-surface">
                      {formatMoney(item.amountMinor, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {direct.bOwesAItems.length > 0 && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[12px] text-secondary">
                <span className="font-medium">
                  Minus: {fromName} paid for {toName}
                </span>
                <span className="font-mono tabular-nums font-semibold shrink-0">
                  −{formatMoney(direct.grossBOwesAMinor, currency)}
                </span>
              </div>
              <ul className="pl-3 flex flex-col gap-0.5 text-[12px] text-on-surface-variant">
                {direct.bOwesAItems.map((item) => (
                  <li key={`ba-${item.expenseId}`} className="flex items-start justify-between gap-3">
                    <span className="break-words min-w-0">
                      {item.title} · {formatShortDate(item.date)}
                    </span>
                    <span className="font-mono tabular-nums shrink-0 text-secondary">
                      −{formatMoney(item.amountMinor, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {direct.aSentToBMinor > 0 && (
            <div className="flex items-center justify-between gap-2 text-[12px] text-secondary">
              <span>Minus: already paid</span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                −{formatMoney(direct.aSentToBMinor, currency)}
              </span>
            </div>
          )}

          {direct.bSentToAMinor > 0 && (
            <div className="flex items-center justify-between gap-2 text-[12px] text-error">
              <span>Plus: {toName} already sent</span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                +{formatMoney(direct.bSentToAMinor, currency)}
              </span>
            </div>
          )}

          {isSimplified && (
            <div className="flex items-start justify-between gap-3 text-[12px] text-on-surface-variant pt-1.5 border-t border-outline-variant/50">
              <span className="break-words min-w-0">
                Adjusted from other bills
              </span>
              <span className="font-mono tabular-nums shrink-0 text-on-surface">
                {groupAdjustmentMinor > 0 ? '+' : ''}
                {formatMoney(groupAdjustmentMinor, currency)}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/60 text-[13px] font-bold text-on-surface">
        <span>
          {fromName} pays {toName}
        </span>
        <span className="font-mono tabular-nums text-error shrink-0">
          {formatMoney(transfer.amountMinor, currency)}
        </span>
      </div>
    </div>
  );
}
