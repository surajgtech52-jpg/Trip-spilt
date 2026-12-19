import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Eye,
  LogOut,
  MapPinPlus,
  Moon,
  Plus,
  Search,
  Sun,
  Trash2,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { formatMoney } from '../shared/splitMath';
import type {
  AuthSession,
  CurrencyCode,
  TripComputedSummary,
  TripRecord,
} from '../shared/types';
import { AuthModal } from './AuthModal';
import { PWAInstallButton } from './PWAInstallButton';
import { MemberAvatar, TripIcon, TripSplitLogo } from './uiPrimitives';

interface LandingViewProps {
  session: AuthSession | null;
  isOnline: boolean;
  needsCloudReauth: boolean;
  trips: TripRecord[];
  tripSummariesById: Record<string, TripComputedSummary>;
  onSignIn: (params: { email: string; password: string; honeypot: string }) => Promise<void>;
  onRegister: (params: {
    displayName: string;
    email: string;
    password: string;
    honeypot: string;
  }) => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenDemoTrip: () => Promise<void>;
  onCreateTrip: (payload: {
    name: string;
    currency: CurrencyCode;
    memberNames: string[];
    startDate: string;
  }) => Promise<void>;
  onJoinViewerTrip: (code: string) => Promise<string | null>;
  onOpenAdminTrip: (tripId: string) => void;
  onDeleteTrip: (tripId: string) => Promise<void>;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
}

