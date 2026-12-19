export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';

export type ExpenseCategory =
  | 'Stay'
  | 'Activities'
  | 'Food'
  | 'Transport'
  | 'Drinks'
  | 'Other';

export type SplitMode = 'equal' | 'exact' | 'percent' | 'item_wise';

export type AuditActionType =
  | 'trip_created'
  | 'trip_updated'
  | 'viewer_code_assigned'
  | 'member_added'
  | 'member_removed'
  | 'expense_created'
  | 'expense_updated'
  | 'expense_deleted'
  | 'participants_modified'
  | 'settlement_created'
  | 'settlement_removed'
  | 'member_marked_paid';

export type SyncStatus = 'synced' | 'pending' | 'failed';

export type AppMode = 'admin' | 'viewer';

export type RouteView =
  | 'landing'
  | 'dashboard'
  | 'add-expense'
  | 'members'
  | 'settle-up'
  | 'activity-log';

export interface AuthSession {
  userId: string;
  email: string;
  name: string;
  provider: 'd1' | 'local';
  signedInAt: string;
  lastVerifiedAt: string;
  isOfflineSession: boolean;
}

export interface LocalAccountRecord {
  userId: string;
  email: string;
  displayName: string;
  passwordHash: string; // PBKDF2-SHA256 format: iterations$saltHex$hashHex
  failedAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RateLimitRecord {
  bucketKey: string;
  attempts: number;
  windowStartMs: number;
  blockedUntilMs: number | null;
}

export interface TripRecord {
  id: string; // Local Base-62 NanoID (< 10 chars)
  ownerId: string; // Account isolation boundary
  name: string;
  currency: CurrencyCode;
  viewerCode: string | null; // Assigned/verified online against D1 UNIQUE constraint
  viewerCodeVerifiedRemote: boolean;
  startDate: string; // YYYY-MM-DD
  icon: 'landscape' | 'coffee' | 'beach' | 'compass';
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
  version: number;
}

export interface MemberRecord {
  id: string;
  tripId: string;
  ownerId: string;
  name: string;
  avatarTone: 'dark' | 'neutral' | 'rose' | 'mint' | 'indigo' | 'amber';
  isActive: boolean;
  paidStatusOverride?: boolean; // Optional manual status hint; balance comes from math
  joinedAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface ExpensePayerEntry {
  memberId: string;
  amountMinor: number; // Integer minor units (paise/cents)
}

export interface ExpenseItemLine {
  id: string;
  label: string;
  amountMinor: number;
  memberIds: string[];
}

export interface ExpenseRecord {
  id: string;
  tripId: string;
  ownerId: string;
  title: string;
  totalAmountMinor: number; // Integer minor units (paise/cents)
  date: string; // YYYY-MM-DD
  category: ExpenseCategory;
  splitMode: SplitMode;
  payers: ExpensePayerEntry[];
  items?: ExpenseItemLine[];
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
  version: number;
}

/**
 * Relational selective split mapping table row.
 * Stores exact computed share for each member participating in an expense.
 * Unselected members explicitly have isSelected: false and shareAmountMinor: 0.
 */
export interface ExpenseParticipantRecord {
  id: string; // `${expenseId}:${memberId}`
  tripId: string;
  expenseId: string;
  memberId: string;
  isSelected: boolean;
  shareAmountMinor: number; // 0 when unselected
  percentBps?: number; // Basis points (10000 = 100.00%) for percent splits
  updatedAt: string;
  syncStatus: SyncStatus;
}

export interface SettlementRecord {
  id: string;
  tripId: string;
  ownerId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  note: string;
  paidAt: string;
  createdBy: string;
  syncStatus: SyncStatus;
}

/**
 * Immutable audit trail entry. Never updated or deleted.
 */
export interface AuditLogRecord {
  id: string;
  tripId: string;
  ownerId: string;
  timestamp: string;
  userId: string;
  userName: string;
  actionType: AuditActionType;
  targetType: 'trip' | 'member' | 'expense' | 'participant' | 'settlement';
  targetId: string;
  summary: string;
  previousValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  syncStatus: SyncStatus;
}

export interface SyncQueueItem {
  id?: number;
  ownerId: string;
  tripId: string;
  entityType: 'trip' | 'member' | 'expense' | 'expense_participant' | 'settlement' | 'audit_log';
  entityId: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface MemberItemizedExpense {
  expenseId: string;
  title: string;
  date: string;
  category: ExpenseCategory;
  totalAmountMinor: number;
  splitMode: SplitMode;
  amountMinor: number; // Either paid upfront or owed share
  selectedCount: number;
  detailLabel: string;
}

export interface MemberBalanceSummary {
  member: MemberRecord;
  paidUpfrontMinor: number;
  billShareMinor: number;
  settledOutMinor: number; // Cash this member sent to settle debts
  settledInMinor: number; // Cash this member received from others
  netBeforeSettlementsMinor: number; // paidUpfront - billShare
  netBalanceMinor: number; // Positive = gets back, Negative = owes
  status: 'gets_back' | 'owes' | 'settled';
  paidItems: MemberItemizedExpense[];
  owedItems: MemberItemizedExpense[];
  settlements: SettlementRecord[];
}

export interface SuggestedTransfer {
  fromMemberId: string;
  fromMemberName: string;
  toMemberId: string;
  toMemberName: string;
  amountMinor: number;
}

export interface CategoryBreakdownItem {
  category: ExpenseCategory;
  totalMinor: number;
  percentage: number;
  count: number;
}

export interface TripComputedSummary {
  trip: TripRecord;
  totalSpendMinor: number;
  totalSettledMinor: number;
  totalPendingMinor: number;
  perPersonAverageMinor: number;
  expenseCount: number;
  memberCount: number;
  memberSummaries: MemberBalanceSummary[];
  suggestedTransfers: SuggestedTransfer[];
  categoryBreakdown: CategoryBreakdownItem[];
  expensesByDate: Record<string, ExpenseRecord[]>;
}

export interface TripSnapshotPayload {
  trip: TripRecord;
  members: MemberRecord[];
  expenses: ExpenseRecord[];
  participants: ExpenseParticipantRecord[];
  settlements: SettlementRecord[];
  auditLogs: AuditLogRecord[];
}
