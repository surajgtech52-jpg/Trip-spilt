import Dexie, { type Table } from 'dexie';
import { createAuditLogEntry } from '../shared/audit';
import { generateLocalId, generateUniqueViewerCode, normalizeViewerCode } from '../shared/ids';
import { buildParticipantRecords, formatMoney, toMinorUnits } from '../shared/splitMath';
import type {
  AuditLogRecord,
  AuthSession,
  CurrencyCode,
  ExpenseCategory,
  ExpenseItemLine,
  ExpenseParticipantRecord,
  ExpensePayerEntry,
  ExpenseRecord,
  LocalAccountRecord,
  MemberRecord,
  RateLimitRecord,
  SettlementRecord,
  SplitMode,
  SyncQueueItem,
  TripRecord,
  TripSnapshotPayload,
} from '../shared/types';

export class TripSplitDatabase extends Dexie {
  trips!: Table<TripRecord, string>;
  members!: Table<MemberRecord, string>;
  expenses!: Table<ExpenseRecord, string>;
  expense_participants!: Table<ExpenseParticipantRecord, string>;
  settlements!: Table<SettlementRecord, string>;
  audit_logs!: Table<AuditLogRecord, string>;
  sessions!: Table<AuthSession, string>;
  local_accounts!: Table<LocalAccountRecord, string>;
  local_rate_limits!: Table<RateLimitRecord, string>;
  sync_queue!: Table<SyncQueueItem, number>;

  constructor() {
    super('tripsplit_local_db');
    this.version(1).stores({
      trips: 'id, ownerId, viewerCode, updatedAt, syncStatus',
      members: 'id, tripId, ownerId, isActive',
      expenses: 'id, tripId, ownerId, date, category, syncStatus',
      expense_participants: 'id, tripId, expenseId, memberId, isSelected',
      settlements: 'id, tripId, ownerId, fromMemberId, toMemberId, paidAt',
      audit_logs: 'id, tripId, ownerId, timestamp, actionType, targetId',
      sessions: 'userId, email',
      sync_queue: '++id, ownerId, tripId, entityType, entityId, createdAt',
    });
    this.version(2).stores({
      trips: 'id, ownerId, viewerCode, updatedAt, syncStatus',
      members: 'id, tripId, ownerId, isActive',
      expenses: 'id, tripId, ownerId, date, category, syncStatus',
      expense_participants: 'id, tripId, expenseId, memberId, isSelected',
      settlements: 'id, tripId, ownerId, fromMemberId, toMemberId, paidAt',
      audit_logs: 'id, tripId, ownerId, timestamp, actionType, targetId',
      sessions: 'userId, loginId',
      local_accounts: 'userId, &loginId',
      local_rate_limits: 'bucketKey',
      sync_queue: '++id, ownerId, tripId, entityType, entityId, createdAt',
    });
    this.version(3).stores({
      trips: 'id, ownerId, viewerCode, updatedAt, syncStatus',
      members: 'id, tripId, ownerId, isActive',
      expenses: 'id, tripId, ownerId, date, category, syncStatus',
      expense_participants: 'id, tripId, expenseId, memberId, isSelected',
      settlements: 'id, tripId, ownerId, fromMemberId, toMemberId, paidAt',
      audit_logs: 'id, tripId, ownerId, timestamp, actionType, targetId',
      sessions: 'userId, email',
      local_accounts: 'userId, &email',
      local_rate_limits: 'bucketKey',
      sync_queue: '++id, ownerId, tripId, entityType, entityId, createdAt',
    });
  }
}

export const db = new TripSplitDatabase();

const AVATAR_TONES: MemberRecord['avatarTone'][] = [
  'dark',
  'neutral',
  'rose',
  'mint',
  'indigo',
  'amber',
];

