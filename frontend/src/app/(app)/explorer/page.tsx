'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import {
  Box, Crosshair, Eye, EyeOff, FlaskConical, Layers, Maximize, Minimize, Pause, Play, RotateCcw, Search, Share2, Square, Table2, X,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Topology2D } from '@/components/Topology2D';
import { AnomalyStatusBadge, DeviceStatusBadge, PageHeader, SeverityBadge, Skeleton, SourceBadge } from '@/components/ui/primitives';
import { forceLayout } from '@/lib/graph/force';
import { DEVICE_STATUS_LABEL, DEVICE_TYPE_LABEL, fmtAgo, fmtBytes, fmtTime } from '@/lib/format';
import { useGraphicsTier, useReducedMotion } from '@/lib/hooks';
import { injectTestScenario } from '@/lib/realtime';
import { useData, useUi } from '@/lib/store';
import type { Device, DeviceStatus, DeviceType } from '@/lib/types';
import type { GraphLink, GraphNode } from '@/three/NetworkGraph3D';

const NetworkGraph3D = dynamic(() => import('@/three/NetworkGraph3D'), { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> });

const TYPES: DeviceType[] = ['gateway', 'router', 'server', 'computer', 'iot', 'cloud'];
const STATUSES: DeviceStatus[] = ['normal', 'active', 'suspicious', 'critical', 'offline'];
const RANK: Record<DeviceStatus, number> = { offline: 0, normal: 1, active: 2, suspicious: 3, critical: 4 };

