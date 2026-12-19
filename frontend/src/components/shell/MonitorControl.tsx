'use client';
import clsx from 'clsx';
import { Check, Loader2, Play, Square, X } from 'lucide-react';
import { useEffect } from 'react';
import { Modal } from '@/components/ui/primitives';
import { useMonitor } from '@/lib/monitor';
import { useData, useUi } from '@/lib/store';

const ASKED = 'ns-run-asked';

function useLocalMonitor() {
  const live = useData((s) => s.source === 'backend' && s.backendMode === 'live');
  const status = useMonitor((s) => s.status);
  return live && status?.available ? status : null;
}

/** Top bar: Run when nothing is being monitored, otherwise the current state. */
export function MonitorButton() {
  const status = useLocalMonitor();
  const setPanel = useMonitor((s) => s.setPanel);
  if (!status) return null;
  const on = status.state === 'running' || status.state === 'starting';
  return (
    <button onClick={() => setPanel(true)} aria-haspopup="dialog" className={clsx(on ? 'btn-ghost' : 'btn-primary', 'h-8 shrink-0 whitespace-nowrap px-3 py-0 text-xs')}>
      {status.state === 'starting' ? <><Loader2 size={13} className="animate-spin" /> Starting</>
        : on ? <><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ok" /> Monitoring</> : <><Play size={13} /> Run</>}
    </button>
  );
}

/** Opens once after sign-in, and from the top bar. Nothing is captured until the user presses Run. */
export function MonitorPanel() {
  const live = useData((s) => s.source === 'backend' && s.backendMode === 'live');
  const last = useData((s) => s.metrics[s.metrics.length - 1]);
  const introActive = useUi((s) => s.introActive);
  const status = useLocalMonitor();
  const { busy, error, panelOpen, refresh, run, stop, setPanel } = useMonitor();
  const state = status?.state;

  useEffect(() => {
    if (!live) return;
    refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), state === 'starting' ? 1000 : 4000);
    return () => clearInterval(t);
  }, [live, state, refresh]);

  useEffect(() => {
    if (introActive || (state !== 'stopped' && state !== 'failed')) return;
    try {
      if (sessionStorage.getItem(ASKED)) return;
      sessionStorage.setItem(ASKED, '1');
    } catch { return; /* storage blocked: the top bar button is still there */ }
    setPanel(true);
  }, [introActive, state, setPanel]);

  if (!status) return null;
  const learned = last?.detectorReady ? 100 : Math.round((last?.learning ?? 0) * 100);
  const problem = error ?? (state === 'failed' ? status.error : null);

  return (
    <Modal open={panelOpen} onClose={() => setPanel(false)} title="Monitor this computer">
      {state === 'running' ? (
        <div role="status">
          <p className="flex items-center gap-2"><span className="h-2 w-2 animate-pulse rounded-full bg-ok" /> Monitoring this computer&apos;s network traffic</p>
          <p className="mt-3 text-sm text-muted">{learned < 100 ? `Learning what is normal here: ${learned}%. This takes about 30 seconds, then alerts start.` : 'Alerts are active. NIDS keeps learning while it runs.'}</p>
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-line/10" aria-hidden><div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${learned}%` }} /></div>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted">Press Run to start watching your own network traffic. It works in the background, and your network data stays on this computer.</p>
          <ul className="mt-4 space-y-2 text-sm">
            {['Which addresses and ports this computer talks to, how much and when', 'The names of websites and services it looks up', 'Other devices that announce themselves on your local network'].map((t) => (
              <li key={t} className="flex gap-2.5"><Check size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden /><span>{t}</span></li>
            ))}
            <li className="flex gap-2.5 text-muted"><X size={16} className="mt-0.5 shrink-0" aria-hidden /><span>Never your files, screen, passwords, messages or page contents</span></li>
          </ul>
        </>
      )}
      {problem && (
        <div role="alert" className="mt-4 rounded-xl border border-crit/30 bg-crit/10 p-3 text-sm">
          <p>Monitoring did not start.</p><p className="mt-1 break-words text-muted">{problem}</p>
        </div>
      )}
      <div className="mt-6 flex items-center justify-end gap-2">
        {state === 'running' ? (
          <>
            {status.managed ? <button className="btn-danger" disabled={busy} onClick={stop}><Square size={13} /> Stop</button>
              : <span className="mr-auto text-xs text-muted">Started in its own window. Close that window to stop.</span>}
            <button className="btn-primary" onClick={() => setPanel(false)}>View dashboard</button>
          </>
        ) : (
          <>
            <button className="btn-ghost" onClick={() => setPanel(false)}>Not now</button>
            <button className="btn-primary min-w-28 justify-center" disabled={busy || state === 'starting'} onClick={run}>
              {busy || state === 'starting' ? <><Loader2 size={15} className="animate-spin" /> Starting</> : <><Play size={15} /> Run</>}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
