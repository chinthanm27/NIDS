'use client';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Wordmark } from '@/components/brand';
import { Segmented } from '@/components/ui/primitives';
import { api, type Health } from '@/lib/api';
import { useGraphicsTier, useReducedMotion } from '@/lib/hooks';
import { endSession } from '@/lib/realtime';
import { useSettings, useUi } from '@/lib/store';

const OrbGlobe = dynamic(() => import('@/three/OrbGlobe'), { ssr: false });
type Mode = 'in' | 'up';

/** Only same-site paths are accepted as a return target. */
function nextPath() {
  const n = new URLSearchParams(window.location.search).get('next') ?? '';
  return /^\/[a-z]+$/.test(n) && n !== '/login' ? n : '/dashboard';
}

export default function Login() {
  const router = useRouter();
  const setUi = useUi((s) => s.set);
  const tier = useGraphicsTier();
  const reduced = useReducedMotion();
  const apiUrl = useSettings((s) => s.apiUrl);
  const [mode, setMode] = useState<Mode>('in');
  const [health, setHealth] = useState<Health | null | 'down'>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    router.prefetch('/dashboard');
    api.health().then((h) => {
      if (!alive) return;
      setHealth(h);
      if (!h.hasUsers && h.signupOpen && h.mode === 'live') setMode('up'); // first run: nobody can sign in yet
    }).catch(() => alive && setHealth('down'));
    return () => { alive = false; };
  }, [router, apiUrl]);

  const enter = (user: { name: string; email: string; demo: boolean }, token?: string) => {
    const target = nextPath();
    endSession(); // start clean: replays the entrance and reconnects with the new credentials
    try {
      sessionStorage.setItem('ns-user', JSON.stringify(user));
      if (token) sessionStorage.setItem('ns-token', token);
    } catch { /* storage blocked: session-only */ }
    setUi({ user });
    router.push(target);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'up' && !name.trim()) return setError('Enter a username.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (mode === 'up' && password.length < 8) return setError('Use at least 8 characters for your password.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      const res = mode === 'up' ? await api.register(name.trim(), email.trim(), password) : await api.login(email.trim(), password);
      enter({ name: res.user.name, email: res.user.email, demo: false }, res.token);
    } catch (err) {
      const msg = (err as Error).message;
      setError(/^\d{3} /.test(msg) ? msg.slice(4) : 'The NIDS API is not reachable. Start it with start-live.cmd, then try again.');
      setBusy(false);
    }
  };

  const signupOpen = health !== null && health !== 'down' && health.signupOpen;
  const up = mode === 'up';

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden bg-[#05070B] px-4 py-4">
      <div className="absolute inset-0 grid-bg opacity-40" />
      {tier !== 'none' && <div className="fixed inset-0"><OrbGlobe tier={tier} warp={false} reduced={reduced} distance={2.7} /></div>}
      <section className="relative w-full max-w-md rounded-3xl border border-line/15 bg-bg/90 p-6 text-fg shadow-2xl sm:px-8">
        <Link href="/" aria-label="Back to landing page" className="mb-4 inline-block"><Wordmark /></Link>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
          <h1 className="font-display text-3xl tracking-tight">{up ? 'Create your account' : 'Sign in'}</h1>
          <p className="mt-2 text-sm text-muted">{up ? (health !== null && health !== 'down' && health.onlineAccounts ? 'Your username, email and protected password are stored online. Your network data stays on this computer.' : 'Stored only on this NIDS installation.') : 'Access the security operations console.'}</p>
          {signupOpen && (
            <div className="mt-4"><Segmented label="Account action" value={mode} onChange={(m) => { setMode(m as Mode); setError(null); }}
              options={[{ value: 'in', label: 'Sign in' }, { value: 'up', label: 'Create account' }]} /></div>
          )}
          <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
            <AnimatePresence initial={false}>
              {up && (
                <motion.div key="name" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
                  <label htmlFor="name" className="mb-1.5 block text-sm">Username</label>
                  <input id="name" autoComplete="nickname" maxLength={80} className="input py-2" value={name} onChange={(e) => setName(e.target.value)} />
                </motion.div>
              )}
            </AnimatePresence>
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm">Email</label>
              <input id="email" type="email" autoComplete="username" className="input py-2" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm">Password</label>
              <div className="relative">
                <input id="password" type={show ? 'text' : 'password'} autoComplete={up ? 'new-password' : 'current-password'} className="input py-2 pr-10"
                  aria-describedby={up ? 'pw-hint' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted hover:text-fg" aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </div>
              {up && <p id="pw-hint" className="mt-1.5 text-xs text-muted">At least 8 characters.</p>}
            </div>
            {error && <p role="alert" className="text-sm text-crit">{error}</p>}
            <button className="btn-primary w-full py-2.5" disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" aria-label="Working" /> : <>{up ? 'Create account' : 'Sign in'} <ArrowRight size={15} /></>}
            </button>
          </form>
          {health === 'down' && <p role="status" className="mt-6 text-xs text-warn">The NIDS API at {apiUrl} is not running, so accounts are unavailable right now.</p>}
        </motion.div>
      </section>
    </main>
  );
}
