import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  AuthRequestError,
  getActiveLoginLockoutSeconds,
} from '../services/authService';
import {
  evaluatePasswordStrength,
  formatCountdown,
  validateEmail,
} from '../shared/authSecurity';

interface AuthModalProps {
  initialTab?: 'login' | 'register';
  initialMessage?: string | null;
  onClose: () => void;
  onSignIn: (params: { email: string; password: string; honeypot: string }) => Promise<void>;
  onRegister: (params: {
    displayName: string;
    email: string;
    password: string;
    honeypot: string;
  }) => Promise<void>;
}

export function AuthModal({
  initialTab = 'login',
  initialMessage = null,
  onClose,
  onSignIn,
  onRegister,
}: AuthModalProps) {
  const [tab, setTab] = useState<'login' | 'register'>(initialTab);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [honeypot, setHoneypot] = useState('');

  const [error, setError] = useState<string | null>(initialMessage);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const strength = useMemo(
    () => evaluatePasswordStrength(password, email),
    [password, email]
  );

  // Sync live lockout countdown timer
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const id = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [lockoutSeconds]);

  // Allow dismissing modal with Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, submitting]);

  // Check if the entered email is currently locked out locally
  useEffect(() => {
    if (tab !== 'login') return;
    const trimmed = email.trim();
    if (!trimmed.includes('@')) return;
    let cancelled = false;
    void getActiveLoginLockoutSeconds(trimmed).then((secs) => {
      if (!cancelled && secs > 0) setLockoutSeconds(secs);
    });
    return () => {
      cancelled = true;
    };
  }, [email, tab]);

  function switchTab(next: 'login' | 'register') {
    setTab(next);
    setError(null);
    setRemainingAttempts(null);
    setPassword('');
    setConfirmPassword('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (lockoutSeconds > 0 || submitting) return;
    setError(null);
    setRemainingAttempts(null);

    if (tab === 'register') {
      if (displayName.trim().length < 2 || displayName.trim().length > 40) {
        setError('Display name must be between 2 and 40 characters.');
        return;
      }
    }

    const emailCheck = validateEmail(email);
    if (!emailCheck.valid) {
      setError(emailCheck.error || 'Enter a valid email address.');
      return;
    }

    if (tab === 'register') {
      if (!strength.isAcceptable) {
        setError(strength.error || 'Please choose a stronger password.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (tab === 'register') {
        await onRegister({
          displayName: displayName.trim(),
          email: emailCheck.email,
          password,
          honeypot,
        });
      } else {
        await onSignIn({
          email: emailCheck.email,
          password,
          honeypot,
        });
      }
      onClose();
    } catch (err) {
      if (err instanceof AuthRequestError) {
        setError(err.message);
        if (typeof err.remainingAttempts === 'number') {
          setRemainingAttempts(err.remainingAttempts);
        }
        if (typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
          setLockoutSeconds(err.retryAfterSeconds);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Authentication failed.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const strengthBarColor =
    strength.score >= 5
      ? 'bg-secondary'
      : strength.score === 4
        ? 'bg-secondary'
        : strength.score === 3
          ? 'bg-warning'
          : 'bg-error';

  const checklist = [
    { ok: strength.checks.minLength, text: '10+ characters' },
    { ok: strength.checks.hasUpper && strength.checks.hasLower, text: 'Upper & lowercase' },
    { ok: strength.checks.hasNumber, text: 'One number' },
    { ok: strength.checks.hasSymbol, text: 'One symbol (!@#$)' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 dark:bg-black/65 backdrop-blur-[4px] flex items-center justify-center p-4 ts-backdrop-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full max-w-md bg-surface-container-lowest rounded-2xl p-6 shadow-[var(--shadow-floating)] flex flex-col gap-4 max-h-[92vh] overflow-y-auto ts-modal-in">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2
              id="auth-dialog-title"
              className="font-headline text-[22px] font-bold text-on-surface"
            >
              {tab === 'login' ? 'Sign In' : 'Create Account'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign-in dialog"
            className="w-9 h-9 rounded-full bg-surface-container-low text-on-surface flex items-center justify-center hover:bg-surface-container cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Segmented Pill Toggle */}
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="grid grid-cols-2 bg-surface-container-low p-1 rounded-full gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'login'}
            onClick={() => switchTab('login')}
            className={`py-2 px-3 rounded-full font-label text-[13px] ts-btn cursor-pointer ${
              tab === 'login'
                ? 'bg-primary text-on-primary shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'register'}
            onClick={() => switchTab('register')}
            className={`py-2 px-3 rounded-full font-label text-[13px] ts-btn cursor-pointer ${
              tab === 'register'
                ? 'bg-primary text-on-primary shadow-sm'
                : 'text-on-surface-variant hover:text-on-surface'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Lockout Countdown Banner */}
        {lockoutSeconds > 0 && (
          <div
            role="alert"
            className="flex items-center gap-2.5 bg-error-container text-on-error-container rounded-lg px-3.5 py-2.5 text-[12px] font-label"
          >
            <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Too many attempts. Locked for{' '}
              <span className="font-mono tabular-nums font-bold">
                {formatCountdown(lockoutSeconds)}
              </span>
              .
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
          {/* Off-screen honeypot input for automated bot filtering */}
          <div className="sr-only" aria-hidden="true">
            <label>
              Leave blank
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </label>
          </div>

          {tab === 'register' && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-[12px] text-on-surface">Display Name</span>
              <input
                type="text"
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Suraj"
                maxLength={40}
                disabled={lockoutSeconds > 0}
                className="w-full bg-surface-container-low border-0 rounded-md px-3.5 py-2.5 text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none disabled:opacity-60"
              />
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-label text-[12px] text-on-surface">Email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              maxLength={254}
              disabled={lockoutSeconds > 0}
              className="w-full bg-surface-container-low border-0 rounded-md px-3.5 py-2.5 text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none disabled:opacity-60"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-[12px] text-on-surface">Password</span>
            <div className="relative flex items-center">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={tab === 'register' ? 'At least 10 characters' : 'Enter password'}
                maxLength={128}
                disabled={lockoutSeconds > 0}
                className="w-full bg-surface-container-low border-0 rounded-md pl-3.5 pr-11 py-2.5 text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 w-8 h-8 rounded-full text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </label>

          {/* Live Password Strength Meter & Rules (Create Account) */}
          {tab === 'register' && password.length > 0 && (
            <div className="bg-surface-container-low rounded-xl p-3 flex flex-col gap-2 ts-panel-reveal">
              <div className="flex items-center justify-between text-[11px] font-label">
                <span className="text-on-surface-variant">Password strength</span>
                <span
                  className={
                    strength.isAcceptable
                      ? 'text-secondary'
                      : strength.score >= 3
                        ? 'text-warning'
                        : 'text-error'
                  }
                >
                  {strength.label}
                </span>
              </div>
              <div className="w-full h-1.5 bg-surface-container rounded-full overflow-hidden">
                <div
                  className={`h-full ${strengthBarColor} transition-all duration-200`}
                  style={{ width: `${Math.max(12, (strength.score / 5) * 100)}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                {checklist.map((item) => (
                  <span
                    key={item.text}
                    className={`inline-flex items-center gap-1 text-[11px] ${
                      item.ok ? 'text-secondary font-medium' : 'text-on-surface-variant'
                    }`}
                  >
                    <Check
                      className={`w-3 h-3 shrink-0 ${item.ok ? 'opacity-100' : 'opacity-30'}`}
                      aria-hidden="true"
                    />
                    <span>{item.text}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {tab === 'register' && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-[12px] text-on-surface">Confirm Password</span>
              <div className="relative flex items-center">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  maxLength={128}
                  className="w-full bg-surface-container-low border-0 rounded-md pl-3.5 pr-11 py-2.5 text-[14px] text-on-surface placeholder:text-outline focus:ring-2 focus:ring-primary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
                  className="absolute right-2 w-8 h-8 rounded-full text-on-surface-variant hover:text-on-surface flex items-center justify-center cursor-pointer"
                >
                  {showConfirm ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </label>
          )}

          {error && (
            <div className="bg-error-container/75 text-on-error-container rounded-md px-3 py-2 text-[12px] font-label flex flex-col gap-0.5">
              <span>{error}</span>
              {remainingAttempts !== null && remainingAttempts > 0 && (
                <span className="font-normal">
                  {remainingAttempts} {remainingAttempts === 1 ? 'attempt' : 'attempts'} remaining before 15-minute lockout.
                </span>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || lockoutSeconds > 0}
            className="w-full bg-primary text-on-primary py-3 rounded-full font-label text-[14px] hover:bg-tertiary disabled:opacity-50 ts-btn shadow-sm cursor-pointer"
          >
            {submitting
              ? tab === 'login'
                ? 'Signing In...'
                : 'Creating Account...'
              : tab === 'login'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </form>

        <div className="flex items-center gap-2 pt-2 border-t border-outline-variant/60 text-[11px] text-on-surface-variant">
          <ShieldCheck className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
          <span>
            Protected with strong password checks and 5-attempt lockout.
          </span>
        </div>
      </div>
    </div>
  );
}