function queueMutation(
  ownerId: string,
  tripId: string,
  entityType: SyncQueueItem['entityType'],
  entityId: string,
  operation: SyncQueueItem['operation'],
  payload: Record<string, unknown>
): SyncQueueItem {
  return {
    ownerId,
    tripId,
    entityType,
    entityId,
    operation,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
}

export async function getAllViewerCodesLocal(): Promise<Set<string>> {
  const trips = await db.trips.toArray();
  const codes = new Set<string>();
  for (const t of trips) {
    if (t.viewerCode) codes.add(normalizeViewerCode(t.viewerCode));
  }
  return codes;
}

export async function listTripsForOwner(ownerId: string): Promise<TripRecord[]> {
  const list = await db.trips.where('ownerId').equals(ownerId).toArray();
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getTripSnapshotById(tripId: string): Promise<TripSnapshotPayload | null> {
  const trip = await db.trips.get(tripId);
  if (!trip) return null;

  const [members, expenses, participants, settlements, auditLogs] = await Promise.all([
    db.members.where('tripId').equals(tripId).toArray(),
    db.expenses.where('tripId').equals(tripId).toArray(),
    db.expense_participants.where('tripId').equals(tripId).toArray(),
    db.settlements.where('tripId').equals(tripId).toArray(),
    db.audit_logs.where('tripId').equals(tripId).toArray(),
  ]);

  members.sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.name.localeCompare(b.name));
  expenses.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  settlements.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  auditLogs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return { trip, members, expenses, participants, settlements, auditLogs };
}

export async function getTripSnapshotByViewerCodeLocal(
  rawCode: string
): Promise<TripSnapshotPayload | null> {
  const normalized = normalizeViewerCode(rawCode);
  if (!normalized) return null;

  // Match strictly by Share Code (case-insensitive)
  const allTrips = await db.trips.toArray();
  const match = allTrips.find(
    (t) => t.viewerCode && normalizeViewerCode(t.viewerCode) === normalized
  );
  if (!match) return null;
  return getTripSnapshotById(match.id);
}

export async function createTripInDb(params: {
  session: AuthSession;
  name: string;
  currency: CurrencyCode;
  memberNames: string[];
  startDate?: string;
  icon?: TripRecord['icon'];
}): Promise<TripRecord> {
  const { session, name, currency, memberNames, startDate, icon = 'landscape' } = params;
  const now = new Date().toISOString();
  const cleanName = name.trim() || 'Untitled Trip';
  const tripId = generateLocalId(9);

  // Viewer Codes are ONLY assigned by Cloudflare D1 when online & connected
  // so every generated code actually works for Read-Only Web View.
  const localViewerCode: string | null = null;

  const trip: TripRecord = {
    id: tripId,
    ownerId: session.userId,
    name: cleanName,
    currency,
    viewerCode: localViewerCode,
    viewerCodeVerifiedRemote: false,
    startDate: startDate || now.slice(0, 10),
    icon,
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending',
    version: 1,
  };

  const uniqueNames: string[] = [];
  const seenLower = new Set<string>();
  for (const raw of memberNames) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seenLower.has(key)) {
      seenLower.add(key);
      uniqueNames.push(trimmed);
    }
  }
  if (uniqueNames.length === 0) {
    uniqueNames.push(session.name.split(' ')[0] || 'Admin');
  }

  const members: MemberRecord[] = uniqueNames.map((memberName, idx) => ({
    id: generateLocalId(9),
    tripId,
    ownerId: session.userId,
    name: memberName,
    avatarTone: AVATAR_TONES[idx % AVATAR_TONES.length],
    isActive: true,
    joinedAt: now,
    updatedAt: now,
    syncStatus: 'pending',
  }));

  const logs: AuditLogRecord[] = [
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session,
      actionType: 'trip_created',
      targetType: 'trip',
      targetId: tripId,
      summary: `${session.name} created ${cleanName} (${uniqueNames.length} members)`,
      previousValue: null,
      newValue: { name: cleanName, currency, memberCount: uniqueNames.length, viewerCode: localViewerCode },
      timestamp: now,
    }),
  ];

  if (localViewerCode) {
    logs.push(
      createAuditLogEntry({
        tripId,
        ownerId: session.userId,
        session,
        actionType: 'viewer_code_assigned',
        targetType: 'trip',
        targetId: tripId,
        summary: `Assigned Viewer Code ${localViewerCode} (pending D1 remote verification)`,
        previousValue: { viewerCode: null },
        newValue: { viewerCode: localViewerCode, verifiedRemote: false },
        timestamp: now,
      })
    );
  }

  await db.transaction(
    'rw',
    [db.trips, db.members, db.audit_logs, db.sync_queue],
    async () => {
      await db.trips.put(trip);
      await db.members.bulkPut(members);
      await db.audit_logs.bulkPut(logs);
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'trip', tripId, 'upsert', { ...trip })
      );
      for (const m of members) {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'member', m.id, 'upsert', { ...m })
        );
      }
      for (const l of logs) {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'audit_log', l.id, 'upsert', { ...l })
        );
      }
    }
  );

  return trip;
}

export async function assignLocalViewerCodeIfMissing(
  session: AuthSession,
  tripId: string,
  forcedCode?: string,
  verifiedRemote = false
): Promise<TripRecord | null> {
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) return null;

  const existingCodes = await getAllViewerCodesLocal();
  const nextCode =
    forcedCode ||
    trip.viewerCode ||
    generateUniqueViewerCode(trip.name, (c) => existingCodes.has(c));

  const now = new Date().toISOString();
  const prevCode = trip.viewerCode;
  const updated: TripRecord = {
    ...trip,
    viewerCode: nextCode,
    viewerCodeVerifiedRemote: verifiedRemote,
    updatedAt: now,
    syncStatus: verifiedRemote ? 'synced' : 'pending',
    version: trip.version + 1,
  };

  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType: 'viewer_code_assigned',
    targetType: 'trip',
    targetId: tripId,
    summary: verifiedRemote
      ? `Verified unique Viewer Code ${nextCode} on D1`
      : `Assigned Viewer Code ${nextCode} locally`,
    previousValue: { viewerCode: prevCode, verifiedRemote: trip.viewerCodeVerifiedRemote },
    newValue: { viewerCode: nextCode, verifiedRemote },
    timestamp: now,
  });

  await db.transaction('rw', [db.trips, db.audit_logs, db.sync_queue], async () => {
    await db.trips.put(updated);
    await db.audit_logs.put(log);
    await db.sync_queue.add(
      queueMutation(session.userId, tripId, 'trip', tripId, 'upsert', { ...updated })
    );
    await db.sync_queue.add(
      queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
    );
  });

  return updated;
}