function ExplorerInner() {
  const params = useSearchParams();
  const devices = useData((s) => s.devices);
  const links = useData((s) => s.links);
  const events = useData((s) => s.events);
  const history = useData((s) => s.history);
  const anomalies = useData((s) => s.anomalies);
  const source = useData((s) => s.source);
  const openAnomaly = useUi((s) => s.openAnomaly);
  const tier = useGraphicsTier();
  const reduced = useReducedMotion();

  const [types, setTypes] = useState<Set<DeviceType>>(new Set(TYPES));
  const [statuses, setStatuses] = useState<Set<DeviceStatus>>(new Set(STATUSES));
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [flat, setFlat] = useState(false);
  const [labels, setLabels] = useState(false);
  const [table, setTable] = useState(false);
  const [isolate, setIsolate] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [frozen, setFrozen] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const frozenStatuses = useRef<Record<string, DeviceStatus> | null>(null);

  useEffect(() => {
    const f = params.get('focus');
    if (f && devices[f]) { setSelected(f); setTimeout(() => setFocusId(f), 400); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, Object.keys(devices).length > 0]);

  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  // statuses: live, frozen at pause time, or from the replay scrubber
  const statusOf = useMemo(() => {
    if (scrub != null && history[scrub]) return Object.fromEntries(history[scrub].devices.map((d) => [d.id, d.status])) as Record<string, DeviceStatus>;
    if (frozen && frozenStatuses.current) return frozenStatuses.current;
    return Object.fromEntries(Object.values(devices).map((d) => [d.id, d.status])) as Record<string, DeviceStatus>;
  }, [devices, frozen, scrub, history]);

  const groups = useMemo(() => {
    const g = new Map<string, Device[]>();
    for (const d of Object.values(devices)) g.set(d.group, [...(g.get(d.group) ?? []), d]);
    return [...g.entries()].sort();
  }, [devices]);

  const visibleDevices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(devices).filter((d) => types.has(d.type) && statuses.has(statusOf[d.id] ?? d.status) &&
      (!q || `${d.name} ${d.ip} ${d.id} ${d.os}`.toLowerCase().includes(q)));
  }, [devices, types, statuses, query, statusOf]);

  // collapse groups into single aggregate nodes
  const { nodes, gLinks } = useMemo(() => {
    const repr = new Map<string, string>();
    const out: GraphNode[] = [];
    const groupAgg = new Map<string, GraphNode>();
    for (const d of visibleDevices) {
      const st = statusOf[d.id] ?? d.status;
      if (collapsed.has(d.group)) {
        const gid = `group:${d.group}`;
        repr.set(d.id, gid);
        const agg = groupAgg.get(gid) ?? { id: gid, label: d.group, kind: 'group', status: 'normal', risk: 0, count: 0 };
        agg.count = (agg.count ?? 0) + 1;
        agg.risk = Math.max(agg.risk, d.risk);
        if (RANK[st] > RANK[agg.status]) agg.status = st;
        groupAgg.set(gid, agg);
      } else {
        repr.set(d.id, d.id);
        out.push({ id: d.id, label: d.name, kind: d.type, status: st, risk: d.risk });
      }
    }
    out.push(...groupAgg.values());
    const seen = new Set<string>();
    const gl: GraphLink[] = [];
    for (const l of links) {
      const a = repr.get(l.source), b = repr.get(l.target);
      if (!a || !b || a === b) continue;
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(k)) continue;
      seen.add(k);
      gl.push({ source: a, target: b });
    }
    return { nodes: out, gLinks: gl };
  }, [visibleDevices, links, collapsed, statusOf]);

  const layoutKey = nodes.map((n) => n.id).join() + gLinks.length;
  const positions = useMemo(() => forceLayout(nodes.map((n) => ({ id: n.id, group: n.kind === 'group' ? n.label : devices[n.id]?.group })), gLinks, { dims: flat ? 2 : 3, spread: nodes.length < 10 ? 6 : 14 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, flat]);

  const neighbors = useMemo(() => {
    if (!selected) return new Set<string>();
    const s = new Set([selected]);
    for (const l of gLinks) { if (l.source === selected) s.add(l.target); if (l.target === selected) s.add(l.source); }
    return s;
  }, [selected, gLinks]);

  const onHover = useCallback((id: string | null, x: number, y: number) => setHover(id ? { id, x, y } : null), []);
  const onSelect = useCallback((id: string | null) => {
    if (id?.startsWith('group:')) { const g = id.slice(6); setCollapsed((c) => { const n = new Set(c); n.delete(g); return n; }); return; }
    setSelected(id);
  }, []);

  const toggle = <T,>(set: Set<T>, v: T, fn: (s: Set<T>) => void) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); fn(n); };
  const togglePause = () => {
    if (!frozen) frozenStatuses.current = statusOf;
    setFrozen(!frozen);
    setScrub(null);
  };
  const toggleFullscreen = async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await stage.current?.requestFullscreen(); } catch { /* unsupported */ }
  };

  const sel = selected && !selected.startsWith('group:') ? devices[selected] : null;
  const hovered = hover ? (hover.id.startsWith('group:') ? nodes.find((n) => n.id === hover.id) : devices[hover.id]) : null;
  const selAnoms = sel ? anomalies.filter((a) => a.deviceId === sel.id).slice(0, 5) : [];
  const selEvents = sel ? events.filter((e) => e.deviceId === sel.id).slice(0, 8) : [];
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s, Object.values(statusOf).filter((x) => x === s).length])), [statusOf]);

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Digital twin" title="3D network explorer" description={<span className="inline-flex flex-wrap items-center gap-2">Force-directed model of every device and link. Packets animate from the live flow stream. <SourceBadge /></span>}>
        <div role="group" aria-label="View" className="flex gap-1">
          <button className="chip" aria-pressed={!flat && !table} onClick={() => { setFlat(false); setTable(false); }}><Box size={13} /> 3D</button>
          <button className="chip" aria-pressed={flat && !table} onClick={() => { setFlat(true); setTable(false); }}><Square size={13} /> 2D</button>
          <button className="chip" aria-pressed={table} onClick={() => setTable(!table)}><Table2 size={13} /> Table</button>
        </div>
      </PageHeader>

      <div className="grid gap-4 xl:grid-cols-[260px_minmax(0,1fr)]">
        {/* filters */}
        <aside className="panel space-y-5 p-4" aria-label="Topology filters">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <label htmlFor="topo-search" className="sr-only">Search devices</label>
            <input id="topo-search" className="input pl-8" placeholder="Name, IP, OS…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <fieldset>
            <legend className="eyebrow mb-2">Device type</legend>
            <div className="flex flex-wrap gap-1.5">
              {TYPES.map((t) => <button key={t} className="chip" aria-pressed={types.has(t)} onClick={() => toggle(types, t, setTypes)}>{DEVICE_TYPE_LABEL[t]}</button>)}
            </div>
          </fieldset>
          <fieldset>
            <legend className="eyebrow mb-2">Risk level</legend>
            <div className="flex flex-wrap gap-1.5">
              {STATUSES.map((s) => (
                <button key={s} className="chip" aria-pressed={statuses.has(s)} onClick={() => toggle(statuses, s, setStatuses)}>
                  <DeviceStatusBadge status={s} compact /> {DEVICE_STATUS_LABEL[s]} <span className="num text-[10px] opacity-70">{counts[s]}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="eyebrow mb-2">Groups</legend>
            <ul className="space-y-1">
              {groups.map(([g, ds]) => (
                <li key={g} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate">{g} <span className="num text-xs text-muted">{ds.length}</span></span>
                  <button className="chip py-0.5" aria-pressed={collapsed.has(g)} onClick={() => toggle(collapsed, g, setCollapsed)}>
                    <Layers size={11} /> {collapsed.has(g) ? 'Expand' : 'Collapse'}
                  </button>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="flex flex-wrap gap-1.5 border-t border-line/10 pt-4">
            <button className="chip" aria-pressed={labels} onClick={() => setLabels(!labels)}>{labels ? <Eye size={12} /> : <EyeOff size={12} />} Labels</button>
            <button className="chip" aria-pressed={isolate} onClick={() => setIsolate(!isolate)}><Share2 size={12} /> Highlight links</button>
            <button className="chip" onClick={() => { setTypes(new Set(TYPES)); setStatuses(new Set(STATUSES)); setQuery(''); setCollapsed(new Set()); setSelected(null); }}><RotateCcw size={12} /> Reset</button>
          </div>
        </aside>

        {/* stage */}
        <div className="min-w-0 space-y-4">
          {table ? (
            <DeviceTable devices={visibleDevices} statusOf={statusOf} onSelect={(id) => { setSelected(id); setTable(false); setTimeout(() => setFocusId(id), 300); }} />
          ) : (
            <div ref={stage} className={clsx('panel relative overflow-hidden bg-bg', fullscreen ? 'h-screen rounded-none' : 'h-[min(72vh,760px)]')}>
              <div className="absolute inset-0 grid-bg opacity-30" />
              {nodes.length === 0 ? (
                <div className="absolute inset-0 grid place-items-center text-sm text-muted">{Object.keys(devices).length ? 'No devices match the current filters.' : 'Loading topology…'}</div>
              ) : tier === 'none' ? (
                <div className="absolute inset-0 p-4">
                  <Topology2D devices={visibleDevices} links={links} statuses={statusOf} selectedId={selected} onSelect={setSelected} highlight={isolate ? neighbors : undefined} labels />
                  <p className="absolute bottom-3 left-4 text-xs text-muted">WebGL unavailable — showing the 2D fallback.</p>
                </div>
              ) : (
                <NetworkGraph3D nodes={nodes} links={gLinks} positions={positions} selectedId={selected} hoveredId={hover?.id ?? null}
                  highlight={isolate ? neighbors : new Set()} flat={flat} showLabels={labels} frozen={frozen || scrub != null} focusId={focusId}
                  events={events} tier={tier === 'high' ? 'high' : 'low'} reduced={reduced} onHover={onHover} onSelect={onSelect} />
              )}

              {/* legend */}
              <div className="pointer-events-none absolute left-4 top-4 flex flex-col gap-1 rounded-xl border border-line/10 bg-bg/60 p-2.5 text-[11px] backdrop-blur">
                {STATUSES.map((s) => <DeviceStatusBadge key={s} status={s} />)}
              </div>

              {/* toolbar */}
              <div className="absolute right-3 top-3 flex gap-1 rounded-xl border border-line/10 bg-bg/60 p-1 backdrop-blur">
                <button className="chip border-0" onClick={togglePause} aria-pressed={frozen}>{frozen ? <Play size={13} /> : <Pause size={13} />}{frozen ? 'Resume' : 'Pause'}</button>
                <button className="chip border-0" onClick={() => selected && setFocusId(selected + ':' + Date.now())} disabled={!selected}><Crosshair size={13} /> Focus</button>
                <button className="chip border-0" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}>{fullscreen ? <Minimize size={13} /> : <Maximize size={13} />}</button>
              </div>

              {/* replay scrubber */}
              {frozen && history.length > 1 && (
                <div className="absolute inset-x-4 bottom-4 flex items-center gap-3 rounded-xl border border-line/10 bg-bg/70 px-3 py-2 backdrop-blur">
                  <span className="eyebrow shrink-0">Replay</span>
                  <label htmlFor="topo-scrub" className="sr-only">Replay position</label>
                  <input id="topo-scrub" type="range" min={0} max={history.length - 1} value={scrub ?? history.length - 1} onChange={(e) => setScrub(Number(e.target.value))} className="flex-1 accent-[rgb(var(--accent))]" />
                  <span className="num shrink-0 text-xs text-muted">{fmtTime(history[scrub ?? history.length - 1].ts)}</span>
                </div>
              )}

              {/* hover tooltip */}
              <AnimatePresence>
                {hover && hovered && (
                  <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
                    className="glass pointer-events-none fixed z-50 w-56 rounded-xl p-3 text-xs" style={{ left: hover.x + 16, top: hover.y + 16 }}>
                    {'ip' in hovered ? (
                      <>
                        <div className="font-display text-sm">{hovered.name}</div>
                        <div className="mt-0.5 font-mono text-muted">{hovered.ip} · {DEVICE_TYPE_LABEL[hovered.type]}</div>
                        <div className="mt-2 flex justify-between"><DeviceStatusBadge status={statusOf[hovered.id] ?? hovered.status} /><span className="num">risk {Math.round(hovered.risk)}</span></div>
                        <div className="mt-1 text-muted">{hovered.lastSeen ? `seen ${fmtAgo(hovered.lastSeen)}` : 'no traffic yet'} · click to inspect</div>
                      </>
                    ) : (
                      <><div className="font-display text-sm">{(hovered as GraphNode).label}</div><div className="text-muted">{(hovered as GraphNode).count} devices · click to expand</div></>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* inspector */}
              <AnimatePresence>
                {sel && (
                  <motion.aside initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                    className="glass absolute bottom-3 right-3 top-16 w-[min(340px,calc(100%-24px))] overflow-y-auto rounded-2xl p-4" aria-label={`Device ${sel.name}`}>
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="eyebrow">{DEVICE_TYPE_LABEL[sel.type]} · {sel.group}</div>
                        <h2 className="mt-1 font-display text-lg">{sel.name}</h2>
                      </div>
                      <button className="rounded-lg p-1 text-muted hover:bg-line/10" onClick={() => setSelected(null)} aria-label="Close device details"><X size={16} /></button>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div><dt className="text-muted">IP</dt><dd className="font-mono">{sel.ip}</dd></div>
                      <div><dt className="text-muted">OS</dt><dd>{sel.os}</dd></div>
                      <div><dt className="text-muted">Status</dt><dd><DeviceStatusBadge status={statusOf[sel.id] ?? sel.status} /></dd></div>
                      <div><dt className="text-muted">Risk</dt><dd className="num">{Math.round(sel.risk)} / 100</dd></div>
                      <div><dt className="text-muted">Sent</dt><dd className="num">{fmtBytes(sel.bytesOut)}</dd></div>
                      <div><dt className="text-muted">Flows</dt><dd className="num">{sel.connections.toLocaleString()}</dd></div>
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      <button className="btn-ghost py-1 text-xs" onClick={() => setFocusId(sel.id + ':' + Date.now())}><Crosshair size={13} /> Focus camera</button>
                      {source === 'local' && (
                        <button className="btn-ghost py-1 text-xs" onClick={() => injectTestScenario(sel.id)} title="Generates a simulated port scan from this device">
                          <FlaskConical size={13} /> Simulate scan
                        </button>
                      )}
                    </div>
                    <h3 className="eyebrow mb-1.5 mt-5">Connected ({neighbors.size - 1})</h3>
                    <ul className="flex flex-wrap gap-1">
                      {[...neighbors].filter((n) => n !== sel.id).slice(0, 12).map((n) => (
                        <li key={n}><button className="chip py-0.5" onClick={() => onSelect(n)}>{devices[n]?.name ?? n.replace('group:', '')}</button></li>
                      ))}
                    </ul>
                    <h3 className="eyebrow mb-1.5 mt-5">Anomalies</h3>
                    {selAnoms.length === 0 ? <p className="text-xs text-muted">None recorded this session.</p> : (
                      <ul className="space-y-1">
                        {selAnoms.map((a) => (
                          <li key={a.id}><button onClick={() => openAnomaly(a.id)} className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-line/10">
                            <SeverityBadge severity={a.severity} /><span className="flex-1 truncate">{a.kind}</span><AnomalyStatusBadge status={a.status} />
                          </button></li>
                        ))}
                      </ul>
                    )}
                    <h3 className="eyebrow mb-1.5 mt-5">Recent flows</h3>
                    <ul className="space-y-1 font-mono text-[11px]">
                      {selEvents.length === 0 ? <li className="text-muted">No recent flows.</li> : selEvents.map((e) => (
                        <li key={e.id} className="flex justify-between gap-2"><span className="truncate">{e.protocol} → {e.dstName}</span><span className="text-muted">{fmtBytes(e.bytes)}</span></li>
                      ))}
                    </ul>
                  </motion.aside>
                )}
              </AnimatePresence>
            </div>
          )}
          <p className="text-xs text-muted">
            Drag to orbit · scroll to zoom · right-drag to pan · click a node to inspect · click a group to expand it. Shapes encode device type; colour and shape of the status marker encode health.
          </p>
        </div>
      </div>
    </div>
  );
}

function DeviceTable({ devices, statusOf, onSelect }: { devices: Device[]; statusOf: Record<string, DeviceStatus>; onSelect: (id: string) => void }) {
  return (
    <div className="panel max-h-[72vh] overflow-auto">
      <table className="table-base">
        <caption className="sr-only">Accessible table of network devices in the topology</caption>
        <thead><tr><th>Device</th><th>Type</th><th>Group</th><th>IP</th><th>Status</th><th className="text-right">Risk</th><th></th></tr></thead>
        <tbody>
          {devices.sort((a, b) => b.risk - a.risk).map((d) => (
            <tr key={d.id}>
              <td>{d.name}</td><td>{DEVICE_TYPE_LABEL[d.type]}</td><td className="text-muted">{d.group}</td><td className="font-mono text-xs">{d.ip}</td>
              <td><DeviceStatusBadge status={statusOf[d.id] ?? d.status} /></td><td className="num text-right">{Math.round(d.risk)}</td>
              <td className="text-right"><button className="text-xs text-accent hover:underline" onClick={() => onSelect(d.id)}>Show in graph</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ExplorerPage() {
  return <Suspense fallback={<Skeleton className="h-[70vh]" />}><ExplorerInner /></Suspense>;
}
