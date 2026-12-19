import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ActivityLogView } from './components/ActivityLogView';
import { DashboardView } from './components/DashboardView';
import { ExpenseFormView } from './components/ExpenseFormView';
import { LandingView } from './components/LandingView';
import { MemberBreakdownView } from './components/MemberBreakdownView';
import { SettleUpView } from './components/SettleUpView';
import { TripShell } from './components/TripShell';
import { ToastBanner, TripSplitLogo } from './components/uiPrimitives';
import {
  addMemberMidTripInDb,
  createTripInDb,
  db,
  deleteExpenseInDb,
  deleteTripInDb,
  getTripSnapshotById,
  recordSettlementInDb,
  removeMemberFromTripInDb,
  removeSettlementInDb,
  restoreTripSnapshotInDb,
  saveExpenseInDb,
  seedLonavalaDemoTrip,
} from './db/tripsplitDb';
import {
  registerAdminAccount,
  restoreOfflineSession,
  signInWithEmailPassword,
  signOutAdmin,
} from './services/authService';
import {
  buildWhatsAppSummaryText,
  exportTripSummaryPdf,
} from './services/pdfGenerator';
import { AuthModal } from './components/AuthModal';
import {
  ensureViewerCodeOnline,
  fetchReadOnlyTripByViewerCode,
  getPendingSyncCount,
  hasActiveCloudToken,
  isD1SyncConfigured,
  pullTripsFromD1,
  syncPendingMutations,
} from './services/syncEngine';
import { computeTripSummary } from './shared/splitMath';
import type {
  AppMode,
  AuthSession,
  CurrencyCode,
  ExpenseCategory,
  ExpenseItemLine,
  MemberBalanceSummary,
  RouteView,
  SplitMode,
  SuggestedTransfer,
  TripComputedSummary,
  TripSnapshotPayload,
} from './shared/types';