export async function addMemberMidTripInDb(params: {
  session: AuthSession;
  tripId: string;
  name: string;
}): Promise<MemberRecord> {
  const { session, tripId, name } = params;
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized or trip not found.');
  }
  const cleanName = name.trim();
  if (!cleanName) throw new Error('Member name is required.');

  const existing = await db.members.where('tripId').equals(tripId).toArray();
  if (existing.some((m) => m.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`${cleanName} is already in this trip.`);
  }

  const now = new Date().toISOString();
  const member: MemberRecord = {
    id: generateLocalId(9),
    tripId,
    ownerId: session.userId,
    name: cleanName,
    avatarTone: AVATAR_TONES[existing.length % AVATAR_TONES.length],
    isActive: true,
    joinedAt: now,
    updatedAt: now,
    syncStatus: 'pending',
  };

  // Historical expense_participants rows are intentionally untouched so mid-trip
  // member additions never retroactively alter past splits.
  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType: 'member_added',
    targetType: 'member',
    targetId: member.id,
    summary: `${session.name} added ${cleanName} to ${trip.name}`,
    previousValue: { memberCount: existing.length },
    newValue: { memberId: member.id, name: cleanName, memberCount: existing.length + 1 },
    timestamp: now,
  });

  await db.transaction('rw', [db.members, db.trips, db.audit_logs, db.sync_queue], async () => {
    await db.members.put(member);
    await db.trips.update(tripId, { updatedAt: now, syncStatus: 'pending', version: trip.version + 1 });
    await db.audit_logs.put(log);
    await db.sync_queue.add(
      queueMutation(session.userId, tripId, 'member', member.id, 'upsert', { ...member })
    );
    await db.sync_queue.add(
      queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
    );
  });

  return member;
}

export async function removeMemberFromTripInDb(params: {
  session: AuthSession;
  tripId: string;
  memberId: string;
}): Promise<void> {
  const { session, tripId, memberId } = params;
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized or trip not found.');
  }

  const members = await db.members.where('tripId').equals(tripId).toArray();
  const target = members.find((m) => m.id === memberId);
  if (!target) {
    throw new Error('Member not found.');
  }
  if (members.length <= 1) {
    throw new Error('A trip must have at least one member.');
  }

  const [expenses, participants, settlements] = await Promise.all([
    db.expenses.where('tripId').equals(tripId).toArray(),
    db.expense_participants.where('tripId').equals(tripId).toArray(),
    db.settlements.where('tripId').equals(tripId).toArray(),
  ]);

  const paidExpense = expenses.some((e) =>
    e.payers.some((p) => p.memberId === memberId && p.amountMinor > 0)
  );
  const sharedExpense = participants.some(
    (p) => p.memberId === memberId && p.isSelected && p.shareAmountMinor > 0
  );
  const inSettlement = settlements.some(
    (s) => s.fromMemberId === memberId || s.toMemberId === memberId
  );

  if (paidExpense || sharedExpense || inSettlement) {
    throw new Error(
      `Cannot remove ${target.name} while they are part of bills or payments. Edit or remove those first.`
    );
  }

  const zeroShareParticipantIds = participants
    .filter((p) => p.memberId === memberId)
    .map((p) => p.id);

  const now = new Date().toISOString();
  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType: 'member_removed',
    targetType: 'member',
    targetId: memberId,
    summary: `${session.name} removed ${target.name} from ${trip.name}`,
    previousValue: { memberId, name: target.name, memberCount: members.length },
    newValue: { memberCount: members.length - 1 },
    timestamp: now,
  });

  await db.transaction(
    'rw',
    [db.members, db.expense_participants, db.trips, db.audit_logs, db.sync_queue],
    async () => {
      await db.members.delete(memberId);
      if (zeroShareParticipantIds.length > 0) {
        await db.expense_participants.bulkDelete(zeroShareParticipantIds);
      }
      await db.trips.update(tripId, {
        updatedAt: now,
        syncStatus: 'pending',
        version: trip.version + 1,
      });
      await db.audit_logs.put(log);
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'member', memberId, 'delete', { id: memberId })
      );
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
      );
    }
  );
}

