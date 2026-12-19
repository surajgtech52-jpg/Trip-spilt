import React from 'react';
import {
  ArrowLeft,
  Cloud,
  CloudOff,
  Copy,
  Eye,
  FileDown,
  History,
  LayoutDashboard,
  Moon,
  Plus,
  Redo2,
  RefreshCw,
  Share2,
  Sun,
  Undo2,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppMode, RouteView, TripRecord } from '../shared/types';
import { TripSplitLogo } from './uiPrimitives';

interface TripShellProps {
  trip: TripRecord;
  mode: AppMode;
  activeRoute: RouteView;
  isOnline: boolean;
  isDatabaseConnected: boolean;
  needsCloudReauth: boolean;
  viewerSource: 'remote_d1' | 'local_db' | null;
  isRefreshingViewer: boolean;
  onRefreshViewer: () => void;
  pendingSyncCount: number;
  isSyncing: boolean;
  onNavigate: (route: RouteView) => void;
  onBack: () => void;
  onOpenAddExpense: () => void;
  onShareViewer: () => void;
  onCopySummary: () => void;
  onExportPdf: () => void;
  onTriggerSync: () => void;
  onAssignViewerCode: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  children: React.ReactNode;
}

export function TripShell({
  trip,
  mode,
  activeRoute,
  isOnline,
  isDatabaseConnected,
  needsCloudReauth,
  viewerSource,
  isRefreshingViewer,
  onRefreshViewer,
  pendingSyncCount,
  isSyncing,
  onNavigate,
  onBack,
  onOpenAddExpense,
  onShareViewer,
  onCopySummary,
  onExportPdf,
  onTriggerSync,
  onAssignViewerCode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isDarkMode,
  onToggleDarkMode,
  children,
}: TripShellProps) {
  const isViewer = mode === 'viewer';

  const navItems: Array<{
    id: RouteView;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'members', label: 'Friends', icon: Users },
    { id: 'settle-up', label: 'Pay', icon: Wallet },
    { id: 'activity-log', label: 'History', icon: History },
  ];

  function handleNavClick(id: RouteView) {
    onNavigate(id);
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-surface text-on-surface">
      {/* Desktop Left Sidebar */}
      <aside className="hidden md:flex md:flex-col md:w-64 md:shrink-0 bg-surface-container-lowest border-r border-outline-variant/60 p-5 justify-between min-h-screen sticky top-0 h-screen">
        <div className="flex flex-col gap-6">
          <button
            type="button"
            onClick={() => onNavigate('landing')}
            className="flex items-center gap-2.5 text-left cursor-pointer ts-btn group"
          >
            <TripSplitLogo
              size="sm"
              className="transition-transform duration-200 group-hover:scale-105"
            />
            <span className="font-headline text-[17px] font-bold tracking-tight text-on-surface whitespace-nowrap">
              TripSplit
            </span>
          </button>

          <nav aria-label="Trip navigation" className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-label text-[13px] ts-btn cursor-pointer whitespace-nowrap ${
                activeRoute === 'dashboard'
                  ? 'bg-primary text-on-primary shadow-sm'
                  : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
              }`}
            >
              <LayoutDashboard className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
              <span>Home</span>
            </button>
            {navItems.slice(1).map((item) => {
              const Icon = item.icon;
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-label text-[13px] ts-btn cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-primary text-on-primary shadow-sm'
                      : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Trip Info & Sync Controls */}
        <div className="flex flex-col gap-2.5 pt-4 border-t border-outline-variant/60">
          {isViewer ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 bg-surface-container-low rounded-xl px-3 py-2.5">
                <Eye className="w-4 h-4 text-on-surface-variant shrink-0" aria-hidden="true" />
                <div className="flex flex-col min-w-0">
                  <span className="font-label text-[12px] text-on-surface">
                    View only {viewerSource === 'remote_d1' ? '· Live' : '· This device'}
                  </span>
                  <span className="font-mono text-[11px] text-on-surface-variant break-all">
                    {trip.viewerCode ?? 'Local'}
                  </span>
                </div>
              </div>
              {viewerSource === 'remote_d1' && (
                <button
                  type="button"
                  onClick={onRefreshViewer}
                  disabled={isRefreshingViewer || !isOnline}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-surface-container-low hover:bg-surface-container text-[12px] font-label text-on-surface disabled:opacity-50 ts-btn cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${isRefreshingViewer ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isRefreshingViewer ? 'Refreshing...' : 'Refresh'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {trip.viewerCode ? (
                <button
                  type="button"
                  onClick={onShareViewer}
                  className="flex items-center justify-between gap-2 bg-surface-container-low hover:bg-surface-container rounded-xl px-3 py-2.5 transition-colors cursor-pointer text-left"
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-[11px] text-on-surface-variant">
                      {trip.viewerCodeVerifiedRemote ? 'Share Code · Live' : 'Demo Code · Local'}
                    </span>
                    <span className="font-mono text-[13px] text-on-surface font-medium break-all">
                      {trip.viewerCode}
                    </span>
                  </div>
                  <Copy className="w-4 h-4 text-on-surface-variant shrink-0" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onAssignViewerCode}
                  disabled={!isOnline || !isDatabaseConnected}
                  className="w-full py-2.5 px-3 rounded-xl bg-surface-container-low text-on-surface font-label text-[12px] hover:bg-surface-container disabled:opacity-55 ts-btn cursor-pointer"
                >
                  {!isOnline
                    ? 'Need internet for Code'
                    : !isDatabaseConnected
                      ? 'Connect DB for Code'
                      : 'Get Share Code'}
                </button>
              )}

              <button
                type="button"
                onClick={onTriggerSync}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-[12px] font-label text-on-surface-variant ts-btn cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  {isOnline ? (
                    <Cloud className="w-3.5 h-3.5 text-secondary" aria-hidden="true" />
                  ) : (
                    <CloudOff className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                  )}
                  <span>
                    {isSyncing
                      ? 'Saving...'
                      : !isOnline
                        ? 'Offline'
                        : needsCloudReauth
                          ? 'Sign in to sync'
                          : pendingSyncCount > 0
                            ? `${pendingSyncCount} not synced`
                            : 'Saved'}
                  </span>
                </span>
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onExportPdf}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-primary text-on-primary font-label text-[12px] hover:bg-tertiary ts-btn shadow-sm cursor-pointer"
          >
            <FileDown className="w-4 h-4" aria-hidden="true" />
            <span>Save PDF</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 bg-surface/85 backdrop-blur-md border-b border-outline-variant/50 px-4 sm:px-6 pt-3.5 pb-3 transition-colors">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onBack}
                aria-label="Go back"
                className="w-10 h-10 rounded-full bg-surface-container-lowest ts-card hover:bg-surface-container-low flex items-center justify-center text-on-surface shrink-0 ts-btn cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" aria-hidden="true" />
              </button>
              <div className="flex flex-col min-w-0">
                <h1 className="font-display text-[20px] sm:text-[24px] leading-[26px] sm:leading-[28px] font-bold text-on-surface break-words">
                  {activeRoute === 'members'
                    ? 'Friends'
                    : activeRoute === 'settle-up'
                      ? 'Pay'
                      : activeRoute === 'activity-log'
                        ? 'History'
                        : trip.name}
                </h1>
                <div className="flex items-center flex-wrap gap-1.5 text-[12px] text-on-surface-variant min-w-0">
                  <button
                    type="button"
                    onClick={trip.viewerCode ? onShareViewer : isViewer ? undefined : onAssignViewerCode}
                    disabled={!trip.viewerCode && isViewer}
                    className="inline-flex items-center gap-1 font-mono text-[12px] hover:text-on-surface disabled:cursor-default transition-colors cursor-pointer"
                    title={trip.viewerCode ? 'Tap to copy Share Code' : 'Connect online & database for Share Code'}
                  >
                    <span>{trip.viewerCode ?? 'No code yet'}</span>
                    {trip.viewerCode && (
                      <Copy className="w-3 h-3 sm:hidden opacity-70" aria-hidden="true" />
                    )}
                  </button>
                  {isViewer && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-label text-on-surface-variant whitespace-nowrap">
                        View only
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {!isViewer && (
                <>
                  <button
                    type="button"
                    onClick={onUndo}
                    disabled={!canUndo}
                    aria-label="Undo"
                    title="Undo (Ctrl+Z)"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low disabled:opacity-35 disabled:cursor-not-allowed ts-btn cursor-pointer"
                  >
                    <Undo2 className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={onRedo}
                    disabled={!canRedo}
                    aria-label="Redo"
                    title="Redo (Ctrl+Shift+Z)"
                    className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low disabled:opacity-35 disabled:cursor-not-allowed ts-btn cursor-pointer"
                  >
                    <Redo2 className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>
                </>
              )}

              {isViewer && viewerSource === 'remote_d1' && (
                <button
                  type="button"
                  onClick={onRefreshViewer}
                  disabled={isRefreshingViewer || !isOnline}
                  aria-label="Refresh shared trip"
                  title="Refresh"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low disabled:opacity-40 ts-btn cursor-pointer"
                >
                  <RefreshCw
                    className={`w-[16px] h-[16px] ${isRefreshingViewer ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}

              <button
                type="button"
                onClick={onToggleDarkMode}
                aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDarkMode ? 'Light mode' : 'Dark mode'}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center justify-center hover:bg-surface-container-low ts-btn cursor-pointer"
              >
                {isDarkMode ? (
                  <Sun className="w-[17px] h-[17px]" aria-hidden="true" />
                ) : (
                  <Moon className="w-[17px] h-[17px]" aria-hidden="true" />
                )}
              </button>

              {activeRoute === 'settle-up' ? (
                <button
                  type="button"
                  onClick={onCopySummary}
                  aria-label="Copy WhatsApp Summary"
                  title="Copy WhatsApp Summary"
                  className="hidden sm:flex w-10 h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface items-center justify-center hover:bg-surface-container-low ts-btn cursor-pointer"
                >
                  <Copy className="w-[17px] h-[17px]" aria-hidden="true" />
                </button>
              ) : !isViewer || trip.viewerCode ? (
                <button
                  type="button"
                  onClick={trip.viewerCode ? onShareViewer : onAssignViewerCode}
                  aria-label="Share Viewer Code"
                  title={trip.viewerCode ? 'Copy Share Code' : 'Get Share Code'}
                  className="hidden sm:flex w-10 h-10 rounded-full bg-surface-container-lowest ts-card text-on-surface items-center justify-center hover:bg-surface-container-low ts-btn cursor-pointer"
                >
                  <Share2 className="w-[17px] h-[17px]" aria-hidden="true" />
                </button>
              ) : null}

              {!isViewer && (
                <button
                  type="button"
                  onClick={onOpenAddExpense}
                  aria-label="Add Bill"
                  title="Add Bill"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-secondary text-on-secondary shadow-sm flex items-center justify-center hover:opacity-90 ts-btn cursor-pointer"
                >
                  <Plus className="w-[19px] h-[19px]" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-2 pb-28 md:pb-10">
          {children}
        </main>
      </div>

      {/* Signature Dark Docked Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-inverse-surface/95 backdrop-blur-md text-inverse-on-surface rounded-t-2xl px-3 py-3 shadow-[var(--shadow-floating)]"
      >
        <div className="flex items-center justify-between max-w-md mx-auto">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            aria-label="Home"
            className={`ts-btn cursor-pointer ${
              activeRoute === 'dashboard'
                ? 'inline-flex items-center gap-1.5 bg-white text-slate-900 dark:bg-slate-100 dark:text-slate-950 font-semibold px-4 py-2 rounded-full font-label text-[12px] shadow-sm'
                : 'w-11 h-11 rounded-full flex items-center justify-center text-inverse-on-surface/75 hover:text-inverse-on-surface'
            }`}
          >
            <LayoutDashboard className="w-5 h-5" aria-hidden="true" />
            {activeRoute === 'dashboard' && <span>Home</span>}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('members')}
            aria-label="Friends"
            className={`ts-btn cursor-pointer ${
              activeRoute === 'members'
                ? 'inline-flex items-center gap-1.5 bg-white text-slate-900 dark:bg-slate-100 dark:text-slate-950 font-semibold px-4 py-2 rounded-full font-label text-[12px] shadow-sm'
                : 'w-11 h-11 rounded-full flex items-center justify-center text-inverse-on-surface/75 hover:text-inverse-on-surface'
            }`}
          >
            <Users className="w-5 h-5" aria-hidden="true" />
            {activeRoute === 'members' && <span>Friends</span>}
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settle-up')}
            aria-label="Pay"
            className={`ts-btn cursor-pointer ${
              activeRoute === 'settle-up'
                ? 'inline-flex items-center gap-1.5 bg-white text-slate-900 dark:bg-slate-100 dark:text-slate-950 font-semibold px-4 py-2 rounded-full font-label text-[12px] shadow-sm'
                : 'w-11 h-11 rounded-full flex items-center justify-center text-inverse-on-surface/75 hover:text-inverse-on-surface'
            }`}
          >
            <Wallet className="w-5 h-5" aria-hidden="true" />
            {activeRoute === 'settle-up' && <span>Pay</span>}
          </button>

          <button
            type="button"
            onClick={() => handleNavClick('activity-log')}
            aria-label="History"
            className={`ts-btn cursor-pointer ${
              activeRoute === 'activity-log'
                ? 'inline-flex items-center gap-1.5 bg-white text-slate-900 dark:bg-slate-100 dark:text-slate-950 font-semibold px-4 py-2 rounded-full font-label text-[12px] shadow-sm'
                : 'w-11 h-11 rounded-full flex items-center justify-center text-inverse-on-surface/75 hover:text-inverse-on-surface'
            }`}
          >
            <History className="w-5 h-5" aria-hidden="true" />
            {activeRoute === 'activity-log' && <span>History</span>}
          </button>
        </div>
      </nav>
    </div>
  );
}
