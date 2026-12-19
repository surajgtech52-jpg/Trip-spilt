import React from 'react';
import {
  Car,
  Coffee,
  Compass,
  Home,
  Mountain,
  Receipt,
  Ticket,
  Umbrella,
  UtensilsCrossed,
  Wine,
} from 'lucide-react';
import type { ExpenseCategory, MemberRecord, TripRecord } from '../shared/types';

export function TripSplitLogo({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const boxClass =
    size === 'sm'
      ? 'w-9 h-9 rounded-[11px]'
      : size === 'lg'
        ? 'w-12 h-12 rounded-[14px]'
        : 'w-11 h-11 rounded-[13px]';

  return (
    <div
      className={`${boxClass} ts-brand-mark relative overflow-hidden flex items-center justify-center shrink-0 select-none ${className}`}
      aria-hidden="true"
    >
      <img
        src="/assets/aistudio/tripsplit_app_logo_fbcae163.jpeg"
        alt=""
        draggable={false}
        className="w-full h-full object-cover scale-[2.08] pointer-events-none select-none"
      />
    </div>
  );
}

export function getAvatarToneClasses(tone: MemberRecord['avatarTone']): string {
  switch (tone) {
    case 'dark':
      return 'bg-primary text-on-primary';
    case 'rose':
      return 'bg-error-container text-on-error-container';
    case 'mint':
      return 'bg-primary-container text-on-primary-container';
    case 'indigo':
      return 'bg-tertiary-container text-on-tertiary-container';
    case 'amber':
      return 'bg-warning-container text-on-warning-container';
    case 'neutral':
    default:
      return 'bg-surface-container text-on-surface';
  }
}

export function MemberAvatar({
  name,
  tone,
  size = 'md',
  bordered = false,
}: {
  name: string;
  tone: MemberRecord['avatarTone'];
  size?: 'xs' | 'sm' | 'md' | 'lg';
  bordered?: boolean;
}) {
  const sizeClass =
    size === 'xs'
      ? 'w-5 h-5 text-[10px]'
      : size === 'sm'
        ? 'w-7 h-7 text-[11px]'
        : size === 'lg'
          ? 'w-12 h-12 text-[17px]'
          : 'w-10 h-10 text-[14px]';

  const borderClass = bordered ? 'ring-2 ring-surface-container-lowest' : '';
  const initial = (name.trim()[0] || '?').toUpperCase();

  return (
    <span
      className={`${sizeClass} ${getAvatarToneClasses(tone)} ${borderClass} rounded-full inline-flex items-center justify-center font-label font-semibold shrink-0 select-none transition-transform duration-150`}
      title={name}
    >
      {initial}
    </span>
  );
}

export function CategoryIcon({
  category,
  className = 'w-5 h-5',
}: {
  category: ExpenseCategory;
  className?: string;
}) {
  switch (category) {
    case 'Stay':
      return <Home className={className} aria-hidden="true" />;
    case 'Transport':
      return <Car className={className} aria-hidden="true" />;
    case 'Activities':
      return <Ticket className={className} aria-hidden="true" />;
    case 'Food':
      return <UtensilsCrossed className={className} aria-hidden="true" />;
    case 'Drinks':
      return <Wine className={className} aria-hidden="true" />;
    case 'Other':
    default:
      return <Receipt className={className} aria-hidden="true" />;
  }
}

export function TripIcon({
  icon,
  className = 'w-5 h-5',
}: {
  icon: TripRecord['icon'];
  className?: string;
}) {
  switch (icon) {
    case 'coffee':
      return <Coffee className={className} aria-hidden="true" />;
    case 'beach':
      return <Umbrella className={className} aria-hidden="true" />;
    case 'compass':
      return <Compass className={className} aria-hidden="true" />;
    case 'landscape':
    default:
      return <Mountain className={className} aria-hidden="true" />;
  }
}

export function getCategoryBarColor(category: ExpenseCategory): string {
  switch (category) {
    case 'Stay':
      return 'bg-primary';
    case 'Activities':
      return 'bg-emerald-500';
    case 'Food':
      return 'bg-teal-600';
    case 'Transport':
      return 'bg-slate-500';
    case 'Drinks':
      return 'bg-warning';
    case 'Other':
    default:
      return 'bg-outline';
  }
}

export function ToastBanner({
  message,
  tone = 'dark',
  actionLabel,
  onAction,
}: {
  message: string | null;
  tone?: 'dark' | 'error' | 'success';
  actionLabel?: string;
  onAction?: () => void;
}) {
  if (!message) return null;
  const bg =
    tone === 'error'
      ? 'bg-error text-on-error'
      : tone === 'success'
        ? 'bg-secondary text-on-secondary'
        : 'bg-inverse-surface text-inverse-on-surface';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 w-full max-w-sm pointer-events-none"
    >
      <div
        className={`${bg} ts-toast-in pointer-events-auto rounded-2xl px-4 py-3 shadow-[var(--shadow-floating)] flex items-center justify-between gap-3 text-[13px] font-label`}
      >
        <span className="break-words min-w-0">{message}</span>
        {actionLabel && onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="underline font-semibold shrink-0 hover:opacity-80 cursor-pointer ts-btn"
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