export async function saveExpenseInDb(params: {
  session: AuthSession;
  tripId: string;
  expenseId?: string;
  title: string;
  totalAmountMinor: number;
  date: string;
  category: ExpenseCategory;
  splitMode: SplitMode;
  payers: ExpensePayerEntry[];
  selectedMemberIds: string[];
  exactByMemberMinor?: Record<string, number>;
  percentByMember?: Record<string, number>;
  items?: ExpenseItemLine[];
  notes?: string;
}): Promise<ExpenseRecord> {
  const {
    session,
    tripId,
    expenseId,
    title,
    totalAmountMinor,
    date,
    category,
    splitMode,
    payers,
    selectedMemberIds,
    exactByMemberMinor,
    percentByMember,
    items,
    notes,
  } = params;

  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized: only the trip admin can add or edit expenses.');
  }

  const members = await db.members.where('tripId').equals(tripId).toArray();
  const allMemberIds = members.map((m) => m.id);
  const now = new Date().toISOString();
  const isEdit = Boolean(expenseId);
  const targetId = expenseId ?? generateLocalId(9);

  const prevExpense = isEdit ? await db.expenses.get(targetId) : undefined;
  const prevParticipants = isEdit
    ? await db.expense_participants.where('expenseId').equals(targetId).toArray()
    : [];

  const { participants, result } = buildParticipantRecords({
    tripId,
    expenseId: targetId,
    splitMode,
    totalAmountMinor,
    allMemberIds,
    selectedMemberIds,
    exactByMemberMinor,
    percentByMember,
    items,
    nowIso: now,
  });

  if (!result.isValid) {
    throw new Error(result.validationError || 'Split amounts do not match expense total.');
  }

  const expense: ExpenseRecord = {
    id: targetId,
    tripId,
    ownerId: session.userId,
    title: title.trim(),
    totalAmountMinor,
    date,
    category,
    splitMode,
    payers: payers.filter((p) => p.amountMinor > 0),
    items: splitMode === 'item_wise' ? items : undefined,
    notes: notes?.trim() || undefined,
    createdBy: prevExpense?.createdBy ?? session.userId,
    createdAt: prevExpense?.createdAt ?? now,
    updatedAt: now,
    syncStatus: 'pending',
    version: (prevExpense?.version ?? 0) + 1,
  };

  const prevShareSummary: Record<string, number> = {};
  for (const p of prevParticipants) {
    prevShareSummary[p.memberId] = p.shareAmountMinor;
  }
  const nextShareSummary: Record<string, number> = {};
  for (const p of participants) {
    nextShareSummary[p.memberId] = p.shareAmountMinor;
  }

  const sharesChanged =
    isEdit && JSON.stringify(prevShareSummary) !== JSON.stringify(nextShareSummary);

  const logs: AuditLogRecord[] = [
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session,
      actionType: isEdit ? 'expense_updated' : 'expense_created',
      targetType: 'expense',
      targetId,
      summary: isEdit
        ? `${session.name} edited ${expense.title} (${formatMoney(totalAmountMinor, trip.currency)})`
        : `${session.name} added ${expense.title} (${formatMoney(totalAmountMinor, trip.currency)})`,
      previousValue: prevExpense
        ? {
            title: prevExpense.title,
            totalAmountMinor: prevExpense.totalAmountMinor,
            category: prevExpense.category,
            splitMode: prevExpense.splitMode,
            payers: prevExpense.payers,
          }
        : null,
      newValue: {
        title: expense.title,
        totalAmountMinor: expense.totalAmountMinor,
        category: expense.category,
        splitMode: expense.splitMode,
        selectedCount: result.selectedMemberIds.length,
        payers: expense.payers,
      },
      timestamp: now,
    }),
  ];

  if (sharesChanged) {
    logs.push(
      createAuditLogEntry({
        tripId,
        ownerId: session.userId,
        session,
        actionType: 'participants_modified',
        targetType: 'participant',
        targetId,
        summary: `${session.name} modified participant shares for ${expense.title}`,
        previousValue: prevShareSummary,
        newValue: nextShareSummary,
        timestamp: now,
      })
    );
  }

  await db.transaction(
    'rw',
    [db.expenses, db.expense_participants, db.trips, db.audit_logs, db.sync_queue],
    async () => {
      await db.expenses.put(expense);
      if (isEdit) {
        await db.expense_participants.where('expenseId').equals(targetId).delete();
      }
      await db.expense_participants.bulkPut(participants);
      await db.trips.update(tripId, { updatedAt: now, syncStatus: 'pending', version: trip.version + 1 });
      await db.audit_logs.bulkPut(logs);

      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'expense', targetId, 'upsert', { ...expense })
      );
      for (const p of participants) {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'expense_participant', p.id, 'upsert', { ...p })
        );
      }
      for (const l of logs) {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'audit_log', l.id, 'upsert', { ...l })
        );
      }
    }
  );

  return expense;
}

export async function deleteExpenseInDb(params: {
  session: AuthSession;
  tripId: string;
  expenseId: string;
}): Promise<void> {
  const { session, tripId, expenseId } = params;
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized or trip not found.');
  }
  const existing = await db.expenses.get(expenseId);
  if (!existing) return;

  const now = new Date().toISOString();
  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType: 'expense_deleted',
    targetType: 'expense',
    targetId: expenseId,
    summary: `${session.name} deleted ${existing.title} (${formatMoney(existing.totalAmountMinor, trip.currency)})`,
    previousValue: {
      title: existing.title,
      totalAmountMinor: existing.totalAmountMinor,
      date: existing.date,
      category: existing.category,
    },
    newValue: null,
    timestamp: now,
  });

  await db.transaction(
    'rw',
    [db.expenses, db.expense_participants, db.trips, db.audit_logs, db.sync_queue],
    async () => {
      await db.expenses.delete(expenseId);
      await db.expense_participants.where('expenseId').equals(expenseId).delete();
      await db.trips.update(tripId, { updatedAt: now, syncStatus: 'pending', version: trip.version + 1 });
      await db.audit_logs.put(log);
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'expense', expenseId, 'delete', { id: expenseId })
      );
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
      );
    }
  );
}

