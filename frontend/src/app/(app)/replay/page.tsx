'use client';
import { FastForward, Pause, Play, Rewind, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Topology2D } from '@/components/Topology2D';
import { DeviceStatusBadge, EmptyState, PageHeader, Panel, Segmented, SeverityBadge, Sparkline } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { fmtRate, fmtTime, SEVERITY_HEX } from '@/lib/format';
import { useData, useUi } from '@/lib/store';
import type { DeviceStatus, Snapshot } from '@/lib/types';

export default function Replay() {
  const live = useData((s) => s.history);
  const source = useData((s) => s.source);
  const devices = useData((s) => s.devices);
  const links = useData((s) => s.links);
  const anomalies = useData((s) => s.anomalies);
  const openAnomaly = useUi((s) => s.openAnomaly);
  const [server, setServer] = useState<Snapshot[] | null>(null);
  const [idx, setIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<'1' | '4' | '16'>('4');

  // backend keeps up to 60 min of snapshots in the database; merge with what this tab has seen
  useEffect(() => { if (source === 'backend') api.replay(30).then(setServer).catch(() => setServer(null)); }, [source]);
  const history = useMemo(() => {
    if (!server?.length) return live;
    const lastServer = server[server.length - 1].ts;
    return [...server, ...live.filter((s) => s.ts > lastServer)];
  }, [server, live]);

  const i = idx ?? history.length - 1;
  const snap = history[i];

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIdx((cur) => {
      const n = (cur ?? 0) + 1;
      if (n >= history.length - 1) { setPlaying(false); return history.length - 1; }
      return n;
    }), 1000 / Number(speed));
    return () => clearInterval(t);
  }, [playing, speed, history.length]);

  const statuses = useMemo(() => Object.fromEntries(snap?.devices.map((d) => [d.id, d.status]) ?? []) as Record<string, DeviceStatus>, [snap]);
  const range = history.length ? [history[0].ts, history[history.length - 1].ts] : [0, 0];
  const inRange = anomalies.filter((a) => a.ts >= range[0] && a.ts <= range[1]);
  const upTo = inRange.filter((a) => snap && a.ts <= snap.ts);
  const pct = (ts: number) => ((ts - range[0]) / Math.max(1, range[1] - range[0])) * 100;
  const flagged = snap?.devices.filter((d) => d.status === 'critical' || d.status === 'suspicious') ?? [];

  if (history.length < 3) {
    return (
      <div className="mx-auto max-w-[1600px]">
        <PageHeader eyebrow="Time travel" title="Historical replay" />
        <div className="panel"><EmptyState title="Recording history…" body="Replay becomes available after a few seconds of activity. Each second of network state is recorded." /></div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Time travel" title="Historical replay" description={`${history.length} recorded seconds · ${fmtTime(range[0])} – ${fmtTime(range[1])}${source === 'backend' ? ' · from the database' : ' · recorded in this tab'}`}>
        <Segmented label="Playback speed" value={speed} onChange={setSpeed} options={[{ value: '1', label: '1×' }, { value: '4', label: '4×' }, { value: '16', label: '16×' }]} />
      </PageHeader>

      <div className="panel mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button className="btn-ghost p-2" onClick={() => setIdx(0)} aria-label="Jump to start"><SkipBack size={15} /></button>
          <button className="btn-ghost p-2" onClick={() => setIdx(Math.max(0, i - 10))} aria-label="Back 10 seconds"><Rewind size={15} /></button>
          <button className="btn-primary px-4" onClick={() => { if (i >= history.length - 1) setIdx(0); setPlaying(!playing); }}>{playing ? <><Pause size={15} /> Pause</> : <><Play size={15} /> Play</>}</button>
          <button className="btn-ghost p-2" onClick={() => setIdx(Math.min(history.length - 1, i + 10))} aria-label="Forward 10 seconds"><FastForward size={15} /></button>
          <button className="btn-ghost p-2" onClick={() => { setIdx(null); setPlaying(false); }} aria-label="Jump to live"><SkipForward size={15} /></button>
          <span className="num ml-auto text-lg">{snap && fmtTime(snap.ts)}</span>
          {idx === null && <span className="rounded-full bg-ok/15 px-2 py-0.5 text-[10px] font-medium uppercase text-ok">Live edge</span>}
        </div>
        <div className="relative pt-4">
          {inRange.map((a) => (
            <button key={a.id} onClick={() => setIdx(history.findIndex((h) => h.ts >= a.ts))} title={`${a.kind} · ${a.deviceName}`}
              className="absolute top-0 h-3 w-1 -translate-x-1/2 rounded-sm" style={{ left: `${pct(a.ts)}%`, background: SEVERITY_HEX[a.severity] }} aria-label={`Jump to ${a.kind} at ${fmtTime(a.ts)}`} />
          ))}
          <label htmlFor="scrub" className="sr-only">Timeline position</label>
          <input id="scrub" type="range" min={0} max={history.length - 1} value={i} onChange={(e) => { setIdx(Number(e.target.value)); setPlaying(false); }} className="w-full accent-[rgb(var(--accent))]" />
        </div>
        <Sparkline values={history.map((h) => h.metrics.bytesInPs + h.metrics.bytesOutPs)} height={40} className="mt-1 opacity-70" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <Panel title="Topology at this moment">
          <div className="h-[460px] rounded-xl bg-bg2/40"><Topology2D devices={Object.values(devices)} links={links} statuses={statuses} labels /></div>
        </Panel>
        <div className="space-y-4">
          <Panel title="State">
            {snap && (
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[['Throughput', fmtRate(snap.metrics.bytesInPs + snap.metrics.bytesOutPs)], ['Events/s', snap.metrics.eps.toFixed(0)], ['Health', `${Math.round(snap.metrics.health)}%`], ['Open alerts', snap.metrics.openAnomalies]].map(([k, v]) => (
                  <div key={k as string}><dt className="eyebrow">{k}</dt><dd className="num mt-1 text-lg">{v}</dd></div>
                ))}
              </dl>
            )}
            <h3 className="eyebrow mb-2 mt-4">Flagged devices ({flagged.length})</h3>
            <ul className="space-y-1 text-sm">
              {flagged.length === 0 ? <li className="text-muted">None</li> : flagged.map((d) => (
                <li key={d.id} className="flex justify-between"><span>{devices[d.id]?.name ?? d.id}</span><DeviceStatusBadge status={d.status} /></li>
              ))}
            </ul>
          </Panel>
          <Panel title={`Anomalies up to this point (${upTo.length})`} bodyClass="p-2">
            <ul className="max-h-[260px] overflow-y-auto">
              {[...upTo].reverse().map((a) => (
                <li key={a.id}><button className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-line/10" onClick={() => openAnomaly(a.id)}>
                  <SeverityBadge severity={a.severity} /><span className="flex-1 truncate">{a.kind}</span><span className="num text-[10px] text-muted">{fmtTime(a.ts)}</span>
                </button></li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
