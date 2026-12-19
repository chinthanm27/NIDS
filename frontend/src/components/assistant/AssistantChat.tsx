'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { ArrowUp, Server, ShieldAlert, Trash2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { answer, SUGGESTIONS, type Ref } from '@/lib/assistant';
import { useReducedMotion } from '@/lib/hooks';
import { useData, useUi } from '@/lib/store';

const AssistantOrb = dynamic(() => import('@/three/AssistantOrb'), { ssr: false, loading: () => <div className="h-11 w-11 rounded-full bg-accent/20" /> });

interface Msg { id: number; role: 'user' | 'assistant'; text: string; refs: Ref[]; streaming?: boolean }

// conversation history survives navigation within the session
let history: Msg[] = [];
let seq = 0;

/** Minimal, safe markdown: **bold**, _italic_, line breaks and "- " bullets. No HTML injection. */
function Rich({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*|_[^_]+_)/g).map((part, i) =>
    part.startsWith('**') ? <strong key={i} className="font-medium text-fg">{part.slice(2, -2)}</strong>
      : part.startsWith('_') && part.endsWith('_') && part.length > 2 ? <em key={i} className="text-muted">{part.slice(1, -1)}</em> : <Fragment key={i}>{part}</Fragment>);
  return (
    <div className="space-y-2">
      {text.split('\n\n').map((block, i) => {
        const lines = block.split('\n');
        if (lines.every((l) => /^(- |\d+\. )/.test(l))) {
          return <ul key={i} className="space-y-1">{lines.map((l, j) => <li key={j} className="flex gap-2"><span className="text-accent">›</span><span>{inline(l.replace(/^(- |\d+\. )/, ''))}</span></li>)}</ul>;
        }
        return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}</p>;
      })}
    </div>
  );
}

export function AssistantChat({ variant = 'dock' }: { variant?: 'dock' | 'page' }) {
  const [msgs, setMsgs] = useState<Msg[]>(history);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const router = useRouter();
  const { openAnomaly, set } = useUi();

  useEffect(() => { history = msgs; }, [msgs]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: reduced ? 'auto' : 'smooth' }); }, [msgs, reduced]);

  const ask = (q: string) => {
    if (!q.trim() || busy) return;
    const s = useData.getState();
    const res = answer(q, { anomalies: s.anomalies, devices: s.devices, events: s.events, sessionStart: s.sessionStart, selectedAnomalyId: useUi.getState().selectedAnomalyId });
    const uid = ++seq, aid = ++seq;
    setMsgs((m) => [...m, { id: uid, role: 'user', text: q, refs: [] }, { id: aid, role: 'assistant', text: '', refs: res.refs, streaming: true }]);
    setInput('');
    setBusy(true);
    // stream the grounded answer token by token
    const tokens = res.text.split(/(\s+)/);
    let i = 0;
    const step = () => {
      i = reduced ? tokens.length : Math.min(tokens.length, i + 3);
      const partial = tokens.slice(0, i).join('');
      setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, text: partial, streaming: i < tokens.length } : x)));
      if (i < tokens.length) setTimeout(step, 28);
      else setBusy(false);
    };
    setTimeout(step, 250);
  };

  const openRef = (r: Ref) => {
    if (r.type === 'anomaly') openAnomaly(r.id);
    else router.push(`/explorer?focus=${r.id}`);
    if (variant === 'dock') set({ assistantOpen: false });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {msgs.length === 0 && (
          <div className="flex flex-col items-center pt-6 text-center">
            <AssistantOrb active={false} reduced={reduced} size={variant === 'page' ? 120 : 72} />
            <div className="mt-4 font-display text-lg">Ask about your network</div>
            <p className="mt-1 max-w-xs text-sm text-muted">Answers are built only from events and anomalies in this console, with references you can open.</p>
          </div>
        )}
        <AnimatePresence initial={false}>
          {msgs.map((m) => (
            <motion.div key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}
              className={clsx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={clsx('max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed', m.role === 'user' ? 'bg-accent/15 text-fg' : 'border border-line/10 bg-bg2/70 text-fg/90')}>
                <Rich text={m.text} />
                {m.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-accent align-middle" />}
                {!m.streaming && m.refs.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line/10 pt-2.5">
                    {m.refs.map((r) => (
                      <button key={r.type + r.id} onClick={() => openRef(r)} className="chip py-0.5">
                        {r.type === 'anomaly' ? <ShieldAlert size={11} /> : <Server size={11} />}{r.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <div className="border-t border-line/10 p-3">
        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
          {SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy} className="chip shrink-0 whitespace-nowrap">{s}</button>)}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex items-center gap-2">
          <label htmlFor={`ask-${variant}`} className="sr-only">Ask the assistant</label>
          <input id={`ask-${variant}`} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about devices, alerts, traffic…" className="input" autoComplete="off" />
          {msgs.length > 0 && <button type="button" className="btn-ghost px-2.5" onClick={() => { setMsgs([]); }} aria-label="Clear conversation"><Trash2 size={15} /></button>}
          <button className="btn-primary px-2.5" disabled={!input.trim() || busy} aria-label="Send"><ArrowUp size={16} /></button>
        </form>
      </div>
    </div>
  );
}

export function AssistantDock() {
  const { assistantOpen, set } = useUi();
  const reduced = useReducedMotion();
  return (
    <>
      <motion.button onClick={() => set({ assistantOpen: !assistantOpen })} aria-label={assistantOpen ? 'Close AI assistant' : 'Open AI assistant'} aria-expanded={assistantOpen}
        whileHover={{ scale: 1.06 }} whileTap={{ scale: 0.95 }}
        className="glass fixed bottom-20 right-4 z-40 grid h-14 w-14 place-items-center rounded-full md:bottom-6 md:right-6">
        <AssistantOrb active={assistantOpen} reduced={reduced} size={44} />
      </motion.button>
      <AnimatePresence>
        {assistantOpen && (
          <motion.div role="dialog" aria-label="AI security assistant" initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }} style={{ transformOrigin: 'bottom right' }}
            className="glass fixed bottom-36 right-4 z-40 flex h-[min(620px,calc(100vh-180px))] w-[min(420px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl md:bottom-24 md:right-6">
            <header className="flex items-center justify-between border-b border-line/10 px-4 py-3">
              <div><div className="font-display text-sm">Security Assistant</div><div className="text-[11px] text-muted">Grounded in this console&apos;s data</div></div>
              <button className="text-xs text-muted hover:text-fg" onClick={() => set({ assistantOpen: false })}>Close</button>
            </header>
            <AssistantChat />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
