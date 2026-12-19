import React from 'react';
import { formatAuditActionLabel } from '../shared/audit';
import { formatTimestamp } from '../shared/splitMath';
import type { AuditLogRecord } from '../shared/types';
import { MemberAvatar } from './uiPrimitives';

interface ActivityLogViewProps {
  auditLogs: AuditLogRecord[];
}

export function ActivityLogView({ auditLogs }: ActivityLogViewProps) {
  return (
    <div className="max-w-3xl mx-auto">
      <section
        id="activity-log"
        className="bg-surface-container-lowest rounded-2xl p-5 sm:p-6 ts-card flex flex-col gap-4 ts-rise-1"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-title text-[18px] font-bold text-on-surface">
            History
          </h2>
          <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
            {auditLogs.length} {auditLogs.length === 1 ? 'change' : 'changes'}
          </span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="font-body text-[14px] text-on-surface-variant">
            Nothing has happened yet.
          </p>
        ) : (
          <ol className="flex flex-col gap-4 border-l border-outline-variant pl-4 ml-2">
            {auditLogs.map((log) => {
              const tone =
                log.actionType === 'expense_deleted' || log.actionType === 'settlement_removed'
                  ? 'rose'
                  : log.actionType === 'settlement_created' || log.actionType === 'member_marked_paid'
                    ? 'mint'
                    : 'dark';

              return (
                <li key={log.id} className="flex items-start gap-3">
                  <MemberAvatar name={log.userName} tone={tone} size="sm" />
                  <div className="flex flex-col min-w-0">
                    <p className="font-body text-[14px] leading-[20px] text-on-surface break-words">
                      {log.summary}
                    </p>
                    <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
                      {formatTimestamp(log.timestamp)} · {formatAuditActionLabel(log.actionType)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
