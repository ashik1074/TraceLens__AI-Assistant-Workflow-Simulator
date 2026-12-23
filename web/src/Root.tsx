import { useEffect } from 'react';
import { Loader2, Workflow } from 'lucide-react';
import { App } from './App';
import { UNAUTHORIZED_EVENT } from './api/client';
import { LoginPage } from './components/auth/LoginPage';
import { useAuthStore } from './store/useAuthStore';

/** Brief branded screen while the saved session is checked. */
const Splash = () => (
  <div className="dark grid min-h-[100dvh] place-items-center bg-[#050811] text-slate-300">
    <div className="flex flex-col items-center gap-3">
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/5">
        <Workflow className="h-6 w-6 text-sky-300" aria-hidden />
      </span>
      <p className="flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Loading TraceLens…
      </p>
    </div>
  </div>
);

/** Shows the sign-in page until there is a valid session, then the app. */
export const Root = () => {
  const status = useAuthStore((s) => s.status);
  const check = useAuthStore((s) => s.check);
  const expire = useAuthStore((s) => s.expire);

  useEffect(() => {
    void check();
  }, [check]);

  // Any data call that comes back "not signed in" ends the session in the UI.
  useEffect(() => {
    const onUnauthorized = () => expire();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [expire]);

  if (status === 'checking') return <Splash />;
  if (status === 'signedOut') return <LoginPage />;
  return (
    <div className="h-full motion-safe:animate-app-enter">
      <App />
    </div>
  );
};
