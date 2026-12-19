import React from 'react';
import { RefreshCw } from 'lucide-react';
import { formatAuditActionLabel } from '../shared/audit';
import { formatTimestamp } from '../shared/splitMath';
import type { AppMode, AuditLogRecord } from '../shared/types';
import { MemberAvatar } from './uiPrimitives';

interface ActivityLogViewProps {
  auditLogs: AuditLogRecord[];
  mode?: AppMode;
  isOnline?: boolean;
  isDatabaseConnected?: boolean;
  needsCloudReauth?: boolean;
  pendingSyncCount?: number;
  isSyncing?: boolean;
  isRefreshingViewer?: boolean;
  onSyncNow?: () => void;
  onRefreshViewer?: () => void;
}

export function ActivityLogView({
  auditLogs,
  mode = 'admin',
  isOnline = true,
  isDatabaseConnected = false,
  needsCloudReauth = false,
  pendingSyncCount = 0,
  isSyncing = false,
  isRefreshingViewer = false,
  onSyncNow,
  onRefreshViewer,
}: ActivityLogViewProps) {
  const isViewer = mode === 'viewer';
  const busy = isViewer ? isRefreshingViewer : isSyncing;
  const hasPending = !isViewer && pendingSyncCount > 0;
  const canPush = !isViewer && Boolean(onSyncNow);
  const canRefresh = isViewer && Boolean(onRefreshViewer);

  const buttonLabel = isViewer
    ? busy
      ? 'Refreshing...'
      : 'Refresh'
    : busy
      ? 'Syncing...'
      : needsCloudReauth
        ? 'Sign in to sync'
        : hasPending
          ? `Sync (${pendingSyncCount})`
          : 'Sync';

  const buttonTitle = isViewer
    ? 'Load the latest updates from the database'
    : !isOnline
      ? 'Offline — connect to internet to sync updates'
      : needsCloudReauth
        ? 'Sign in to push changes to the database'
        : !isDatabaseConnected
          ? 'Connect your cloud account to sync updates for web viewers'
          : 'Push latest updates to the database so web viewers see them';

  return (
    <div className="max-w-3xl mx-auto">
      <section
        id="activity-log"
        className="bg-surface-container-lowest rounded-2xl p-5 sm:p-6 ts-card flex flex-col gap-4 ts-rise-1"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col min-w-0">
            <h2 className="font-title text-[18px] font-bold text-on-surface">
              History
            </h2>
            <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
              {auditLogs.length} {auditLogs.length === 1 ? 'change' : 'changes'}
              {!isViewer && hasPending
                ? ` · ${pendingSyncCount} waiting to sync`
                : ''}
            </span>
          </div>

          {(canPush || canRefresh) && (
            <button
              type="button"
              onClick={isViewer ? onRefreshViewer : onSyncNow}
              disabled={busy}
              title={buttonTitle}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-[13px] font-label font-semibold shrink-0 cursor-pointer ts-btn disabled:opacity-65 disabled:cursor-not-allowed ${
                hasPending || needsCloudReauth
                  ? 'bg-secondary text-on-secondary hover:opacity-92 shadow-sm'
                  : 'bg-surface-container-low text-on-surface hover:bg-surface-container'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${busy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{buttonLabel}</span>
            </button>
          )}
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