export async function recordSettlementInDb(params: {
  session: AuthSession;
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  note?: string;
  actionType?: 'settlement_created' | 'member_marked_paid';
}): Promise<SettlementRecord> {
  const {
    session,
    tripId,
    fromMemberId,
    toMemberId,
    amountMinor,
    note = 'UPI',
    actionType = 'settlement_created',
  } = params;

  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized or trip not found.');
  }
  if (fromMemberId === toMemberId) {
    throw new Error('Sender and receiver must be different members.');
  }
  if (amountMinor <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const [fromMember, toMember] = await Promise.all([
    db.members.get(fromMemberId),
    db.members.get(toMemberId),
  ]);
  const fromName = fromMember?.name ?? 'Member';
  const toName = toMember?.name ?? 'Member';
  const now = new Date().toISOString();

  const settlement: SettlementRecord = {
    id: generateLocalId(9),
    tripId,
    ownerId: session.userId,
    fromMemberId,
    toMemberId,
    amountMinor: Math.round(amountMinor),
    note: note.trim() || 'Settlement',
    paidAt: now,
    createdBy: session.userId,
    syncStatus: 'pending',
  };

  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType,
    targetType: 'settlement',
    targetId: settlement.id,
    summary: `${fromName} paid ${toName} ${formatMoney(settlement.amountMinor, trip.currency)}`,
    previousValue: { status: 'unpaid', fromMember: fromName, toMember: toName },
    newValue: {
      status: 'paid',
      fromMemberId,
      toMemberId,
      amountMinor: settlement.amountMinor,
      note: settlement.note,
    },
    timestamp: now,
  });

  await db.transaction(
    'rw',
    [db.settlements, db.trips, db.audit_logs, db.sync_queue],
    async () => {
      await db.settlements.put(settlement);
      await db.trips.update(tripId, { updatedAt: now, syncStatus: 'pending', version: trip.version + 1 });
      await db.audit_logs.put(log);
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'settlement', settlement.id, 'upsert', { ...settlement })
      );
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
      );
    }
  );

  return settlement;
}

export async function removeSettlementInDb(params: {
  session: AuthSession;
  tripId: string;
  settlementId: string;
}): Promise<void> {
  const { session, tripId, settlementId } = params;
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) {
    throw new Error('Unauthorized or trip not found.');
  }
  const existing = await db.settlements.get(settlementId);
  if (!existing) return;

  const [fromMember, toMember] = await Promise.all([
    db.members.get(existing.fromMemberId),
    db.members.get(existing.toMemberId),
  ]);
  const now = new Date().toISOString();

  const log = createAuditLogEntry({
    tripId,
    ownerId: session.userId,
    session,
    actionType: 'settlement_removed',
    targetType: 'settlement',
    targetId: settlementId,
    summary: `Undid payment ${fromMember?.name ?? 'Member'} → ${toMember?.name ?? 'Member'} (${formatMoney(existing.amountMinor, trip.currency)})`,
    previousValue: {
      status: 'paid',
      amountMinor: existing.amountMinor,
      note: existing.note,
    },
    newValue: { status: 'unpaid' },
    timestamp: now,
  });

  await db.transaction(
    'rw',
    [db.settlements, db.trips, db.audit_logs, db.sync_queue],
    async () => {
      await db.settlements.delete(settlementId);
      await db.trips.update(tripId, { updatedAt: now, syncStatus: 'pending', version: trip.version + 1 });
      await db.audit_logs.put(log);
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'settlement', settlementId, 'delete', { id: settlementId })
      );
      await db.sync_queue.add(
        queueMutation(session.userId, tripId, 'audit_log', log.id, 'upsert', { ...log })
      );
    }
  );
}

export async function deleteTripInDb(session: AuthSession, tripId: string): Promise<void> {
  const trip = await db.trips.get(tripId);
  if (!trip || trip.ownerId !== session.userId) return;

  await db.transaction(
    'rw',
    [db.trips, db.members, db.expenses, db.expense_participants, db.settlements, db.audit_logs, db.sync_queue],
    async () => {
      await db.trips.delete(tripId);
      await db.members.where('tripId').equals(tripId).delete();
      await db.expenses.where('tripId').equals(tripId).delete();
      await db.expense_participants.where('tripId').equals(tripId).delete();
      await db.settlements.where('tripId').equals(tripId).delete();
      await db.audit_logs.where('tripId').equals(tripId).delete();
      await db.sync_queue.where('tripId').equals(tripId).delete();
      if (session.userId !== 'demo_guest') {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'trip', tripId, 'delete', { id: tripId })
        );
      }
    }
  );
}

