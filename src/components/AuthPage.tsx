import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Anchor, ArrowLeft, ArrowRight, ChevronDown, Compass, Eye, EyeOff, Package, ShieldCheck } from 'lucide-react';
import heroImage from '../assets/images/hero_coastal_vessel_1795769660317.jpg';
import { useAuth } from '../context/AuthContext';
import { googleSignInAvailable } from '../lib/firebase';
import type { UserRole } from '../shared/types';
import { SiteBrand } from './SiteBrand';

const demoAccounts = [
  { role: 'cargo_owner', label: 'Cargo owner', icon: Package },
  { role: 'vessel_operator', label: 'Vessel operator', icon: Compass },
  { role: 'port_operator', label: 'Port operator', icon: Anchor },
  { role: 'admin', label: 'Administrator', icon: ShieldCheck },
] as const;

type RegistrationRole = Exclude<UserRole, 'admin'>;

const fieldClass = 'w-full min-w-0 rounded-xl border border-harbor/20 bg-white px-3.5 py-3 text-sm text-harbor placeholder:text-harbor/50 focus:border-tide focus:outline-2 focus:outline-tide focus:-outline-offset-1';
const labelClass = 'mb-1.5 block text-sm font-bold text-harbor';

export function AuthPage({ mode, claimLink, switchHref }: {
  mode: 'login' | 'register';
  claimLink?: boolean;
  switchHref?: string;
}) {
  const { login, register, demoLogin, googleLogin, demoAccountsEnabled } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [organization, setOrganization] = useState('');
  const [role, setRole] = useState<RegistrationRole>('cargo_owner');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<'form' | 'google' | UserRole | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isLogin = mode === 'login';

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  async function authenticate(action: NonNullable<typeof pending>, run: () => Promise<unknown>) {
    if (pending) return;
    setError(null);
    setPending(action);
    try {
      await run();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete sign-in. Please try again.');
    } finally {
      setPending(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void authenticate('form', () => isLogin
      ? login(email, password)
      : register({ name, email, password, organization, role })
    );
  }

  return (
    <main className="min-h-screen bg-sail text-harbor lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.04fr)]">
      <aside className="relative isolate m-4 hidden overflow-hidden rounded-[1.75rem] bg-harbor text-white lg:flex lg:min-h-[calc(100vh-2rem)] lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <img src={heroImage} alt="" className="absolute inset-0 -z-20 size-full object-cover object-[39%_center]" />
        <div className="absolute inset-0 -z-10 bg-linear-to-b from-harbor/90 via-harbor/15 to-harbor" />
        <SiteBrand light />
        <div>
          <p className="max-w-[12ch] font-display text-[clamp(2.7rem,4.6vw,4.65rem)] leading-[1.07] font-extrabold tracking-[-0.055em]">
            Your coastal cargo workspace.
          </p>
          <p className="mt-5 max-w-[32ch] text-base leading-relaxed text-white/85">
            Find sailings, manage bookings, and coordinate with coastal ports.
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col px-5 sm:px-10 lg:px-12">
        <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-4 py-5 sm:py-7">
          <a href="#top" className="inline-flex items-center gap-2 rounded-sm text-sm font-bold text-tide hover:underline focus-visible:outline-2 focus-visible:outline-offset-4">
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to home
          </a>
          <div className="lg:hidden"><SiteBrand /></div>
        </header>

        <section className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center pb-10 pt-4 sm:pb-14">
          <div className="rounded-[1.5rem] border border-harbor/10 bg-white p-5 shadow-[0_18px_60px_-36px_#09252c80] sm:p-9">
            <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-extrabold tracking-[-0.055em] focus:outline-none sm:text-[2.625rem]">
              {isLogin ? 'Log in to Sagar Setu' : 'Create your account'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-harbor/75">
              {claimLink ? 'Use the email address the sender entered for this shipment.' : isLogin ? 'Enter your credentials to open your workspace.' : 'Choose the role that matches your work.'}
            </p>

            {error && <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}

            <form onSubmit={handleSubmit} className="mt-6">
              <fieldset disabled={pending !== null} className="min-w-0 space-y-4">
                {!isLogin && (
                  <>
                    <div>
                      <label className={labelClass} htmlFor="auth-name">Full name</label>
                      <input id="auth-name" className={fieldClass} autoComplete="name" required minLength={2} value={name} onChange={(event) => setName(event.target.value)} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="auth-org">Organisation</label>
                      <input id="auth-org" className={fieldClass} autoComplete="organization" required minLength={2} value={organization} onChange={(event) => setOrganization(event.target.value)} />
                    </div>
                    {!claimLink && <div>
                      <label className={labelClass} htmlFor="auth-role">Your role</label>
                      <select id="auth-role" className={fieldClass} value={role} onChange={(event) => setRole(event.target.value as RegistrationRole)}>
                        <option value="cargo_owner">Cargo owner</option>
                        <option value="vessel_operator">Vessel operator</option>
                        <option value="port_operator">Port operator</option>
                      </select>
                    </div>}
                  </>
                )}

                <div>
                  <label className={labelClass} htmlFor="auth-email">Email address</label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete={isLogin ? 'username' : 'email'}
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@company.in"
                    className={fieldClass}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="auth-password">Password</label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isLogin ? 'current-password' : 'new-password'}
                      required
                      minLength={isLogin ? undefined : 6}
                      aria-describedby={isLogin ? undefined : 'password-help'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      className={fieldClass + ' pr-12'}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-1 right-1 grid w-10 cursor-pointer place-items-center rounded-lg text-harbor/75 hover:bg-sail focus-visible:outline-2 focus-visible:outline-tide"
                    >
                      {showPassword ? <EyeOff className="size-[18px]" aria-hidden="true" /> : <Eye className="size-[18px]" aria-hidden="true" />}
                    </button>
                  </div>
                  {!isLogin && <p id="password-help" className="mt-1.5 text-xs text-harbor/75">Use at least six characters.</p>}
                </div>
                <button type="submit" className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-harbor px-4 py-3 text-sm font-extrabold text-white transition-colors hover:bg-tide focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-tide disabled:opacity-60">
                  {pending === 'form' ? (isLogin ? 'Logging in…' : 'Creating account…') : isLogin ? 'Log in' : 'Create account'}
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </fieldset>
            </form>

            {googleSignInAvailable && (
              <>
                <div className="my-4 flex items-center gap-3 text-xs text-harbor/70">
                  <span className="h-px flex-1 bg-harbor/10" /> or <span className="h-px flex-1 bg-harbor/10" />
                </div>
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => void authenticate('google', () => googleLogin(role))}
                  className="w-full cursor-pointer rounded-xl border border-harbor/20 px-4 py-3 text-sm font-bold transition-colors hover:bg-sail focus-visible:outline-2 focus-visible:outline-tide disabled:opacity-60"
                >
                  {pending === 'google' ? 'Connecting to Google…' : 'Continue with Google'}
                </button>
              </>
            )}

            <p className="mt-5 text-center text-sm text-harbor/75">
              {isLogin ? 'New to Sagar Setu?' : 'Already have an account?'}{' '}
              <a href={switchHref ?? (isLogin ? '#create-account' : '#login')} className="font-bold text-tide underline decoration-tide/40 underline-offset-4 hover:decoration-tide">
                {isLogin ? 'Create an account' : 'Log in'}
              </a>
            </p>
          </div>

          {isLogin && demoAccountsEnabled && !claimLink && (
            <details className="group mt-4 rounded-2xl border border-harbor/15 bg-white/70 px-4 sm:px-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-3.5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-tide [&::-webkit-details-marker]:hidden">
                Sign in to a demo account <ChevronDown className="size-4 text-tide transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="grid gap-2 border-t border-harbor/10 py-3 min-[360px]:grid-cols-2">
                {demoAccounts.map(({ role: demoRole, label, icon: Icon }) => (
                  <button
                    key={demoRole}
                    type="button"
                    disabled={pending !== null}
                    onClick={() => void authenticate(demoRole, () => demoLogin(demoRole))}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-harbor/15 bg-white px-2.5 py-2.5 text-left text-xs font-bold hover:bg-sail focus-visible:outline-2 focus-visible:outline-tide disabled:opacity-60"
                  >
                    <Icon className="size-4 shrink-0 text-tide" aria-hidden="true" />
                    {pending === demoRole ? 'Logging in…' : label}
                  </button>
                ))}
              </div>
            </details>
          )}
        </section>
      </div>
    </main>
  );
}
