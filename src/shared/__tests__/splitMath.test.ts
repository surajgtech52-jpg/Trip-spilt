import { describe, expect, it } from 'vitest';
import { createAuditLogEntry } from '../audit';
import { generateLocalId, generateUniqueViewerCode } from '../ids';
import {
  buildParticipantRecords,
  computeMinimumTransfers,
  computeTripSummary,
  splitEqualMinor,
  splitExactMinor,
  splitPercentMinor,
  toMinorUnits,
} from '../splitMath';
import type { ExpenseRecord, MemberRecord, SettlementRecord, TripRecord } from '../types';

function makeMembers(names: string[]): MemberRecord[] {
  return names.map((name, i) => ({
    id: `m${i + 1}`,
    tripId: 't1',
    ownerId: 'u1',
    name,
    avatarTone: 'dark',
    isActive: true,
    joinedAt: '2026-12-14T08:00:00.000Z',
    updatedAt: '2026-12-14T08:00:00.000Z',
    syncStatus: 'synced',
  }));
}

describe('Selective Split Math', () => {
  it('assigns ₹0 to unselected members and splits evenly among selected subset', () => {
    const allIds = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'];
    const selected = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']; // 6 out of 10
    const total = toMinorUnits(1200);

    const res = splitEqualMinor(total, allIds, selected);
    expect(res.isValid).toBe(true);
    for (const id of selected) {
      expect(res.sharesByMemberId[id]).toBe(toMinorUnits(200));
    }
    for (const id of ['m7', 'm8', 'm9', 'm10']) {
      expect(res.sharesByMemberId[id]).toBe(0);
    }
    const sum = Object.values(res.sharesByMemberId).reduce((a, b) => a + b, 0);
    expect(sum).toBe(total);
  });

  it('distributes rounding remainders deterministically so totals strictly match', () => {
    const allIds = ['m1', 'm2', 'm3'];
    const total = toMinorUnits(100); // 10000 paise / 3 = 3333 rem 1
    const first = splitEqualMinor(total, allIds, allIds);
    const second = splitEqualMinor(total, allIds, ['m3', 'm1', 'm2']); // different input order

    expect(first.sharesByMemberId).toEqual(second.sharesByMemberId);
    expect(first.sharesByMemberId.m1).toBe(3334);
    expect(first.sharesByMemberId.m2).toBe(3333);
    expect(first.sharesByMemberId.m3).toBe(3333);
    expect(first.remainderDistributedMinor).toBe(1);
    const sum = Object.values(first.sharesByMemberId).reduce((a, b) => a + b, 0);
    expect(sum).toBe(total);
  });

  it('validates exact splits and zeroes unselected members', () => {
    const allIds = ['m1', 'm2', 'm3'];
    const invalid = splitExactMinor(toMinorUnits(500), allIds, ['m1', 'm2'], {
      m1: toMinorUnits(200),
      m2: toMinorUnits(200),
    });
    expect(invalid.isValid).toBe(false);

    const valid = splitExactMinor(toMinorUnits(500), allIds, ['m1', 'm2'], {
      m1: toMinorUnits(350),
      m2: toMinorUnits(150),
      m3: toMinorUnits(999), // unselected -> must be 0
    });
    expect(valid.isValid).toBe(true);
    expect(valid.sharesByMemberId.m3).toBe(0);
  });

  it('handles percentage splits summing strictly to total with largest-remainder rounding', () => {
    const allIds = ['m1', 'm2', 'm3'];
    const res = splitPercentMinor(toMinorUnits(1000), allIds, allIds, {
      m1: 33.34,
      m2: 33.33,
      m3: 33.33,
    });
    expect(res.isValid).toBe(true);
    const sum = Object.values(res.sharesByMemberId).reduce((a, b) => a + b, 0);
    expect(sum).toBe(toMinorUnits(1000));
  });
});