/**
 * Atomically restores a trip snapshot in IndexedDB for Undo/Redo and queues
 * matching sync mutations so remote state stays consistent.
 */
export async function restoreTripSnapshotInDb(
  session: AuthSession,
  snapshot: TripSnapshotPayload
): Promise<void> {
  const tripId = snapshot.trip.id;
  const existingTrip = await db.trips.get(tripId);
  if (!existingTrip || existingTrip.ownerId !== session.userId) return;

  const now = new Date().toISOString();
  const shouldQueue = session.userId !== 'demo_guest';

  await db.transaction(
    'rw',
    [db.trips, db.members, db.expenses, db.expense_participants, db.settlements, db.audit_logs, db.sync_queue],
    async () => {
      const [curMembers, curExpenses, curParticipants, curSettlements] = await Promise.all([
        db.members.where('tripId').equals(tripId).toArray(),
        db.expenses.where('tripId').equals(tripId).toArray(),
        db.expense_participants.where('tripId').equals(tripId).toArray(),
        db.settlements.where('tripId').equals(tripId).toArray(),
      ]);

      const nextMemberIds = new Set(snapshot.members.map((m) => m.id));
      const nextExpenseIds = new Set(snapshot.expenses.map((e) => e.id));
      const nextParticipantIds = new Set(snapshot.participants.map((p) => p.id));
      const nextSettlementIds = new Set(snapshot.settlements.map((s) => s.id));

      const updatedTrip: TripRecord = {
        ...snapshot.trip,
        updatedAt: now,
        syncStatus: 'pending',
        version: existingTrip.version + 1,
      };

      await db.trips.put(updatedTrip);
      await db.members.where('tripId').equals(tripId).delete();
      await db.expenses.where('tripId').equals(tripId).delete();
      await db.expense_participants.where('tripId').equals(tripId).delete();
      await db.settlements.where('tripId').equals(tripId).delete();
      await db.audit_logs.where('tripId').equals(tripId).delete();

      if (snapshot.members.length > 0) await db.members.bulkPut(snapshot.members);
      if (snapshot.expenses.length > 0) await db.expenses.bulkPut(snapshot.expenses);
      if (snapshot.participants.length > 0) await db.expense_participants.bulkPut(snapshot.participants);
      if (snapshot.settlements.length > 0) await db.settlements.bulkPut(snapshot.settlements);
      if (snapshot.auditLogs.length > 0) await db.audit_logs.bulkPut(snapshot.auditLogs);

      if (shouldQueue) {
        await db.sync_queue.add(
          queueMutation(session.userId, tripId, 'trip', tripId, 'upsert', { ...updatedTrip })
        );
        for (const m of curMembers) {
          if (!nextMemberIds.has(m.id)) {
            await db.sync_queue.add(
              queueMutation(session.userId, tripId, 'member', m.id, 'delete', { id: m.id })
            );
          }
        }
        for (const m of snapshot.members) {
          await db.sync_queue.add(
            queueMutation(session.userId, tripId, 'member', m.id, 'upsert', { ...m })
          );
        }
        for (const e of curExpenses) {
          if (!nextExpenseIds.has(e.id)) {
            await db.sync_queue.add(
              queueMutation(session.userId, tripId, 'expense', e.id, 'delete', { id: e.id })
            );
          }
        }
        for (const e of snapshot.expenses) {
          await db.sync_queue.add(
            queueMutation(session.userId, tripId, 'expense', e.id, 'upsert', { ...e })
          );
        }
        for (const p of curParticipants) {
          if (!nextParticipantIds.has(p.id)) {
            await db.sync_queue.add(
              queueMutation(session.userId, tripId, 'expense_participant', p.id, 'delete', { id: p.id })
            );
          }
        }
        for (const p of snapshot.participants) {
          await db.sync_queue.add(
            queueMutation(session.userId, tripId, 'expense_participant', p.id, 'upsert', { ...p })
          );
        }
        for (const s of curSettlements) {
          if (!nextSettlementIds.has(s.id)) {
            await db.sync_queue.add(
              queueMutation(session.userId, tripId, 'settlement', s.id, 'delete', { id: s.id })
            );
          }
        }
        for (const s of snapshot.settlements) {
          await db.sync_queue.add(
            queueMutation(session.userId, tripId, 'settlement', s.id, 'upsert', { ...s })
          );
        }
      }
    }
  );
}

/**
 * Merges cloud trip snapshots pulled from D1 into IndexedDB without overwriting
 * any trip that currently has unsynced local edits queued in sync_queue.
 */
