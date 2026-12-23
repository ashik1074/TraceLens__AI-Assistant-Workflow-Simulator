import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';

const initials = (name: string, email: string) => {
  const parts = (name || email).replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
};

/** Signed-in user: avatar button with a small menu holding Sign out. */
export const UserMenu = () => {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn gap-2 py-1.5 pl-1.5 pr-2"
        aria-haspopup="menu"
        aria-expanded={open}
        title={user.email}
      >
        <span className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-fuchsia-400 text-[10.5px] font-bold text-slate-950">
          {initials(user.name, user.email)}
        </span>
        <span className="hidden max-w-[120px] truncate text-[13px] xl:inline">{user.name}</span>
        <ChevronDown className={clsx('h-3.5 w-3.5 text-ink-faint transition-transform', open && 'rotate-180')} />
      </button>

      <div
        role="menu"
        className={clsx(
          'absolute right-0 top-full z-50 mt-2 w-64 origin-top-right rounded-xl border border-line bg-surface-overlay p-1.5 shadow-xl',
          'transition duration-150 ease-out',
          open ? 'visible scale-100 opacity-100' : 'invisible scale-95 opacity-0',
        )}
      >
        <div className="border-b border-line px-2.5 pb-2.5 pt-1.5">
          <p className="truncate text-[13px] font-semibold text-ink">{user.name}</p>
          <p className="truncate font-mono text-[11.5px] text-ink-muted">{user.email}</p>
          <p className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[rgb(var(--node-success)/0.12)] px-1.5 py-0.5 text-[10.5px] font-medium uppercase tracking-wide text-[rgb(var(--node-success))]">
            <ShieldCheck className="h-3 w-3" />
            {user.role}
          </p>
        </div>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setLeaving(true);
            void logout();
          }}
          disabled={leaving}
          className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-ink transition hover:bg-[rgb(var(--node-error)/0.1)] hover:text-[rgb(var(--node-error))]"
        >
          {leaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
          {leaving ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </div>
  );
};
