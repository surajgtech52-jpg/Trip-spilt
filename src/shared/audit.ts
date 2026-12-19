import { generateLocalId } from './ids';
import type { AuditActionType, AuditLogRecord, AuthSession } from './types';

export interface CreateAuditLogInput {
  tripId: string;
  ownerId: string;
  session: Pick<AuthSession, 'userId' | 'name'>;
  actionType: AuditActionType;
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  timestamp?: string;
}

/**
 * Produces an immutable AuditLogRecord object.
 * The returned object is frozen in memory to guard against accidental mutation.
 */
export function createAuditLogEntry(input: CreateAuditLogInput): AuditLogRecord {
  const entry: AuditLogRecord = {
    id: generateLocalId(9),
    tripId: input.tripId,
    ownerId: input.ownerId,
    timestamp: input.timestamp ?? new Date().toISOString(),
    userId: input.session.userId,
    userName: input.session.name,
    actionType: input.actionType,
    targetType: input.targetType,
    targetId: input.targetId,
    summary: input.summary,
    previousValue: input.previousValue ?? null,
    newValue: input.newValue ?? null,
    syncStatus: 'pending',
  };
  return Object.freeze(entry);
}

export function formatAuditActionLabel(actionType: AuditActionType): string {
  switch (actionType) {
    case 'trip_created':
      return 'Trip created';
    case 'trip_updated':
      return 'Trip updated';
    case 'viewer_code_assigned':
      return 'Viewer code assigned';
    case 'member_added':
      return 'Member added';
    case 'member_removed':
      return 'Member removed';
    case 'expense_created':
      return 'Expense added';
    case 'expense_updated':
      return 'Expense edited';
    case 'expense_deleted':
      return 'Expense deleted';
    case 'participants_modified':
      return 'Split modified';
    case 'settlement_created':
      return 'Settlement recorded';
    case 'settlement_removed':
      return 'Settlement undone';
    case 'member_marked_paid':
      return 'Marked as paid';
    default:
      return 'Updated';
  }
}