const DEMO_GUEST_SESSION: AuthSession = {
  userId: 'demo_guest',
  email: 'demo@local',
  name: 'Demo',
  provider: 'local',
  signedInAt: '2026-12-14T08:00:00.000Z',
  lastVerifiedAt: '2026-12-14T08:00:00.000Z',
  isOfflineSession: true,
};

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isDemoGuest, setIsDemoGuest] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Scopes local demo interactions without creating a persisted login or syncing to D1
  const activeSession = session ?? (isDemoGuest ? DEMO_GUEST_SESSION : null);

  // Navigation & mode state
  const [mode, setMode] = useState<AppMode>('admin');
  const [route, setRoute] = useState<RouteView>('landing');
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [focusedMemberId, setFocusedMemberId] = useState<string | null>(null);
  const [settleFromMemberId, setSettleFromMemberId] = useState<string | null>(null);

  // Read-only viewer snapshot (for remote Cloudflare D1 or local code lookup)
  const [viewerSnapshot, setViewerSnapshot] = useState<TripSnapshotPayload | null>(null);
  const [viewerSource, setViewerSource] = useState<'remote_d1' | 'local_db' | null>(null);
  const [isRefreshingViewer, setIsRefreshingViewer] = useState(false);

  // Sync, theme & Undo/Redo UI state
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [showReauthModal, setShowReauthModal] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'dark' | 'error' | 'success' } | null>(
    null
  );
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tripsplit_theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [historyPast, setHistoryPast] = useState<Record<string, TripSnapshotPayload[]>>({});
  const [historyFuture, setHistoryFuture] = useState<Record<string, TripSnapshotPayload[]>>({});

  useEffect(() => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('tripsplit_theme', isDarkMode ? 'dark' : 'light');
    } catch {
      // ignore storage quota errors
    }
  }, [isDarkMode]);

  function handleToggleDarkMode() {
    setIsDarkMode((prev) => !prev);
  }

  function showToast(message: string, tone: 'dark' | 'error' | 'success' = 'dark') {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 2800);
  }

  function cloneSnapshot(snap: TripSnapshotPayload): TripSnapshotPayload {
    return JSON.parse(JSON.stringify(snap)) as TripSnapshotPayload;
  }

  async function captureUndoSnapshot(tripId: string) {
    const snap = await getTripSnapshotById(tripId);
    if (!snap) return;
    const copy = cloneSnapshot(snap);
    setHistoryPast((prev) => {
      const nextStack = [...(prev[tripId] ?? []), copy].slice(-30);
      return { ...prev, [tripId]: nextStack };
    });
    setHistoryFuture((prev) => ({ ...prev, [tripId]: [] }));
  }

  const canUndo = Boolean(
    mode === 'admin' && activeTripId && (historyPast[activeTripId]?.length ?? 0) > 0
  );
  const canRedo = Boolean(
    mode === 'admin' && activeTripId && (historyFuture[activeTripId]?.length ?? 0) > 0
  );

  async function handleUndo() {
    if (!activeSession || !activeTripId || mode !== 'admin') return;
    const pastStack = historyPast[activeTripId] ?? [];
    if (pastStack.length === 0) return;

    const currentSnap = await getTripSnapshotById(activeTripId);
    const targetSnap = pastStack[pastStack.length - 1];

    setHistoryPast((prev) => ({
      ...prev,
      [activeTripId]: (prev[activeTripId] ?? []).slice(0, -1),
    }));
    if (currentSnap) {
      setHistoryFuture((prev) => ({
        ...prev,
        [activeTripId]: [...(prev[activeTripId] ?? []), cloneSnapshot(currentSnap)].slice(-30),
      }));
    }

    await restoreTripSnapshotInDb(activeSession, targetSnap);
    setEditingExpenseId(null);
    if (route === 'add-expense') setRoute('dashboard');
    showToast('Undone');
  }

  async function handleRedo() {
    if (!activeSession || !activeTripId || mode !== 'admin') return;
    const futureStack = historyFuture[activeTripId] ?? [];
    if (futureStack.length === 0) return;

    const currentSnap = await getTripSnapshotById(activeTripId);
    const targetSnap = futureStack[futureStack.length - 1];

    setHistoryFuture((prev) => ({
      ...prev,
      [activeTripId]: (prev[activeTripId] ?? []).slice(0, -1),
    }));
    if (currentSnap) {
      setHistoryPast((prev) => ({
        ...prev,
        [activeTripId]: [...(prev[activeTripId] ?? []), cloneSnapshot(currentSnap)].slice(-30),
      }));
    }

    await restoreTripSnapshotInDb(activeSession, targetSnap);
    setEditingExpenseId(null);
    if (route === 'add-expense') setRoute('dashboard');
    showToast('Redone');
  }

  // Keyboard shortcuts: Ctrl/Cmd+Z for Undo, Ctrl/Cmd+Shift+Z or Ctrl+Y for Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== 'admin' || !activeTripId || route === 'landing') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault();
          void handleUndo();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (canRedo) {
          e.preventDefault();
          void handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Restore offline session + monitor network status + handle ?view=CODE deep links
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const restored = await restoreOfflineSession();
      if (!cancelled) {
        setSession(restored);
        setAuthReady(true);
      }

      // Check URL for shared Read-Only Viewer link (?view=LNV-2026)
      const params = new URLSearchParams(window.location.search);
      const viewCode = params.get('view');
      if (viewCode && !cancelled) {
        const res = await fetchReadOnlyTripByViewerCode(viewCode);
        if (res && !cancelled) {
          setViewerSnapshot(res.snapshot);
          setViewerSource(res.source);
          setMode('viewer');
          setActiveTripId(res.snapshot.trip.id);
          setRoute('dashboard');
        } else if (!cancelled) {
          showToast(`No shared trip found for code "${viewCode.toUpperCase()}".`, 'error');
        }
      }
    })();

    const onOnline = () => {
      setIsOnline(true);
      showToast('Back online — ready to sync.', 'success');
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast('Offline — changes save on this device.');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Reactive Dexie query for all trips owned by the signed-in admin
  const adminTrips = useLiveQuery(
    async () => {
      if (!session) return [];
      const list = await db.trips.where('ownerId').equals(session.userId).toArray();
      return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    [session?.userId],
    []
  );

  // Reactive summaries for the Landing "Your Trips" cards
  const adminTripSummaries = useLiveQuery(
    async () => {
      if (!session || adminTrips.length === 0) return {} as Record<string, TripComputedSummary>;
      const result: Record<string, TripComputedSummary> = {};
      for (const t of adminTrips) {
        const snap = await getTripSnapshotById(t.id);
        if (snap) {
          result[t.id] = computeTripSummary(snap);
        }
      }
      return result;
    },
    [session?.userId, adminTrips],
    {} as Record<string, TripComputedSummary>
  );

  // Reactive live snapshot for the currently open Admin trip
  const liveAdminSnapshot = useLiveQuery(
    async () => {
      if (mode !== 'admin' || !activeTripId) return null;
      return getTripSnapshotById(activeTripId);
    },
    [mode, activeTripId],
    null
  );

  // Keep pending sync count fresh
  useEffect(() => {
    if (!session) {
      setPendingSyncCount(0);
      return;
    }
    let cancelled = false;
    void getPendingSyncCount(session.userId).then((count) => {
      if (!cancelled) setPendingSyncCount(count);
    });
    return () => {
      cancelled = true;
    };
  }, [session, liveAdminSnapshot]);

  // Unified active snapshot across Admin (live Dexie) and Viewer (read-only snapshot)
  const activeSnapshot = mode === 'viewer' ? viewerSnapshot : liveAdminSnapshot;

  const activeSummary = useMemo(() => {
    if (!activeSnapshot) return null;
    return computeTripSummary(activeSnapshot);
  }, [activeSnapshot]);

  const editingExpense = useMemo(() => {
    if (!editingExpenseId || !activeSnapshot) return null;
    return activeSnapshot.expenses.find((e) => e.id === editingExpenseId) ?? null;
  }, [editingExpenseId, activeSnapshot]);

  const editingParticipants = useMemo(() => {
    if (!editingExpenseId || !activeSnapshot) return [];
    return activeSnapshot.participants.filter((p) => p.expenseId === editingExpenseId);
  }, [editingExpenseId, activeSnapshot]);

  // Auto-sync when coming back online
  useEffect(() => {
    if (!session || !isOnline || !hasActiveCloudToken()) return;
    void syncPendingMutations(session).then((res) => {
      setPendingSyncCount(res.pendingCount);
    });
  }, [session, isOnline]);

  const needsCloudReauth = Boolean(
    session?.provider === 'd1' && isD1SyncConfigured() && isOnline && !hasActiveCloudToken()
  );

  // Handlers
  async function handleSignIn(params: { email: string; password: string; honeypot: string }) {
    const nextSession = await signInWithEmailPassword(params);
    setSession(nextSession);
    setIsDemoGuest(false);
    setShowReauthModal(false);

    if (nextSession.provider === 'd1' && isOnline && isD1SyncConfigured()) {
      const pushed = await syncPendingMutations(nextSession);
      const pulledCount = await pullTripsFromD1(nextSession);
      setPendingSyncCount(pushed.pendingCount);
      if (pulledCount > 0) {
        showToast(`Signed in · loaded ${pulledCount} cloud ${pulledCount === 1 ? 'trip' : 'trips'}`, 'success');
        return;
      }
    }

    showToast(`Signed in as ${nextSession.name}`, 'success');
  }

  async function handleRegister(params: {
    displayName: string;
    email: string;
    password: string;
    honeypot: string;
  }) {
    const nextSession = await registerAdminAccount(params);
    setSession(nextSession);
    setIsDemoGuest(false);
    showToast(`Account created for ${nextSession.email}`, 'success');
  }

  async function handleSignOut() {
    await signOutAdmin();
    setSession(null);
    setIsDemoGuest(false);
    setActiveTripId(null);
    setRoute('landing');
    showToast('Signed out');
  }

  async function handleOpenDemoTrip() {
    const demoActor = session ?? DEMO_GUEST_SESSION;
    const trip = await seedLonavalaDemoTrip(demoActor);
    setIsDemoGuest(!session);
    setMode('admin');
    setActiveTripId(trip.id);
    setRoute('dashboard');
    showToast('Lonavala demo trip loaded', 'success');
  }

  async function handleCreateTrip(payload: {
    name: string;
    currency: CurrencyCode;
    memberNames: string[];
    startDate: string;
  }) {
    if (!session) throw new Error('Sign in required.');
    const trip = await createTripInDb({
      session,
      name: payload.name,
      currency: payload.currency,
      memberNames: payload.memberNames,
      startDate: payload.startDate,
    });
    setMode('admin');
    setActiveTripId(trip.id);
    setRoute('dashboard');

    // Only request a Share Code when online, connected to Cloudflare D1, and signed in to D1
    if (isOnline && isD1SyncConfigured() && session.provider === 'd1') {
      try {
        const res = await ensureViewerCodeOnline(session, trip.id);
        showToast(`Created ${trip.name} · Share Code ${res.viewerCode}`, 'success');
        return;
      } catch (err) {
        showToast(
          err instanceof Error
            ? `Trip saved locally. ${err.message}`
            : 'Trip saved locally. Connect to database to get a Share Code.'
        );
        return;
      }
    }

    showToast(
      !isOnline
        ? `Created ${trip.name} offline (no Share Code yet)`
        : `Created ${trip.name} on this device (connect database for Share Code)`,
      'success'
    );
  }

  async function handleJoinViewerTrip(code: string): Promise<string | null> {
    const res = await fetchReadOnlyTripByViewerCode(code);
    if (!res) {
      return `No trip found for code "${code.toUpperCase()}". Make sure the trip is synced online or open the demo trip first.`;
    }
    setViewerSnapshot(res.snapshot);
    setViewerSource(res.source);
    setMode('viewer');
    setActiveTripId(res.snapshot.trip.id);
    setRoute('dashboard');
    showToast(
      res.source === 'remote_d1'
        ? `Opened ${res.snapshot.trip.name} (View only · Live)`
        : `Opened ${res.snapshot.trip.name} (View only · This device)`
    );
    return null;
  }

  async function handleRefreshViewerTrip() {
    if (!viewerSnapshot) return;
    const lookupCode = viewerSnapshot.trip.viewerCode;
    if (!lookupCode) return;
    setIsRefreshingViewer(true);
    try {
      const res = await fetchReadOnlyTripByViewerCode(lookupCode);
      if (res) {
        setViewerSnapshot(res.snapshot);
        setViewerSource(res.source);
        showToast('Updated!', 'success');
      } else {
        showToast('Could not refresh trip.', 'error');
      }
    } finally {
      setIsRefreshingViewer(false);
    }
  }

  function handleOpenAdminTrip(tripId: string) {
    setMode('admin');
    setActiveTripId(tripId);
    setRoute('dashboard');
  }

  async function handleDeleteTrip(tripId: string) {
    if (!session) return;
    await deleteTripInDb(session, tripId);
    setHistoryPast((prev) => {
      const next = { ...prev };
      delete next[tripId];
      return next;
    });
    setHistoryFuture((prev) => {
      const next = { ...prev };
      delete next[tripId];
      return next;
    });
    if (activeTripId === tripId) {
      setActiveTripId(null);
      setRoute('landing');
    }
    showToast('Trip removed');
  }

  async function handleSaveExpense(payload: {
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
  }) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await saveExpenseInDb({
      session: activeSession,
      tripId: activeTripId,
      ...payload,
    });
    setEditingExpenseId(null);
    setRoute('dashboard');
    showToast(payload.expenseId ? 'Bill updated' : 'Bill saved', 'success');
  }

  async function handleDeleteExpense(expenseId: string) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await deleteExpenseInDb({ session: activeSession, tripId: activeTripId, expenseId });
    if (editingExpenseId === expenseId) {
      setEditingExpenseId(null);
      setRoute('dashboard');
    }
    showToast('Bill deleted');
  }

  async function handleMarkTransferPaid(transfer: SuggestedTransfer) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await recordSettlementInDb({
      session: activeSession,
      tripId: activeTripId,
      fromMemberId: transfer.fromMemberId,
      toMemberId: transfer.toMemberId,
      amountMinor: transfer.amountMinor,
      note: 'UPI',
      actionType: 'member_marked_paid',
    });
    showToast(`Marked ${transfer.fromMemberName} → ${transfer.toMemberName} as paid`, 'success');
  }

  async function handleMarkMemberPaidZero(memberSummary: MemberBalanceSummary) {
    if (!activeSession || !activeTripId || !activeSummary) return;
    const owedTransfers = activeSummary.suggestedTransfers.filter(
      (t) => t.fromMemberId === memberSummary.member.id
    );
    if (owedTransfers.length === 0) return;

    await captureUndoSnapshot(activeTripId);
    for (const t of owedTransfers) {
      await recordSettlementInDb({
        session: activeSession,
        tripId: activeTripId,
        fromMemberId: t.fromMemberId,
        toMemberId: t.toMemberId,
        amountMinor: t.amountMinor,
        note: 'Marked Paid',
        actionType: 'member_marked_paid',
      });
    }
    showToast(`${memberSummary.member.name} is now settled (₹0 balance)`, 'success');
  }

  async function handleRecordCustomPayment(payload: {
    fromMemberId: string;
    toMemberId: string;
    amountMinor: number;
    note: string;
  }) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await recordSettlementInDb({
      session: activeSession,
      tripId: activeTripId,
      ...payload,
      actionType: 'settlement_created',
    });
    showToast('Payment recorded', 'success');
  }

  async function handleUndoSettlement(settlementId: string) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await removeSettlementInDb({ session: activeSession, tripId: activeTripId, settlementId });
    showToast('Payment undone');
  }

  async function handleAddMemberMidTrip(name: string) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await addMemberMidTripInDb({ session: activeSession, tripId: activeTripId, name });
    showToast(`Added ${name}`, 'success');
  }

  async function handleRemoveMemberFromTrip(memberId: string, memberName: string) {
    if (!activeSession || !activeTripId) return;
    await captureUndoSnapshot(activeTripId);
    await removeMemberFromTripInDb({
      session: activeSession,
      tripId: activeTripId,
      memberId,
    });
    if (focusedMemberId === memberId) {
      setFocusedMemberId(null);
    }
    showToast(`Removed ${memberName}`);
  }

  async function handleTriggerSync() {
    if (!session) {
      showToast('Sign in with a cloud account to sync updates.', 'error');
      return;
    }
    if (needsCloudReauth) {
      setShowReauthModal(true);
      return;
    }
    setIsSyncing(true);
    try {
      const res = await syncPendingMutations(session);
      setPendingSyncCount(res.pendingCount);
      if (res.needsReauth) {
        setShowReauthModal(true);
      } else if (session.provider === 'd1' && isOnline && isD1SyncConfigured()) {
        await pullTripsFromD1(session);
      }
      showToast(res.message, res.failedCount > 0 || res.needsReauth ? 'error' : 'dark');
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleAssignViewerCode() {
    if (!activeTripId) return;
    if (!session) {
      showToast('Sign in with a cloud account to create a Share Code.', 'error');
      return;
    }
    if (!isOnline) {
      showToast('Connect to the internet first to create a Share Code.', 'error');
      return;
    }
    if (!isD1SyncConfigured()) {
      showToast('Connect your database (VITE_D1_API_URL) first to create a Share Code.', 'error');
      return;
    }
    if (needsCloudReauth) {
      setShowReauthModal(true);
      showToast('Please sign in again to get a Share Code.');
      return;
    }
    try {
      const res = await ensureViewerCodeOnline(session, activeTripId);
      showToast(`Share Code ready: ${res.viewerCode}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create Share Code', 'error');
    }
  }

  function handleShareViewer() {
    if (!activeSnapshot) return;
    const code = activeSnapshot.trip.viewerCode;
    if (!code) {
      void handleAssignViewerCode();
      return;
    }
    const shareUrl = `${window.location.origin}${window.location.pathname}?view=${encodeURIComponent(code)}`;
    const text = `View ${activeSnapshot.trip.name} expenses (read-only) on TripSplit\nShare Code: ${code}\n${shareUrl}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    showToast(
      activeSnapshot.trip.viewerCodeVerifiedRemote
        ? `Copied link & Share Code ${code}`
        : `Copied local demo code ${code} (works on this device)`,
      'success'
    );
  }

  function handleCopyWhatsAppSummary() {
    if (!activeSummary) return;
    const text = buildWhatsAppSummaryText(activeSummary);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    showToast('Copied! Paste in WhatsApp.', 'success');
  }

  function handleExportPdf() {
    if (!activeSummary || !activeSnapshot) return;
    exportTripSummaryPdf({
      summary: activeSummary,
      expenses: activeSnapshot.expenses,
      participants: activeSnapshot.participants,
      auditLogs: activeSnapshot.auditLogs,
    });
    showToast('PDF saved!', 'success');
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-surface ts-ambient-bg flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 ts-soft-pulse">
          <TripSplitLogo size="md" />
          <div className="font-display text-[19px] font-bold tracking-tight text-on-surface">
            TripSplit
          </div>
        </div>
      </div>
    );
  }

  // Landing screen
  if (route === 'landing' || !activeSnapshot || !activeSummary) {
    return (
      <>
        <LandingView
          session={session}
          isOnline={isOnline}
          needsCloudReauth={needsCloudReauth}
          trips={adminTrips}
          tripSummariesById={adminTripSummaries}
          onSignIn={handleSignIn}
          onRegister={handleRegister}
          onSignOut={handleSignOut}
          onOpenDemoTrip={handleOpenDemoTrip}
          onCreateTrip={handleCreateTrip}
          onJoinViewerTrip={handleJoinViewerTrip}
          onOpenAdminTrip={handleOpenAdminTrip}
          onDeleteTrip={handleDeleteTrip}
          isDarkMode={isDarkMode}
          onToggleDarkMode={handleToggleDarkMode}
        />
        <ToastBanner message={toast?.message ?? null} tone={toast?.tone} />
      </>
    );
  }

  // Full-screen Add / Edit Expense modal (Admin only)
  if (route === 'add-expense' && mode === 'admin') {
    return (
      <>
        <ExpenseFormView
          trip={activeSnapshot.trip}
          members={activeSnapshot.members}
          existingExpense={editingExpense}
          existingParticipants={editingParticipants}
          onCancel={() => {
            setEditingExpenseId(null);
            setRoute('dashboard');
          }}
          onSave={handleSaveExpense}
          onDelete={handleDeleteExpense}
        />
        <ToastBanner message={toast?.message ?? null} tone={toast?.tone} />
      </>
    );
  }

  return (
    <>
      <TripShell
        trip={activeSnapshot.trip}
        mode={mode}
        activeRoute={route}
        isOnline={isOnline}
        isDatabaseConnected={isD1SyncConfigured() && session?.provider === 'd1'}
        needsCloudReauth={needsCloudReauth}
        viewerSource={viewerSource}
        isRefreshingViewer={isRefreshingViewer}
        onRefreshViewer={() => void handleRefreshViewerTrip()}
        pendingSyncCount={pendingSyncCount}
        isSyncing={isSyncing}
        onNavigate={(next) => {
          if (next === 'landing') {
            setRoute('landing');
            setViewerSnapshot(null);
            setViewerSource(null);
            setIsDemoGuest(false);
            setMode('admin');
            return;
          }
          setRoute(next);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onBack={() => {
          if (route === 'dashboard') {
            setRoute('landing');
            setViewerSnapshot(null);
            setViewerSource(null);
            setIsDemoGuest(false);
            setMode('admin');
          } else {
            setRoute('dashboard');
          }
        }}
        onOpenAddExpense={() => {
          setEditingExpenseId(null);
          setRoute('add-expense');
        }}
        onShareViewer={handleShareViewer}
        onCopySummary={handleCopyWhatsAppSummary}
        onExportPdf={handleExportPdf}
        onTriggerSync={handleTriggerSync}
        onAssignViewerCode={() => void handleAssignViewerCode()}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={() => void handleUndo()}
        onRedo={() => void handleRedo()}
        isDarkMode={isDarkMode}
        onToggleDarkMode={handleToggleDarkMode}
      >
        <div key={route} className="ts-view-enter">
          {route === 'dashboard' && (
            <DashboardView
              summary={activeSummary}
              expenses={activeSnapshot.expenses}
              participants={activeSnapshot.participants}
              members={activeSnapshot.members}
              settlements={activeSnapshot.settlements}
              mode={mode}
              onNavigateMembers={(memberId) => {
                setFocusedMemberId(memberId ?? null);
                setRoute('members');
              }}
              onNavigateSettleUp={() => setRoute('settle-up')}
              onOpenAddExpense={() => {
                setEditingExpenseId(null);
                setRoute('add-expense');
              }}
              onEditExpense={(expenseId) => {
                setEditingExpenseId(expenseId);
                setRoute('add-expense');
              }}
              onDeleteExpense={handleDeleteExpense}
              onMarkTransferPaid={handleMarkTransferPaid}
              onRecordCustomPayment={handleRecordCustomPayment}
            />
          )}

          {route === 'members' && (
            <MemberBreakdownView
              summary={activeSummary}
              expenses={activeSnapshot.expenses}
              participants={activeSnapshot.participants}
              settlements={activeSnapshot.settlements}
              initialMemberId={focusedMemberId}
              mode={mode}
              onEditExpense={(expenseId) => {
                setEditingExpenseId(expenseId);
                setRoute('add-expense');
              }}
              onRecordSettlementForMember={(memberId) => {
                setSettleFromMemberId(memberId);
                setRoute('settle-up');
              }}
              onMarkMemberPaidZero={handleMarkMemberPaidZero}
              onMarkTransferPaid={handleMarkTransferPaid}
              onAddMemberMidTrip={handleAddMemberMidTrip}
              onRemoveMember={handleRemoveMemberFromTrip}
            />
          )}

          {route === 'settle-up' && (
            <SettleUpView
              summary={activeSummary}
              members={activeSnapshot.members}
              expenses={activeSnapshot.expenses}
              participants={activeSnapshot.participants}
              settlements={activeSnapshot.settlements}
              mode={mode}
              preselectedFromMemberId={settleFromMemberId}
              onMarkTransferPaid={handleMarkTransferPaid}
              onRecordCustomPayment={handleRecordCustomPayment}
              onUndoSettlement={handleUndoSettlement}
              onCopyWhatsAppSummary={handleCopyWhatsAppSummary}
              onExportPdf={handleExportPdf}
            />
          )}

          {route === 'activity-log' && (
            <ActivityLogView
              auditLogs={activeSnapshot.auditLogs}
              mode={mode}
              isOnline={isOnline}
              isDatabaseConnected={isD1SyncConfigured() && session?.provider === 'd1'}
              needsCloudReauth={needsCloudReauth}
              pendingSyncCount={pendingSyncCount}
              isSyncing={isSyncing}
              isRefreshingViewer={isRefreshingViewer}
              onSyncNow={() => void handleTriggerSync()}
              onRefreshViewer={() => void handleRefreshViewerTrip()}
            />
          )}
        </div>
      </TripShell>
      {showReauthModal && (
        <AuthModal
          initialTab="login"
          initialMessage="Sign in again to sync your trips and Share Codes."
          onClose={() => setShowReauthModal(false)}
          onSignIn={handleSignIn}
          onRegister={handleRegister}
        />
      )}
      <ToastBanner message={toast?.message ?? null} tone={toast?.tone} />
    </>
  );
}