export async function mergeRemoteSnapshotsInDb(
  ownerId: string,
  snapshots: TripSnapshotPayload[]
): Promise<number> {
  if (snapshots.length === 0) return 0;

  const pendingItems = await db.sync_queue.where('ownerId').equals(ownerId).toArray();
  const dirtyTripIds = new Set(pendingItems.map((item) => item.tripId));
  let mergedCount = 0;

  await db.transaction(
    'rw',
    [db.trips, db.members, db.expenses, db.expense_participants, db.settlements, db.audit_logs],
    async () => {
      for (const snap of snapshots) {
        const tripId = snap.trip.id;
        if (dirtyTripIds.has(tripId)) continue;

        const existing = await db.trips.get(tripId);
        if (existing && existing.ownerId !== ownerId) continue;

        await db.trips.put({ ...snap.trip, ownerId, syncStatus: 'synced' });
        await db.members.where('tripId').equals(tripId).delete();
        await db.expenses.where('tripId').equals(tripId).delete();
        await db.expense_participants.where('tripId').equals(tripId).delete();
        await db.settlements.where('tripId').equals(tripId).delete();
        await db.audit_logs.where('tripId').equals(tripId).delete();

        if (snap.members.length > 0) {
          await db.members.bulkPut(snap.members.map((m) => ({ ...m, ownerId, syncStatus: 'synced' })));
        }
        if (snap.expenses.length > 0) {
          await db.expenses.bulkPut(snap.expenses.map((e) => ({ ...e, ownerId, syncStatus: 'synced' })));
        }
        if (snap.participants.length > 0) {
          await db.expense_participants.bulkPut(snap.participants.map((p) => ({ ...p, syncStatus: 'synced' })));
        }
        if (snap.settlements.length > 0) {
          await db.settlements.bulkPut(snap.settlements.map((s) => ({ ...s, ownerId, syncStatus: 'synced' })));
        }
        if (snap.auditLogs.length > 0) {
          await db.audit_logs.bulkPut(snap.auditLogs.map((l) => ({ ...l, ownerId, syncStatus: 'synced' })));
        }
        mergedCount++;
      }
    }
  );

  return mergedCount;
}

/**
 * Seeds the pre-filled Lonavala Weekend sample trip into IndexedDB ONLY when
 * the user explicitly clicks "Try Demo Trip". All subsequent edits, splits,
 * payments, and audit logs persist in Dexie.js.
 */
