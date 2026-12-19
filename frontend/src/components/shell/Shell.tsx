'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import {
  Bell, ChevronsLeft, Command, Focus, LogOut, Maximize, Minimize, Search, ShieldCheck, User,
  WifiOff, Moon, Sun, Keyboard,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/brand';
import { IconButton, Kbd, SourceBadge, Tooltip } from '@/components/ui/primitives';
import { startEngine, endSession } from '@/lib/realtime';
import { useData, useSettings, useUi } from '@/lib/store';
import { useNow } from '@/lib/hooks';
import { MonitorButton } from './MonitorControl';
import { NAV } from './nav';

export function Sidebar() {
  const path = usePathname();
  const { sidebarCollapsed: collapsed, set } = useUi();
  const unread = useData((s) => s.notifications.filter((n) => !n.read).length);
  const openAnoms = useData((s) => s.anomalies.filter((a) => a.status === 'open').length);
  return (
    <motion.aside
      animate={{ width: collapsed ? 72 : 248 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
      className="sticky top-0 z-30 hidden h-screen shrink-0 flex-col border-r border-line/10 bg-bg2/70 backdrop-blur-xl md:flex"
    >
      <div className="flex h-16 items-center gap-2.5 px-5">
        <Link href="/" className="flex items-center gap-2.5" aria-label="NIDS landing page">
          <Logo />
          <AnimatePresence>{!collapsed && (
            <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} className="whitespace-nowrap font-display text-[15px] font-medium tracking-tight">
              <span className="block text-[17px] font-semibold leading-tight tracking-wide">NIDS</span><span className="block text-[9.5px] font-normal leading-tight tracking-normal text-muted">Network Intrusion Detection System</span>
            </motion.span>)}
          </AnimatePresence>
        </Link>
      </div>
      <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-3 py-2">
        {NAV.map((item) => {
          const active = path === item.href || path.startsWith(item.href + '/');
          const badge = item.href === '/notifications' ? unread : item.href === '/anomalies' ? openAnoms : 0;
          const link = (
            <Link key={item.href} href={item.href} aria-current={active ? 'page' : undefined}
              className={clsx('relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-200', active ? 'text-fg' : 'text-muted hover:bg-line/5 hover:text-fg')}>
              {active && <motion.span layoutId="nav-indicator" className="absolute inset-0 rounded-xl border border-accent/25 bg-accent/[0.08]" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
              {active && <motion.span layoutId="nav-bar" className="absolute -left-3 top-2 h-6 w-[3px] rounded-r bg-accent" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
              <item.icon size={18} className="relative shrink-0" aria-hidden />
              {!collapsed && <span className="relative truncate">{item.label}</span>}
              {badge > 0 && (
                <motion.span key={badge} initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 18 }}
                  className={clsx('relative ml-auto rounded-full bg-crit/90 px-1.5 font-mono text-[10px] leading-4 text-white', collapsed && 'absolute right-1 top-1 ml-0')}>
                  {badge > 99 ? '99+' : badge}
                </motion.span>
              )}
            </Link>
          );
          return collapsed ? <Tooltip key={item.href} label={item.label} side="bottom">{link}</Tooltip> : link;
        })}
      </nav>
      <div className="border-t border-line/10 p-3">
        <button onClick={() => set({ sidebarCollapsed: !collapsed })} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-9 w-full items-center gap-3 rounded-xl px-3 text-sm text-muted hover:bg-line/5 hover:text-fg">
          <ChevronsLeft size={18} className={clsx('transition-transform duration-300', collapsed && 'rotate-180')} />
          {!collapsed && 'Collapse'}
        </button>
      </div>
    </motion.aside>
  );
}

function Clock() {
  const now = useNow(1000);
  if (!now) return <div className="hidden w-16 xl:block" aria-hidden />;
  const d = new Date(now);
  return (
    <div className="hidden text-right font-mono text-[11px] leading-tight text-muted xl:block" aria-label="Current date and time">
      <div className="text-fg">{d.toLocaleTimeString([], { hour12: false })}</div>
      <div>{d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })}</div>
    </div>
  );
}

function Health() {
  const m = useData((s) => s.metrics[s.metrics.length - 1]);
  const connection = useData((s) => s.connection);
  const h = m?.health ?? null;
  const tone = h == null ? 'text-muted' : h >= 85 ? 'text-ok' : h >= 60 ? 'text-warn' : 'text-crit';
  const conn = { online: ['bg-ok', 'Connected'], connecting: ['bg-warn', 'Connecting'], reconnecting: ['bg-warn', 'Reconnecting'], offline: ['bg-crit', 'Offline'], idle: ['bg-muted', 'Idle'] }[connection];
  return (
    <div className="hidden items-center gap-4 lg:flex">
      <Tooltip label="Event stream connection" side="bottom">
        <span className="flex items-center gap-2 text-xs text-muted"><span className={clsx('h-1.5 w-1.5 rounded-full', conn[0], connection === 'online' && 'animate-pulse')} />{conn[1]}</span>
      </Tooltip>
      <Tooltip label="Network health: open alerts and offline devices" side="bottom">
        <span className="flex items-center gap-1.5 text-xs text-muted"><ShieldCheck size={14} className={tone} />Health <span className={clsx('num', tone)}>{h == null ? '—' : `${Math.round(h)}%`}</span></span>
      </Tooltip>
    </div>
  );
}