describe('Mid-Trip Dynamic Member Additions & Settlements', () => {
  it('never corrupts historical splits when a new member joins mid-trip', () => {
    const trip: TripRecord = {
      id: 't1',
      ownerId: 'u1',
      name: 'Lonavala',
      currency: 'INR',
      viewerCode: 'LNV-2026',
      viewerCodeVerifiedRemote: false,
      startDate: '2026-12-14',
      icon: 'landscape',
      createdAt: '2026-12-14T08:00:00.000Z',
      updatedAt: '2026-12-14T08:00:00.000Z',
      syncStatus: 'synced',
      version: 1,
    };

    const initialMembers = makeMembers(['Suraj', 'Vedang']);
    const exp1: ExpenseRecord = {
      id: 'e1',
      tripId: 't1',
      ownerId: 'u1',
      title: 'Cab',
      totalAmountMinor: toMinorUnits(1000),
      date: '2026-12-14',
      category: 'Transport',
      splitMode: 'equal',
      payers: [{ memberId: 'm1', amountMinor: toMinorUnits(1000) }],
      createdBy: 'u1',
      createdAt: '2026-12-14T10:00:00.000Z',
      updatedAt: '2026-12-14T10:00:00.000Z',
      syncStatus: 'synced',
      version: 1,
    };
    const { participants } = buildParticipantRecords({
      tripId: 't1',
      expenseId: 'e1',
      splitMode: 'equal',
      totalAmountMinor: exp1.totalAmountMinor,
      allMemberIds: ['m1', 'm2'],
      selectedMemberIds: ['m1', 'm2'],
    });

    // Add Rahul mid-trip
    const withRahul: MemberRecord[] = [
      ...initialMembers,
      {
        id: 'm3',
        tripId: 't1',
        ownerId: 'u1',
        name: 'Rahul',
        avatarTone: 'rose',
        isActive: true,
        joinedAt: '2026-12-15T09:00:00.000Z',
        updatedAt: '2026-12-15T09:00:00.000Z',
        syncStatus: 'pending',
      },
    ];

    const summary = computeTripSummary({
      trip,
      members: withRahul,
      expenses: [exp1],
      participants,
      settlements: [],
    });

    const suraj = summary.memberSummaries.find((m) => m.member.id === 'm1')!;
    const vedang = summary.memberSummaries.find((m) => m.member.id === 'm2')!;
    const rahul = summary.memberSummaries.find((m) => m.member.id === 'm3')!;

    expect(suraj.billShareMinor).toBe(toMinorUnits(500));
    expect(vedang.billShareMinor).toBe(toMinorUnits(500));
    expect(rahul.billShareMinor).toBe(0);
    expect(rahul.netBalanceMinor).toBe(0);
    expect(rahul.status).toBe('settled');
  });

  it('minimizes settlement transfers and brings balances to zero after payment', () => {
    const transfers = computeMinimumTransfers([
      { memberId: 'm1', memberName: 'Suraj', netBalanceMinor: toMinorUnits(2100) },
      { memberId: 'm2', memberName: 'Vedang', netBalanceMinor: toMinorUnits(-2100) },
      { memberId: 'm3', memberName: 'Rahul', netBalanceMinor: toMinorUnits(-850) },
      { memberId: 'm4', memberName: 'Priya', netBalanceMinor: toMinorUnits(850) },
    ]);

    expect(transfers).toHaveLength(2);
    expect(transfers[0]).toMatchObject({
      fromMemberName: 'Vedang',
      toMemberName: 'Suraj',
      amountMinor: toMinorUnits(2100),
    });
    expect(transfers[1]).toMatchObject({
      fromMemberName: 'Rahul',
      toMemberName: 'Priya',
      amountMinor: toMinorUnits(850),
    });

    const trip: TripRecord = {
      id: 't2',
      ownerId: 'u1',
      name: 'Goa',
      currency: 'INR',
      viewerCode: 'GOA-1234',
      viewerCodeVerifiedRemote: false,
      startDate: '2026-12-14',
      icon: 'beach',
      createdAt: '2026-12-14T08:00:00.000Z',
      updatedAt: '2026-12-14T08:00:00.000Z',
      syncStatus: 'synced',
      version: 1,
    };
    const members = makeMembers(['Suraj', 'Vedang']);
    const exp: ExpenseRecord = {
      id: 'e1',
      tripId: 't2',
      ownerId: 'u1',
      title: 'Hotel',
      totalAmountMinor: toMinorUnits(2000),
      date: '2026-12-14',
      category: 'Stay',
      splitMode: 'equal',
      payers: [{ memberId: 'm1', amountMinor: toMinorUnits(2000) }],
      createdBy: 'u1',
      createdAt: '2026-12-14T10:00:00.000Z',
      updatedAt: '2026-12-14T10:00:00.000Z',
      syncStatus: 'synced',
      version: 1,
    };
    const { participants } = buildParticipantRecords({
      tripId: 't2',
      expenseId: 'e1',
      splitMode: 'equal',
      totalAmountMinor: exp.totalAmountMinor,
      allMemberIds: ['m1', 'm2'],
      selectedMemberIds: ['m1', 'm2'],
    });
    const settlement: SettlementRecord = {
      id: 's1',
      tripId: 't2',
      ownerId: 'u1',
      fromMemberId: 'm2',
      toMemberId: 'm1',
      amountMinor: toMinorUnits(1000),
      note: 'UPI',
      paidAt: '2026-12-15T10:00:00.000Z',
      createdBy: 'u1',
      syncStatus: 'synced',
    };

    const summary = computeTripSummary({
      trip,
      members,
      expenses: [exp],
      participants,
      settlements: [settlement],
    });
    expect(summary.totalPendingMinor).toBe(0);
    expect(summary.suggestedTransfers).toHaveLength(0);
  });
});

describe('IDs & Immutable Audit Logs', () => {
  it('generates compact Base-62 IDs under 10 characters and collision-safe Viewer Codes', () => {
    const id = generateLocalId();
    expect(id.length).toBeLessThan(10);
    expect(/^[0-9A-Za-z]+$/.test(id)).toBe(true);

    const existing = new Set(['GOA-ABCD']);
    const code = generateUniqueViewerCode('Goa Beach', (c) => existing.has(c));
    expect(code.length).toBeLessThan(10);
    expect(code.startsWith('GOA-')).toBe(true);
    expect(existing.has(code)).toBe(false);
  });

  it('produces frozen immutable audit log payloads with previous and new values', () => {
    const entry = createAuditLogEntry({
      tripId: 't1',
      ownerId: 'u1',
      session: { userId: 'u1', name: 'Suraj' },
      actionType: 'member_marked_paid',
      targetType: 'settlement',
      targetId: 's1',
      summary: 'Vedang paid Suraj ₹1,000',
      previousValue: { status: 'unpaid', remaining: 100000 },
      newValue: { status: 'paid', remaining: 0 },
    });

    expect(Object.isFrozen(entry)).toBe(true);
    expect(entry.actionType).toBe('member_marked_paid');
    expect(entry.previousValue).toEqual({ status: 'unpaid', remaining: 100000 });
    expect(entry.newValue).toEqual({ status: 'paid', remaining: 0 });
  });
});