export function LandingView({
  session,
  isOnline,
  needsCloudReauth,
  trips,
  tripSummariesById,
  onSignIn,
  onRegister,
  onSignOut,
  onOpenDemoTrip,
  onCreateTrip,
  onJoinViewerTrip,
  onOpenAdminTrip,
  onDeleteTrip,
  isDarkMode,
  onToggleDarkMode,
}: LandingViewProps) {
  const createCardRef = useRef<HTMLElement>(null);
  const joinInputRef = useRef<HTMLInputElement>(null);

  // Create form state
  const [tripName, setTripName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [memberNames, setMemberNames] = useState<string[]>(['Suraj', 'Vedang', 'Rahul', 'Priya']);
  const [memberDraft, setMemberDraft] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Viewer join form state
  const [viewerCodeInput, setViewerCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  // Sign-in modal state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'register'>('login');
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  // Delete inline confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  function addMemberChip(rawValue: string) {
    const cleaned = rawValue.replace(/,/g, '').trim();
    if (!cleaned) return;
    if (memberNames.some((n) => n.toLowerCase() === cleaned.toLowerCase())) {
      setMemberDraft('');
      return;
    }
    setMemberNames((prev) => [...prev, cleaned]);
    setMemberDraft('');
  }

  function removeMemberChip(name: string) {
    setMemberNames((prev) => prev.filter((n) => n !== name));
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);

    if (!session) {
      setAuthInitialTab('login');
      setAuthMessage('Sign in or create an account to manage trips.');
      setAuthModalOpen(true);
      return;
    }

    const finalMembers = [...memberNames];
    if (memberDraft.trim()) {
      const extra = memberDraft.trim();
      if (!finalMembers.some((n) => n.toLowerCase() === extra.toLowerCase())) {
        finalMembers.push(extra);
      }
    }

    if (!tripName.trim()) {
      setCreateError('Please enter a trip name.');
      return;
    }
    if (finalMembers.length < 2) {
      setCreateError('Add at least 2 members to split expenses.');
      return;
    }

    setCreating(true);
    try {
      await onCreateTrip({
        name: tripName.trim(),
        currency,
        memberNames: finalMembers,
        startDate,
      });
      setTripName('');
      setMemberDraft('');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create trip.');
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setJoinError(null);
    const trimmed = viewerCodeInput.trim();
    if (!trimmed) {
      setJoinError('Enter a Share Code.');
      return;
    }
    setJoining(true);
    try {
      const err = await onJoinViewerTrip(trimmed);
      if (err) setJoinError(err);
    } finally {
      setJoining(false);
    }
  }

  function handleDemoClick() {
    void onOpenDemoTrip();
  }

  return (
    <div className="min-h-screen bg-surface ts-ambient-bg text-on-surface flex flex-col items-center px-4 sm:px-6 py-6 lg:py-10">
      <main className="w-full max-w-md lg:max-w-5xl flex flex-col gap-6">
        {/* Brand Header */}
        <header className="flex items-center justify-between gap-3 pt-1 ts-rise-1">
          <div className="flex items-center gap-3.5">
            <TripSplitLogo size="md" />
            <div className="flex flex-col">
              <h1 className="font-display text-[28px] lg:text-[32px] leading-[32px] lg:leading-[36px] font-extrabold tracking-[-0.03em] text-on-surface">
                TripSplit
              </h1>
              <p className="font-body text-[12px] sm:text-[13px] text-on-surface-variant">
                Easy trip bills. No math needed.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!isOnline && (
              <span
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-warning-container text-on-warning-container text-[12px] font-label"
                title="Saved on this device (offline)"
              >
                <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDarkMode ? 'Light mode' : 'Dark mode'}
              className="w-10 h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low ts-btn cursor-pointer"
            >
              {isDarkMode ? (
                <Sun className="w-[18px] h-[18px]" aria-hidden="true" />
              ) : (
                <Moon className="w-[18px] h-[18px]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                joinInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                setTimeout(() => joinInputRef.current?.focus(), 200);
              }}
              aria-label="Search or join trip by Viewer Code"
              className="w-10 h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low ts-btn cursor-pointer"
            >
              <Search className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                createCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              aria-label="Create new trip"
              className="w-10 h-10 rounded-full bg-secondary text-on-secondary shadow-sm flex items-center justify-center hover:opacity-90 ts-btn cursor-pointer"
            >
              <Plus className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Admin Account Strip */}
        <div className="bg-surface-container-lowest rounded-2xl px-4 py-3 ts-card flex flex-wrap items-center justify-between gap-3 ts-rise-1">
          {session ? (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-[14px] font-semibold text-on-surface break-words">
                    {session.name}
                    <span className="font-body font-normal text-[12px] text-on-surface-variant break-all">
                      {' · '}{session.email}
                    </span>
                  </span>
                  <span className="font-body text-[12px] text-on-surface-variant">
                    {needsCloudReauth
                      ? 'Sign in again to sync online'
                      : session.provider === 'd1'
                        ? 'Cloud synced'
                        : 'Saved on this device'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {needsCloudReauth && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthInitialTab('login');
                      setAuthMessage('Sign in again to sync your trips and Share Codes.');
                      setAuthModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-primary text-on-primary font-label text-[12px] hover:bg-tertiary ts-btn cursor-pointer whitespace-nowrap"
                  >
                    Sign In
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-surface-container-low text-on-surface font-label text-[12px] hover:bg-surface-container transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col min-w-0">
                <span className="font-title text-[14px] font-semibold text-on-surface">
                  Login Required
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAuthInitialTab('register');
                    setAuthMessage(null);
                    setAuthModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center bg-surface-container-low text-on-surface px-4 py-2.5 rounded-full font-label text-[12px] hover:bg-surface-container ts-btn cursor-pointer whitespace-nowrap"
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthInitialTab('login');
                    setAuthMessage(null);
                    setAuthModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center bg-primary text-on-primary px-5 py-2.5 rounded-full font-label text-[12px] hover:bg-tertiary ts-btn shadow-sm cursor-pointer whitespace-nowrap"
                >
                  Sign In
                </button>
              </div>
            </>
          )}
        </div>

        {/* Main 2-Column Responsive Layout (Stacks on mobile, balanced grid on desktop) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Demo + Create New Trip */}
          <div className="lg:col-span-7 flex flex-col gap-6">
            {/* Quick Demo Card */}
            <div className="flex items-center justify-between gap-3 bg-surface-container-lowest rounded-2xl px-4 py-3.5 ts-card-interactive ts-rise-2">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-11 h-11 rounded-2xl bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                  <Compass className="w-5 h-5" aria-hidden="true" />
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-[15px] font-semibold text-on-surface">
                    Try Sample Trip
                  </span>
                  <span className="font-body text-[12px] text-on-surface-variant">
                    See how it works
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDemoClick}
                className="inline-flex items-center justify-center bg-secondary text-on-secondary px-5 py-2.5 rounded-full font-label text-[12px] hover:opacity-90 ts-btn shadow-sm shrink-0 cursor-pointer whitespace-nowrap"
              >
                Open
              </button>
            </div>

            {/* Create New Trip Card */}
            <article
              ref={createCardRef}
              id="create-trip-card"
              className="bg-surface-container-lowest rounded-2xl p-5 sm:p-6 ts-card flex flex-col gap-4 ts-rise-3"
            >
              <header className="flex items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <h2 className="font-headline text-[20px] leading-[26px] font-semibold text-on-surface">
                    New Trip
                  </h2>
                </div>
                <span className="w-10 h-10 rounded-full bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                  <MapPinPlus className="w-[18px] h-[18px]" aria-hidden="true" />
                </span>
              </header>

              <form onSubmit={handleCreateSubmit} className="flex flex-col gap-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="sm:col-span-2 flex flex-col gap-1.5">
                    <span className="font-label text-[12px] text-on-surface">Trip Name</span>
                    <input
                      type="text"
                      value={tripName}
                      onChange={(e) => setTripName(e.target.value)}
                      placeholder="e.g., Goa Trip"
                      className="w-full bg-surface-container-low border-0 rounded-md px-3.5 py-2.5 font-body text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
                    />
                  </label>

                  <label className="sm:col-span-1 flex flex-col gap-1.5">
                    <span className="font-label text-[12px] text-on-surface">Money</span>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                      className="w-full bg-surface-container-low border-0 rounded-md px-3 py-2.5 font-body text-[14px] text-on-surface focus:ring-2 focus:ring-primary focus:outline-none"
                    >
                      <option value="INR">₹ INR</option>
                      <option value="USD">$ USD</option>
                      <option value="EUR">€ EUR</option>
                      <option value="GBP">£ GBP</option>
                    </select>
                  </label>
                </div>

                <label className="flex flex-col gap-1.5 sm:max-w-[220px]">
                  <span className="font-label text-[12px] text-on-surface">Date</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full bg-surface-container-low border-0 rounded-md px-3.5 py-2.5 font-body text-[14px] text-on-surface tabular-nums focus:ring-2 focus:ring-primary focus:outline-none"
                  />
                </label>

                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-[12px] text-on-surface">Friends</span>
                  <div className="flex flex-wrap items-center gap-2 bg-surface-container-low rounded-md p-2.5">
                    {memberNames.map((name) => (
                      <span
                        key={name}
                        className="inline-flex items-center gap-1.5 bg-surface-container-lowest shadow-sm rounded-full pl-3 pr-2 py-1 font-label text-[12px] text-on-surface"
                      >
                        <span>{name}</span>
                        <button
                          type="button"
                          onClick={() => removeMemberChip(name)}
                          aria-label={`Remove ${name}`}
                          className="text-on-surface-variant hover:text-error cursor-pointer p-0.5"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={memberDraft}
                      onChange={(e) => setMemberDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          addMemberChip(memberDraft);
                        }
                      }}
                      onBlur={() => {
                        if (memberDraft.trim()) addMemberChip(memberDraft);
                      }}
                      placeholder="+ Add name"
                      aria-label="Add member name"
                      className="flex-1 min-w-28 bg-transparent border-0 p-1 font-body text-[13px] text-on-surface placeholder:text-outline focus:ring-0 focus:outline-none"
                    />
                  </div>
                  <span className="font-body text-[12px] text-on-surface-variant">
                    Type a name and press Enter.
                  </span>
                </div>

                {createError && (
                  <p className="text-[13px] font-label text-error bg-error-container/70 rounded-md px-3.5 py-2">
                    {createError}
                  </p>
                )}

                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={creating}
                    className="w-full inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-6 py-3 rounded-full font-label text-[14px] hover:bg-tertiary disabled:opacity-60 ts-btn shadow-sm cursor-pointer group"
                  >
                    <span>
                      {creating
                        ? 'Creating...'
                        : 'Create Trip'}
                    </span>
                    <ArrowRight className="w-[18px] h-[18px] transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
                  </button>
                </div>
              </form>
            </article>
          </div>

          {/* Right Column: Join Read-Only Viewer + Recent Trips */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            {/* Join Existing Trip Card (Web Viewer Read-Only Entry) */}
            <article
              id="join-trip-card"
              className="bg-surface-container-lowest rounded-2xl p-5 ts-card flex flex-col gap-3.5 ts-rise-2"
            >
              <header className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <h2 className="font-title text-[17px] leading-[24px] font-semibold text-on-surface">
                    Open Shared Trip
                  </h2>
                  <p className="font-body text-[12px] text-on-surface-variant">
                    Type the code your friend sent you.
                  </p>
                </div>
                <span className="w-9 h-9 rounded-full bg-surface-container-low text-on-surface flex items-center justify-center shrink-0">
                  <Eye className="w-4 h-4" aria-hidden="true" />
                </span>
              </header>

              <form onSubmit={handleJoinSubmit} className="flex items-stretch gap-2">
                <label className="flex-1 flex flex-col">
                  <span className="sr-only">Share Code</span>
                  <input
                    ref={joinInputRef}
                    type="text"
                    value={viewerCodeInput}
                    onChange={(e) => setViewerCodeInput(e.target.value.toUpperCase())}
                    placeholder="e.g., LNV-2026"
                    className="w-full bg-surface-container-low border-0 rounded-full px-4 py-2.5 font-mono text-[13px] text-on-surface uppercase placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
                  />
                </label>
                <button
                  type="submit"
                  disabled={joining}
                  className="inline-flex items-center justify-center bg-primary text-on-primary px-6 py-2.5 rounded-full font-label text-[14px] hover:bg-tertiary transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                >
                  {joining ? 'Opening...' : 'View'}
                </button>
              </form>

              {joinError && (
                <p className="text-[12px] font-label text-error bg-error-container/70 rounded-md px-3 py-2">
                  {joinError}
                </p>
              )}
            </article>

            {/* Recent Trips List (strictly from Dexie.js, isolated to current admin) */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between px-1">
                <h2 className="font-headline text-[20px] leading-[26px] font-semibold text-on-surface">
                  Your Trips
                </h2>
                <span className="font-body text-[12px] text-on-surface-variant tabular-nums">
                  {trips.length} {trips.length === 1 ? 'Trip' : 'Trips'}
                </span>
              </div>

              {trips.length === 0 ? (
                <div className="bg-surface-container-lowest rounded-xl p-6 shadow-sm flex flex-col items-center text-center gap-2">
                  <p className="font-title text-[15px] font-semibold text-on-surface">
                    {session ? 'No trips in this account yet' : 'Sign in to view your trips'}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {trips.map((trip) => {
                    const summary = tripSummariesById[trip.id];
                    const totalPending = summary?.totalPendingMinor ?? 0;
                    const memberCount = summary?.memberCount ?? 0;
                    const totalSpend = summary?.totalSpendMinor ?? 0;
                    const firstMembers = summary?.memberSummaries.slice(0, 4) ?? [];

                    return (
                      <div
                        key={trip.id}
                        className="bg-surface-container-lowest rounded-2xl p-4 ts-card-interactive flex flex-col gap-3 ts-rise-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenAdminTrip(trip.id)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <div className="w-11 h-11 rounded-full bg-surface-container-low text-on-surface flex items-center justify-center shrink-0 group-hover:bg-surface-container transition-colors">
                              <TripIcon icon={trip.icon} className="w-5 h-5" />
                            </div>
                            <div className="flex flex-col gap-1 min-w-0">
                              <span className="font-title text-[15px] font-semibold text-on-surface break-words">
                                {trip.name}
                              </span>
                              <div className="flex items-center flex-wrap gap-2 min-w-0">
                                {firstMembers.length > 0 && (
                                  <div className="flex -space-x-1.5 shrink-0">
                                    {firstMembers.map((ms) => (
                                      <MemberAvatar
                                        key={ms.member.id}
                                        name={ms.member.name}
                                        tone={ms.member.avatarTone}
                                        size="xs"
                                        bordered
                                      />
                                    ))}
                                  </div>
                                )}
                                <span className="font-mono text-[11px] text-on-surface-variant">
                                  {trip.viewerCode ?? 'Local only'}
                                  {' · '}
                                  {memberCount} {memberCount === 1 ? 'member' : 'members'}
                                </span>
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onOpenAdminTrip(trip.id)}
                              className={`px-3 py-2 rounded-full font-label text-[12px] tabular-nums cursor-pointer whitespace-nowrap ${
                                totalPending === 0 && totalSpend > 0
                                  ? 'bg-primary-container text-on-primary-container'
                                  : totalPending > 0
                                    ? 'bg-primary text-on-primary'
                                    : 'bg-surface-container-low text-on-surface'
                              }`}
                            >
                              {totalPending === 0 && totalSpend > 0
                                ? 'Settled'
                                : formatMoney(totalSpend, trip.currency)}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteId(confirmDeleteId === trip.id ? null : trip.id)
                              }
                              aria-label={`Delete ${trip.name}`}
                              className="w-8 h-8 rounded-full hover:bg-error-container text-on-surface-variant hover:text-error flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {confirmDeleteId === trip.id && (
                          <div className="flex items-center justify-between gap-2 bg-error-container/70 rounded-xl px-3 py-2 text-[12px] ts-panel-reveal">
                            <span className="font-label text-on-error-container">
                              Delete this trip?
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-3 py-1 rounded-full bg-surface-container-lowest text-on-surface font-label cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  void onDeleteTrip(trip.id);
                                }}
                                className="px-3 py-1 rounded-full bg-error text-on-error font-label cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      {authModalOpen && (
        <AuthModal
          initialTab={authInitialTab}
          initialMessage={authMessage}
          onClose={() => setAuthModalOpen(false)}
          onSignIn={onSignIn}
          onRegister={onRegister}
        />
      )}
    </div>
  );
}