function ProfileMenu() {
  const [open, setOpen] = useState(false);
  const user = useUi((s) => s.user);
  const router = useRouter();
  const signOut = () => {
    endSession();
    router.push('/login');
  };
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu" aria-label="User menu"
        className="flex items-center gap-2 rounded-xl border border-line/10 py-1 pl-1 pr-2.5 hover:border-line/25">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-accent/80 to-accent2/80 text-[11px] font-semibold text-bg">
          {(user?.name ?? 'Local analyst').split(' ').map((p) => p[0]).join('').slice(0, 2)}
        </span>
        <span className="hidden text-left text-xs leading-tight sm:block"><span className="block text-fg">{user?.name ?? 'Local analyst'}</span><span className="text-muted">{user?.demo === false ? 'Analyst' : 'Local session'}</span></span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}
            className="glass absolute right-0 top-12 z-50 w-56 rounded-xl p-1.5 text-sm" onMouseLeave={() => setOpen(false)}>
            <div className="px-3 py-2 text-xs text-muted">{user?.email ?? 'Not signed in'}</div>
            <Link role="menuitem" href="/settings" className="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-line/10" onClick={() => setOpen(false)}><User size={14} /> Preferences</Link>
            <button role="menuitem" onClick={() => { useUi.getState().set({ shortcutsOpen: true }); setOpen(false); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 hover:bg-line/10"><Keyboard size={14} /> Keyboard shortcuts</button>
            <button role="menuitem" onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-crit hover:bg-crit/10"><LogOut size={14} /> {user ? 'Sign out' : 'Sign in'}</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Topbar() {
  const ui = useUi();
  const settings = useSettings();
  const unread = useData((s) => s.notifications.filter((n) => !n.read).length);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleSoc = async () => {
    const next = !ui.socMode;
    ui.set({ socMode: next, sidebarCollapsed: next });
    try { if (next && !document.fullscreenElement) await document.documentElement.requestFullscreen(); else if (!next && document.fullscreenElement) await document.exitFullscreen(); } catch { /* not allowed */ }
  };
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line/10 bg-bg/70 px-4 backdrop-blur-xl md:px-6">
      <div className="md:hidden"><Logo /></div>
      <button onClick={() => ui.set({ paletteOpen: true })}
        className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line/10 bg-bg2/60 px-3 text-left text-sm text-muted transition hover:border-line/25 md:max-w-md" aria-label="Search and commands">
        <Search size={15} /> <span className="truncate">Search devices, anomalies, pages…</span>
        <span className="ml-auto hidden gap-1 sm:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
      </button>
      <div className="ml-auto flex items-center gap-2 md:gap-3">
        <MonitorButton />
        <SourceBadge className="hidden sm:inline-flex" />
        <label className="sr-only" htmlFor="env">Environment</label>
        <select id="env" value={settings.environment} onChange={(e) => settings.set({ environment: e.target.value as typeof settings.environment })}
          className="hidden h-8 rounded-lg border border-line/10 bg-bg2/60 px-2 font-mono text-[11px] uppercase tracking-wider text-muted outline-none hover:border-line/25 lg:block">
          <option value="production">Production</option><option value="staging">Staging</option><option value="lab">Lab</option>
        </select>
        <Health />
        <Clock />
        <IconButton label={settings.theme === 'light' ? 'Dark mode' : 'Light mode'} onClick={() => settings.set({ theme: settings.theme === 'light' ? 'dark' : 'light' })}>
          {settings.theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
        </IconButton>
        <IconButton label="Focus mode (F)" active={ui.focusMode} onClick={() => ui.set({ focusMode: !ui.focusMode })}><Focus size={16} /></IconButton>
        <IconButton label="SOC wall mode" active={ui.socMode} onClick={toggleSoc}>{fs ? <Minimize size={16} /> : <Maximize size={16} />}</IconButton>
        <div className="relative">
          <IconButton label="Notifications" onClick={() => ui.set({ notificationsOpen: true })}><Bell size={16} /></IconButton>
          <AnimatePresence>
            {unread > 0 && (
              <motion.span key={unread} initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 600, damping: 15 }}
                className="pointer-events-none absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-crit px-1 font-mono text-[9px] text-white">
                {unread > 9 ? '9+' : unread}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <ProfileMenu />
      </div>
    </header>
  );
}

export function MobileNav() {
  const path = usePathname();
  const items = NAV.slice(0, 5);
  return (
    <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-line/10 bg-bg/90 py-1.5 backdrop-blur-xl md:hidden">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={path === i.href ? 'page' : undefined}
          className={clsx('flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[10px]', path === i.href ? 'text-accent' : 'text-muted')}>
          <i.icon size={18} aria-hidden /> {i.label.split(' ')[0]}
        </Link>
      ))}
      <button onClick={() => useUi.getState().set({ paletteOpen: true })} className="flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] text-muted"><Command size={18} /> More</button>
    </nav>
  );
}

export function ConnectionBanner() {
  const { connection, error, source } = useData();
  if (connection !== 'offline') return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-b border-crit/30 bg-crit/10 px-6 py-2 text-sm">
      <WifiOff size={16} className="text-crit" />
      <span>{error ?? 'Connection lost.'} {source === 'backend' && 'Showing the last received data.'}</span>
      <button className="btn-ghost ml-auto py-1" onClick={() => startEngine('backend')}>Retry backend</button>
      <button className="btn-ghost py-1" onClick={() => startEngine('local')}>Use browser simulation</button>
    </div>
  );
}
