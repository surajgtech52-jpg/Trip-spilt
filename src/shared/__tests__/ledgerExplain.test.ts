import { describe, expect, it } from 'vitest';
import {
  computePairwiseBreakdown,
  explainExpenses,
  explainSuggestedTransfers,
} from '../ledgerExplain';
import { computeTripSummary } from '../splitMath';
import type {
  ExpenseParticipantRecord,
  ExpenseRecord,
  MemberRecord,
  SettlementRecord,
  TripRecord,
} from '../types';

const trip: TripRecord = {
  id: 'trip1',
  ownerId: 'u1',
  name: 'Lonavala',
  currency: 'INR',
  viewerCode: 'LNV-1',
  viewerCodeVerifiedRemote: false,
  startDate: '2026-12-14',
  icon: 'landscape',
  createdAt: '2026-12-14T08:00:00Z',
  updatedAt: '2026-12-14T08:00:00Z',
  syncStatus: 'pending',
  version: 1,
};

const mkMember = (id: string, name: string): MemberRecord => ({
  id,
  tripId: trip.id,
  ownerId: 'u1',
  name,
  avatarTone: 'dark',
  isActive: true,
  joinedAt: '2026-12-14T08:00:00Z',
  updatedAt: '2026-12-14T08:00:00Z',
  syncStatus: 'pending',
});

const mkPart = (
  expenseId: string,
  memberId: string,
  shareAmountMinor: number,
  isSelected = true
): ExpenseParticipantRecord => ({
  id: `${expenseId}:${memberId}`,
  tripId: trip.id,
  expenseId,
  memberId,
  isSelected,
  shareAmountMinor,
  updatedAt: '2026-12-14T08:00:00Z',
  syncStatus: 'pending',
});

describe('ledgerExplain', () => {
  it('detects mutual bill offset accurately between two members', () => {
    const rahul = mkMember('m1', 'Rahul');
    const priya = mkMember('m2', 'Priya');

    // Rahul paid ₹3,000 Villa (split 2 ways: ₹1,500 each) -> Priya owes Rahul ₹1,500
    // Priya paid ₹1,000 Dinner (split 2 ways: ₹500 each) -> Rahul owes Priya ₹500 (offset!)
    const expenses: ExpenseRecord[] = [
      {
        id: 'e1',
        tripId: trip.id,
        ownerId: 'u1',
        title: 'Villa',
        totalAmountMinor: 300000,
        date: '2026-12-14',
        category: 'Stay',
        splitMode: 'equal',
        payers: [{ memberId: 'm1', amountMinor: 300000 }],
        createdBy: 'u1',
        createdAt: '2026-12-14T10:00:00Z',
        updatedAt: '2026-12-14T10:00:00Z',
        syncStatus: 'pending',
        version: 1,
      },
      {
        id: 'e2',
        tripId: trip.id,
        ownerId: 'u1',
        title: 'Dinner',
        totalAmountMinor: 100000,
        date: '2026-12-14',
        category: 'Food',
        splitMode: 'equal',
        payers: [{ memberId: 'm2', amountMinor: 100000 }],
        createdBy: 'u1',
        createdAt: '2026-12-14T20:00:00Z',
        updatedAt: '2026-12-14T20:00:00Z',
        syncStatus: 'pending',
        version: 1,
      },
    ];

    const participants = [
      mkPart('e1', 'm1', 150000),
      mkPart('e1', 'm2', 150000),
      mkPart('e2', 'm1', 50000),
      mkPart('e2', 'm2', 50000),
    ];

    const settlements: SettlementRecord[] = [];
    const pair = computePairwiseBreakdown({
      memberA: priya,
      memberB: rahul,
      expenses,
      participants,
      settlements,
    });

    expect(pair.grossAOwesBMinor).toBe(150000);
    expect(pair.grossBOwesAMinor).toBe(50000);
    expect(pair.offsetAmountMinor).toBe(50000);
    expect(pair.netAOwesBMinor).toBe(100000);

    const summary = computeTripSummary({
      trip,
      members: [rahul, priya],
      expenses,
      participants,
      settlements,
    });

    const explained = explainSuggestedTransfers({
      summary,
      members: [rahul, priya],
      expenses,
      participants,
      settlements,
    });
    expect(explained).toHaveLength(1);
    expect(explained[0].transfer.amountMinor).toBe(100000);
    expect(explained[0].isSimplified).toBe(false);

    const expInfo = explainExpenses({
      expenses,
      participants,
      members: [rahul, priya],
      settlements,
    });
    const villaPriya = expInfo.get('e1')?.memberEffects.find((e) => e.memberId === 'm2');
    expect(villaPriya?.netMinor).toBe(-150000);
    expect(villaPriya?.offsetNote).toContain('Priya paid other bills for Rahul');
  });

  it('flags 3-way group simplification when simplified transfer differs from direct net', () => {
    const a = mkMember('a', 'Aman');
    const b = mkMember('b', 'Priya');
    const c = mkMember('c', 'Rahul');

    // A paid nothing, B paid ₹1000 for A & B (A owes B 500), C paid ₹1000 for B & C (B owes C 500)
    // Minimum transfer simplifies A -> C ₹500 directly!
    const expenses: ExpenseRecord[] = [
      {
        id: 'e1',
        tripId: trip.id,
        ownerId: 'u1',
        title: 'Cab',
        totalAmountMinor: 100000,
        date: '2026-12-14',
        category: 'Transport',
        splitMode: 'equal',
        payers: [{ memberId: 'b', amountMinor: 100000 }],
        createdBy: 'u1',
        createdAt: '2026-12-14T10:00:00Z',
        updatedAt: '2026-12-14T10:00:00Z',
        syncStatus: 'pending',
        version: 1,
      },
      {
        id: 'e2',
        tripId: trip.id,
        ownerId: 'u1',
        title: 'Lunch',
        totalAmountMinor: 100000,
        date: '2026-12-14',
        category: 'Food',
        splitMode: 'equal',
        payers: [{ memberId: 'c', amountMinor: 100000 }],
        createdBy: 'u1',
        createdAt: '2026-12-14T12:00:00Z',
        updatedAt: '2026-12-14T12:00:00Z',
        syncStatus: 'pending',
        version: 1,
      },
    ];
    const participants = [
      mkPart('e1', 'a', 50000),
      mkPart('e1', 'b', 50000),
      mkPart('e2', 'b', 50000),
      mkPart('e2', 'c', 50000),
    ];

    const summary = computeTripSummary({
      trip,
      members: [a, b, c],
      expenses,
      participants,
      settlements: [],
    });
    const explained = explainSuggestedTransfers({
      summary,
      members: [a, b, c],
      expenses,
      participants,
      settlements: [],
    });

    expect(explained).toHaveLength(1);
    expect(explained[0].transfer.fromMemberId).toBe('a');
    expect(explained[0].transfer.toMemberId).toBe('c');
    expect(explained[0].transfer.amountMinor).toBe(50000);
    expect(explained[0].direct.netAOwesBMinor).toBe(0);
    expect(explained[0].isSimplified).toBe(true);
    expect(explained[0].groupAdjustmentMinor).toBe(50000);
  });
});
