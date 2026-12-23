import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import clsx from 'clsx';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { ApiError } from '@/api/client';
import { useAuthStore } from '@/store/useAuthStore';
import { NeuralBackground } from './NeuralBackground';
import { TraceFlow } from './TraceFlow';
import { TypingHeadline } from './TypingHeadline';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REMEMBER_KEY = 'tracelens:lastEmail';

type Stage = 'idle' | 'submitting' | 'success';

const readLastEmail = () => {
  try {
    return window.localStorage.getItem(REMEMBER_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Icon-led input with a label, inline error and focus glow. */
type FieldProps = {
  id: string;
  label: string;
  icon: typeof Mail;
  error?: string;
  trailing?: ReactNode;
} & InputHTMLAttributes<HTMLInputElement>;

const Field = forwardRef<HTMLInputElement, FieldProps>(({ id, label, icon: Icon, error, trailing, ...input }, ref) => (
  <div>
    <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-slate-300">
      {label}
    </label>
    <div
      className={clsx(
        'group relative flex items-center rounded-xl border bg-slate-950/60 transition',
        'focus-within:shadow-[0_0_0_4px_rgba(56,189,248,0.12)]',
        error
          ? 'border-rose-500/70 focus-within:border-rose-400'
          : 'border-slate-700/80 hover:border-slate-600 focus-within:border-sky-400/80',
      )}
    >
      <Icon
        className={clsx(
          'pointer-events-none absolute left-3.5 h-[18px] w-[18px] transition-colors',
          error ? 'text-rose-400' : 'text-slate-500 group-focus-within:text-sky-300',
        )}
        aria-hidden
      />
      <input
        ref={ref}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="w-full rounded-xl bg-transparent py-3 pl-11 pr-11 text-[15px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
        {...input}
      />
      {trailing && <div className="absolute right-2">{trailing}</div>}
    </div>
    {error && (
      <p id={`${id}-error`} className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-rose-300">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden />
        {error}
      </p>
    )}
  </div>
));
Field.displayName = 'Field';

const LoginForm = () => {
  const login = useAuthStore((s) => s.login);
  const enter = useAuthStore((s) => s.enter);
  const notice = useAuthStore((s) => s.notice);

  const [email, setEmail] = useState(readLastEmail);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Returning users land straight in the password field.
    (email ? passwordRef : emailRef).current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The form re-mounts to replay the shake, so focus is restored after that render.
  useEffect(() => {
    if (shakeKey === 0) return;
    const emailBad = !EMAIL_RE.test(email.trim());
    (emailBad ? emailRef : passwordRef).current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shakeKey]);

  const emailError =
    touched.email && !email.trim()
      ? 'Enter your email address.'
      : touched.email && !EMAIL_RE.test(email.trim())
        ? 'That does not look like an email address.'
        : undefined;
  const passwordError = touched.password && !password ? 'Enter your password.' : undefined;

  const trackCaps = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(event.getModifierState?.('CapsLock') ?? false);
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched({ email: true, password: true });
    setError(null);
    if (!EMAIL_RE.test(email.trim()) || !password) {
      setShakeKey((k) => k + 1);
      return;
    }

    setStage('submitting');
    try {
      const user = await login(email.trim(), password, remember);
      try {
        if (remember) window.localStorage.setItem(REMEMBER_KEY, email.trim());
        else window.localStorage.removeItem(REMEMBER_KEY);
      } catch {
        /* storage unavailable — only the email prefill is lost */
      }
      setStage('success');
      // Let the success state register before the app takes over.
      window.setTimeout(() => enter(user), 650);
    } catch (err) {
      setStage('idle');
      setPassword('');
      setError(
        err instanceof ApiError
          ? err.status === 0
            ? 'Cannot reach the TraceLens server. Check that the backend is running.'
            : err.message
          : 'Something went wrong. Please try again.',
      );
      setShakeKey((k) => k + 1);
    }
  };

  const busy = stage !== 'idle';

  return (
    <form
      key={shakeKey}
      onSubmit={onSubmit}
      noValidate
      className={clsx(
        'relative w-full max-w-[430px] rounded-3xl border border-white/10 bg-slate-900/55 p-7 shadow-2xl',
        'shadow-sky-950/40 backdrop-blur-xl sm:p-9',
        shakeKey > 0 ? 'motion-safe:animate-shake' : 'motion-safe:animate-rise-in',
      )}
      aria-labelledby="signin-title"
    >
      {/* Hairline gradient border glow. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 rounded-3xl bg-gradient-to-br from-sky-500/20 via-transparent to-fuchsia-500/20 blur-2xl"
      />

      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-400 shadow-lg shadow-indigo-900/40">
          <KeyRound className="h-5 w-5 text-slate-950" aria-hidden />
        </span>
        <div>
          <h2 id="signin-title" className="text-[22px] font-semibold tracking-tight text-white">
            Welcome back
          </h2>
          <p className="text-[13.5px] text-slate-400">Sign in to continue to TraceLens.</p>
        </div>
      </div>

      {notice && !error && (
        <p className="mt-6 flex items-start gap-2 rounded-xl border border-sky-400/30 bg-sky-400/10 px-3 py-2.5 text-[13px] text-sky-100">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mt-6 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-[13px] text-rose-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      <div className="mt-6 space-y-4">
        <Field
          ref={emailRef}
          id="email"
          label="Email"
          icon={Mail}
          type="email"
          inputMode="email"
          autoComplete="username"
          placeholder="you@company.com"
          value={email}
          disabled={busy}
          error={emailError}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, email: true }))}
        />

        <div>
          <Field
            ref={passwordRef}
            id="password"
            label="Password"
            icon={Lock}
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            disabled={busy}
            error={passwordError}
            onChange={(e) => setPassword(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, password: true }))}
            onKeyDown={trackCaps}
            onKeyUp={trackCaps}
            trailing={
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white/5 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            }
          />
          {capsLock && (
            <p className="mt-1.5 text-[12.5px] text-amber-300" role="status">
              Caps Lock is on.
            </p>
          )}
        </div>

        <label className="flex cursor-pointer select-none items-center gap-2.5 text-[13.5px] text-slate-300">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            disabled={busy}
            className="peer sr-only"
          />
          <span
            className="grid h-[18px] w-[18px] place-items-center rounded-md border border-slate-600 bg-slate-950/60 transition
              peer-checked:border-sky-400 peer-checked:bg-sky-400 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400/60"
            aria-hidden
          >
            <Check className={clsx('h-3 w-3 text-slate-950 transition', remember ? 'scale-100' : 'scale-0')} />
          </span>
          Keep me signed in for 7 days
        </label>
      </div>

      <button
        type="submit"
        disabled={busy}
        className={clsx(
          'group relative mt-7 flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl py-3 text-[15px] font-semibold',
          'text-slate-950 shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900',
          stage === 'success'
            ? 'bg-emerald-400 shadow-emerald-900/40'
            : 'bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-400 shadow-indigo-900/40 hover:brightness-110 disabled:cursor-wait',
        )}
      >
        {/* A sheen that sweeps across on hover. */}
        <span
          aria-hidden
          className="absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-white/30 opacity-0 transition-all duration-700 group-hover:left-[120%] group-hover:opacity-100"
        />
        {stage === 'submitting' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {stage === 'success' && <Check className="h-4 w-4" aria-hidden />}
        <span>{stage === 'submitting' ? 'Signing in…' : stage === 'success' ? 'Welcome to TraceLens' : 'Sign in'}</span>
        {stage === 'idle' && (
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        )}
      </button>

      <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-[12px] text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400/80" aria-hidden />
        Access is for authorised users. Ask your administrator for an account.
      </p>
    </form>
  );
};

/** The sign-in screen: an animated AI hero on the left, the form on the right. */
export const LoginPage = () => {
  const [feature, setFeature] = useState(0);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Sign in · TraceLens';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    // The `dark` class pins the dark tokens here, whatever theme the app uses.
    <div className="dark relative min-h-[100dvh] overflow-hidden bg-[#050811] text-slate-100">
      <NeuralBackground className="absolute inset-0 h-full w-full" />

      {/* Soft aurora glows drifting behind everything. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-[10%] -top-[20%] h-[55vmax] w-[55vmax] rounded-full bg-sky-500/15 blur-[120px] motion-safe:animate-drift" />
        <div
          className="absolute -bottom-[25%] right-[-10%] h-[50vmax] w-[50vmax] rounded-full bg-fuchsia-500/12 blur-[120px] motion-safe:animate-drift"
          style={{ animationDelay: '-8s' }}
        />
        <div
          className="absolute left-[35%] top-[30%] h-[30vmax] w-[30vmax] rounded-full bg-indigo-500/10 blur-[110px] motion-safe:animate-drift"
          style={{ animationDelay: '-15s' }}
        />
        {/* Fine grid, fading out towards the edges. */}
        <div className="absolute inset-0 bg-[linear-gradient(rgba(148,163,184,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.05)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      </div>

      <div className="relative mx-auto grid min-h-[100dvh] max-w-[1400px] grid-cols-1 lg:grid-cols-[1.15fr_1fr]">
        <section className="flex flex-col justify-between gap-10 px-6 pb-4 pt-8 sm:px-10 lg:px-14 lg:py-12">
          <div className="flex items-center gap-3 motion-safe:animate-rise-in">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/5 backdrop-blur">
              <Workflow className="h-5 w-5 text-sky-300" aria-hidden />
            </span>
            <span className="text-lg font-semibold tracking-tight">TraceLens</span>
            <span className="hidden items-center gap-1 rounded-full border border-violet-400/30 bg-violet-400/10 px-2.5 py-0.5 text-[11.5px] font-medium text-violet-200 sm:inline-flex">
              <Sparkles className="h-3 w-3" aria-hidden />
              AI request tracing
            </span>
          </div>

          <div className="max-w-[640px]">
            <TypingHeadline onFeature={setFeature} />
            <div className="hidden sm:block">
              <TraceFlow feature={feature} />
            </div>
          </div>

          <p className="hidden text-[12.5px] text-slate-500 lg:block">
            Read-only insight into the AI Assistant — AGW · AGS · Guardrail · AOS · MCP · LLM · CAS.
          </p>
        </section>

        <section className="flex items-start justify-center px-5 pb-12 sm:px-8 lg:items-center lg:py-12">
          <LoginForm />
        </section>
      </div>
    </div>
  );
};