export async function seedLonavalaDemoTrip(session: AuthSession): Promise<TripRecord> {
  const existing = await db.trips
    .where('ownerId')
    .equals(session.userId)
    .filter((t) => t.viewerCode === 'LNV-2026')
    .first();
  if (existing) return existing;

  const tripId = generateLocalId(9);
  const members: MemberRecord[] = [
    { id: `${tripId}_m_suraj`, tripId, ownerId: session.userId, name: 'Suraj', avatarTone: 'dark', isActive: true, joinedAt: '2026-12-14T08:00:00.000Z', updatedAt: '2026-12-14T08:00:00.000Z', syncStatus: 'pending' },
    { id: `${tripId}_m_vedang`, tripId, ownerId: session.userId, name: 'Vedang', avatarTone: 'neutral', isActive: true, joinedAt: '2026-12-14T08:05:00.000Z', updatedAt: '2026-12-14T08:05:00.000Z', syncStatus: 'pending' },
    { id: `${tripId}_m_rahul`, tripId, ownerId: session.userId, name: 'Rahul', avatarTone: 'rose', isActive: true, joinedAt: '2026-12-14T08:10:00.000Z', updatedAt: '2026-12-14T08:10:00.000Z', syncStatus: 'pending' },
    { id: `${tripId}_m_priya`, tripId, ownerId: session.userId, name: 'Priya', avatarTone: 'mint', isActive: true, joinedAt: '2026-12-14T08:15:00.000Z', updatedAt: '2026-12-14T08:15:00.000Z', syncStatus: 'pending' },
  ];

  const [suraj, vedang, rahul, priya] = members;
  const allIds = members.map((m) => m.id);

  // Check if LNV-2026 is already taken by another local account
  const allCodes = await getAllViewerCodesLocal();
  const viewerCode = allCodes.has('LNV-2026')
    ? generateUniqueViewerCode('Lonavala', (c) => allCodes.has(c))
    : 'LNV-2026';

  const trip: TripRecord = {
    id: tripId,
    ownerId: session.userId,
    name: 'Lonavala Weekend',
    currency: 'INR',
    viewerCode,
    viewerCodeVerifiedRemote: false,
    startDate: '2026-12-14',
    icon: 'landscape',
    createdAt: '2026-12-14T08:00:00.000Z',
    updatedAt: '2026-12-15T21:15:00.000Z',
    syncStatus: 'pending',
    version: 1,
  };

  // Mathematically exact Lonavala numbers:
  // Total = ₹16,400 | Per Person = ₹4,100 | Completed Settlement = ₹600 (Rahul -> Vedang)
  // Remaining Net Balances: Suraj +₹2,100 | Vedang -₹2,100 | Rahul -₹850 | Priya +₹850
  const e1Id = generateLocalId(9);
  const e2Id = generateLocalId(9);
  const e3Id = generateLocalId(9);
  const e4Id = generateLocalId(9);

  const expenses: ExpenseRecord[] = [
    {
      id: e1Id,
      tripId,
      ownerId: session.userId,
      title: 'Highway Tolls & Fuel',
      totalAmountMinor: toMinorUnits(2000),
      date: '2026-12-14',
      category: 'Transport',
      splitMode: 'equal',
      payers: [
        { memberId: suraj.id, amountMinor: toMinorUnits(1200) },
        { memberId: vedang.id, amountMinor: toMinorUnits(800) },
      ],
      createdBy: session.userId,
      createdAt: '2026-12-14T14:10:00.000Z',
      updatedAt: '2026-12-14T14:10:00.000Z',
      syncStatus: 'pending',
      version: 1,
    },
    {
      id: e2Id,
      tripId,
      ownerId: session.userId,
      title: 'Villa Stay (2 Nights)',
      totalAmountMinor: toMinorUnits(8000),
      date: '2026-12-14',
      category: 'Stay',
      splitMode: 'equal',
      payers: [
        { memberId: suraj.id, amountMinor: toMinorUnits(5000) },
        { memberId: vedang.id, amountMinor: toMinorUnits(1800) },
        { memberId: rahul.id, amountMinor: toMinorUnits(1200) },
      ],
      createdBy: session.userId,
      createdAt: '2026-12-14T15:30:00.000Z',
      updatedAt: '2026-12-14T15:30:00.000Z',
      syncStatus: 'pending',
      version: 1,
    },
    {
      id: e3Id,
      tripId,
      ownerId: session.userId,
      title: 'Della Adventure Passes',
      totalAmountMinor: toMinorUnits(4000),
      date: '2026-12-15',
      category: 'Activities',
      splitMode: 'equal',
      payers: [{ memberId: priya.id, amountMinor: toMinorUnits(4000) }],
      createdBy: session.userId,
      createdAt: '2026-12-15T11:00:00.000Z',
      updatedAt: '2026-12-15T11:00:00.000Z',
      syncStatus: 'pending',
      version: 1,
    },
    {
      id: e4Id,
      tripId,
      ownerId: session.userId,
      title: 'Sunset Cafe Dinner',
      totalAmountMinor: toMinorUnits(2400),
      date: '2026-12-15',
      category: 'Food',
      splitMode: 'equal',
      payers: [
        { memberId: rahul.id, amountMinor: toMinorUnits(1450) },
        { memberId: priya.id, amountMinor: toMinorUnits(950) },
      ],
      createdBy: session.userId,
      createdAt: '2026-12-15T21:15:00.000Z',
      updatedAt: '2026-12-15T21:15:00.000Z',
      syncStatus: 'pending',
      version: 1,
    },
  ];

  const participants: ExpenseParticipantRecord[] = expenses.flatMap((exp) =>
    buildParticipantRecords({
      tripId,
      expenseId: exp.id,
      splitMode: 'equal',
      totalAmountMinor: exp.totalAmountMinor,
      allMemberIds: allIds,
      selectedMemberIds: allIds,
      nowIso: exp.createdAt,
    }).participants
  );

  const settlement: SettlementRecord = {
    id: generateLocalId(9),
    tripId,
    ownerId: session.userId,
    fromMemberId: rahul.id,
    toMemberId: vedang.id,
    amountMinor: toMinorUnits(600),
    note: 'UPI',
    paidAt: '2026-12-15T18:40:00.000Z',
    createdBy: session.userId,
    syncStatus: 'pending',
  };

  const logs: AuditLogRecord[] = [
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session: { userId: session.userId, name: 'Vedang' },
      actionType: 'member_added',
      targetType: 'member',
      targetId: vedang.id,
      summary: 'Vedang joined Lonavala Weekend',
      timestamp: '2026-12-14T09:05:00.000Z',
    }),
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session: { userId: session.userId, name: 'Suraj' },
      actionType: 'expense_updated',
      targetType: 'expense',
      targetId: e1Id,
      summary: 'Suraj edited Highway Tolls & Fuel split',
      previousValue: { selectedCount: 2 },
      newValue: { selectedCount: 4 },
      timestamp: '2026-12-14T14:10:00.000Z',
    }),
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session: { userId: session.userId, name: 'Rahul' },
      actionType: 'settlement_created',
      targetType: 'settlement',
      targetId: settlement.id,
      summary: 'Rahul paid Vedang ₹600',
      previousValue: { status: 'unpaid' },
      newValue: { status: 'paid', amountMinor: toMinorUnits(600), note: 'UPI' },
      timestamp: '2026-12-15T18:40:00.000Z',
    }),
    createAuditLogEntry({
      tripId,
      ownerId: session.userId,
      session: { userId: session.userId, name: 'Priya' },
      actionType: 'expense_created',
      targetType: 'expense',
      targetId: e4Id,
      summary: 'Priya added Sunset Cafe Dinner (₹2,400)',
      newValue: { title: 'Sunset Cafe Dinner', totalAmountMinor: toMinorUnits(2400) },
      timestamp: '2026-12-15T21:15:00.000Z',
    }),
  ];

  await db.transaction(
    'rw',
    [db.trips, db.members, db.expenses, db.expense_participants, db.settlements, db.audit_logs],
    async () => {
      await db.trips.put(trip);
      await db.members.bulkPut(members);
      await db.expenses.bulkPut(expenses);
      await db.expense_participants.bulkPut(participants);
      await db.settlements.put(settlement);
      await db.audit_logs.bulkPut(logs);
    }
  );

  return trip;
}
