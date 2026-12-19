'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { CornerDownLeft, Moon, Pause, Play, Search, Server, ShieldAlert, Sparkles, Focus, Maximize, Keyboard } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SeverityBadge, Kbd, Modal } from '@/components/ui/primitives';
import { useData, useSettings, useUi } from '@/lib/store';
import { NAV } from './nav';

interface Item { id: string; group: string; label: string; hint?: ReactNode; icon: ReactNode; run: () => void }

export function CommandPalette() {
  const { paletteOpen, set, openAnomaly } = useUi();
  const router = useRouter();
  const devices = useData((s) => s.devices);
  const anomalies = useData((s) => s.anomalies);
  const paused = useData((s) => s.paused);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = () => { set({ paletteOpen: false }); setQ(''); setIdx(0); };

  const items = useMemo<Item[]>(() => {
    const lq = q.trim().toLowerCase();
    const match = (s: string) => !lq || s.toLowerCase().includes(lq);
    const nav: Item[] = NAV.filter((n) => match(n.label)).map((n) => ({ id: n.href, group: 'Pages', label: n.label, icon: <n.icon size={15} />, hint: <span className="flex gap-1"><Kbd>G</Kbd><Kbd>{n.key.toUpperCase()}</Kbd></span>, run: () => router.push(n.href) }));
    const actions: Item[] = [
      { id: 'pause', group: 'Actions', label: paused ? 'Resume live stream' : 'Pause live stream', icon: paused ? <Play size={15} /> : <Pause size={15} />, run: () => useData.getState().setPaused(!paused) },
      { id: 'theme', group: 'Actions', label: 'Toggle light / dark theme', icon: <Moon size={15} />, run: () => { const s = useSettings.getState(); s.set({ theme: s.theme === 'light' ? 'dark' : 'light' }); } },
      { id: 'focus', group: 'Actions', label: 'Toggle focus mode', icon: <Focus size={15} />, run: () => set({ focusMode: !useUi.getState().focusMode }) },
      { id: 'soc', group: 'Actions', label: 'Toggle SOC wall mode', icon: <Maximize size={15} />, run: () => set({ socMode: !useUi.getState().socMode, sidebarCollapsed: !useUi.getState().socMode }) },
      { id: 'assistant', group: 'Actions', label: 'Ask the AI assistant', icon: <Sparkles size={15} />, run: () => set({ assistantOpen: true }) },
      { id: 'keys', group: 'Actions', label: 'Show keyboard shortcuts', icon: <Keyboard size={15} />, run: () => set({ shortcutsOpen: true }) },
    ].filter((a) => match(a.label));
    const devs: Item[] = lq ? Object.values(devices).filter((d) => match(`${d.name} ${d.ip} ${d.id} ${d.type}`)).slice(0, 6).map((d) => ({
      id: d.id, group: 'Devices', label: `${d.name}`, hint: <span className="font-mono text-[11px] text-muted">{d.ip}</span>, icon: <Server size={15} />, run: () => router.push(`/explorer?focus=${d.id}`),
    })) : [];
    const anoms: Item[] = anomalies.filter((a) => match(`${a.id} ${a.kind} ${a.deviceName}`)).slice(0, lq ? 6 : 3).map((a) => ({
      id: a.id, group: lq ? 'Anomalies' : 'Recent anomalies', label: `${a.kind} · ${a.deviceName}`, hint: <SeverityBadge severity={a.severity} />, icon: <ShieldAlert size={15} />, run: () => openAnomaly(a.id),
    }));
    return [...anoms, ...devs, ...nav, ...actions];
  }, [q, devices, anomalies, paused, router, set, openAnomaly]);

  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { if (paletteOpen) setTimeout(() => input.current?.focus(), 30); }, [paletteOpen]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    if (e.key === 'Enter' && items[idx]) { items[idx].run(); close(); }
  };

  let lastGroup = '';
  return (
    <AnimatePresence>
      {paletteOpen && (
        <motion.div className="fixed inset-0 z-[90] flex items-start justify-center p-4 pt-[12vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-bg/60 backdrop-blur-sm" onClick={close} />
          <motion.div role="dialog" aria-modal="true" aria-label="Command palette" initial={{ y: -12, scale: 0.98, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -8, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }} className="glass relative w-full max-w-xl overflow-hidden rounded-2xl">
            <div className="flex items-center gap-3 border-b border-line/10 px-4">
              <Search size={16} className="text-muted" />
              <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search or run a command…"
                role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={items[idx]?.id}
                className="h-14 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted/70" />
              <Kbd>Esc</Kbd>
            </div>
            <ul id="palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
              {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">No results for “{q}”</li>}
              {items.map((it, i) => {
                const header = it.group !== lastGroup ? it.group : null;
                lastGroup = it.group;
                return (
                  <li key={`${it.group}-${it.id}`}>
                    {header && <div className="eyebrow px-3 pb-1 pt-3">{header}</div>}
                    <button id={it.id} role="option" aria-selected={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => { it.run(); close(); }}
                      className={clsx('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm', i === idx ? 'bg-accent/10 text-fg' : 'text-fg/85')}>
                      <span className="text-muted">{it.icon}</span><span className="flex-1 truncate">{it.label}</span>{it.hint}
                      {i === idx && <CornerDownLeft size={13} className="text-muted" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ShortcutsModal() {
  const { shortcutsOpen, set } = useUi();
  const rows: [string, ReactNode][] = [
    ['Command palette', <><Kbd>Ctrl</Kbd> <Kbd>K</Kbd></>],
    ['Go to page', <><Kbd>G</Kbd> then <Kbd>O</Kbd>/<Kbd>M</Kbd>/<Kbd>E</Kbd>/<Kbd>T</Kbd>/<Kbd>A</Kbd>/<Kbd>D</Kbd>/<Kbd>I</Kbd>…</>],
    ['Toggle focus mode', <Kbd>F</Kbd>],
    ['Pause / resume stream', <Kbd>P</Kbd>],
    ['Toggle sidebar', <Kbd>[</Kbd>],
    ['Open AI assistant', <Kbd>/</Kbd>],
    ['Close panel / dialog', <Kbd>Esc</Kbd>],
    ['Show this help', <Kbd>?</Kbd>],
  ];
  return (
    <Modal open={shortcutsOpen} onClose={() => set({ shortcutsOpen: false })} title="Keyboard shortcuts">
      <dl className="divide-y divide-line/10 text-sm">
        {rows.map(([k, v]) => <div key={k} className="flex items-center justify-between py-2.5"><dt className="text-muted">{k}</dt><dd className="flex items-center gap-1">{v}</dd></div>)}
      </dl>
    </Modal>
  );
}
