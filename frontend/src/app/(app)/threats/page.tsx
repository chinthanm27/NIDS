'use client';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Info, RotateCcw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { EmptyState, PageHeader, Panel, SeverityBadge, Skeleton, SourceBadge } from '@/components/ui/primitives';
import { fmtBytes, fmtTime, SEVERITY_HEX, SEVERITY_ORDER } from '@/lib/format';
import { useGraphicsTier, useReducedMotion } from '@/lib/hooks';
import { useData, useSettings, useUi } from '@/lib/store';
import type { Severity } from '@/lib/types';
import type { GlobeArc, GlobeMarker } from '@/three/ThreatGlobe';

const ThreatGlobe = dynamic(() => import('@/three/ThreatGlobe'), { ssr: false, loading: () => <Skeleton className="h-full w-full rounded-none" /> });

/** Equirectangular SVG fallback when WebGL is unavailable. */
function FlatMap({ markers, home, onSelect }: { markers: GlobeMarker[]; home: { lat: number; lon: number }; onSelect: (m: GlobeMarker) => void }) {
  const x = (lon: number) => ((lon + 180) / 360) * 720, y = (lat: number) => ((90 - lat) / 180) * 360;
  return (
    <svg viewBox="0 0 720 360" className="h-full w-full" role="img" aria-label="Flat map of simulated event locations">
      {Array.from({ length: 11 }, (_, i) => <line key={`v${i}`} x1={i * 72} x2={i * 72} y1={0} y2={360} stroke="rgb(var(--line) / .08)" />)}
      {Array.from({ length: 6 }, (_, i) => <line key={`h${i}`} y1={i * 72} y2={i * 72} x1={0} x2={720} stroke="rgb(var(--line) / .08)" />)}
      {markers.map((m) => (
        <g key={m.id} onClick={() => onSelect(m)} className="cursor-pointer">
          <line x1={x(home.lon)} y1={y(home.lat)} x2={x(m.lon)} y2={y(m.lat)} stroke={m.severity ? SEVERITY_HEX[m.severity] : 'rgb(var(--accent))'} strokeOpacity={0.35} />
          <circle cx={x(m.lon)} cy={y(m.lat)} r={3 + Math.sqrt(m.count)} fill={m.severity ? SEVERITY_HEX[m.severity] : 'rgb(var(--accent))'} fillOpacity={0.5} />
          <title>{`${m.label}: ${m.count} events`}</title>
        </g>
      ))}
      <circle cx={x(home.lon)} cy={y(home.lat)} r={4} fill="rgb(var(--ok))" />
    </svg>
  );
}

export default function Threats() {
  const events = useData((s) => s.events);
  const anomalies = useData((s) => s.anomalies);
  const live = useData((s) => s.source === 'backend' && s.backendMode === 'live');
  const homeGeo = useSettings((s) => s.homeGeo);
  const openAnomaly = useUi((s) => s.openAnomaly);
  const tier = useGraphicsTier();
  const reduced = useReducedMotion();
  const [country, setCountry] = useState<string | null>(null);
  const [sev, setSev] = useState<Severity | 'all'>('all');
  const [hover, setHover] = useState<{ m: GlobeMarker; x: number; y: number } | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; nonce: number } | null>(null);

  const geoEvents = useMemo(() => events.filter((e) => e.geo), [events]);
  const geoAnoms = useMemo(() => anomalies.filter((a) => a.geo && (sev === 'all' || a.severity === sev)), [anomalies, sev]);
  const allSimulated = geoEvents.every((e) => e.geo!.simulated) && geoAnoms.every((a) => a.geo!.simulated);

  const markers = useMemo<GlobeMarker[]>(() => {
    const by = new Map<string, GlobeMarker & { latSum: number; lonSum: number }>();
    const add = (c: string, name: string, lat: number, lon: number, severity: Severity | null) => {
      const m = by.get(c) ?? { id: c, country: c, label: name, lat, lon, count: 0, severity: null, latSum: 0, lonSum: 0 };
      m.count += 1; m.latSum += lat; m.lonSum += lon;
      if (severity && (!m.severity || SEVERITY_ORDER.indexOf(severity) < SEVERITY_ORDER.indexOf(m.severity))) m.severity = severity;
      by.set(c, m);
    };
    if (sev === 'all') for (const e of geoEvents) add(e.geo!.country, e.geo!.countryName, e.geo!.lat, e.geo!.lon, null);
    for (const a of geoAnoms) add(a.geo!.country, a.geo!.countryName, a.geo!.lat, a.geo!.lon, a.severity);
    return [...by.values()].map(({ latSum, lonSum, ...m }) => ({ ...m, lat: latSum / m.count, lon: lonSum / m.count }))
      .filter((m) => !country || m.country === country).sort((a, b) => b.count - a.count);
  }, [geoEvents, geoAnoms, sev, country]);

  const arcs = useMemo<GlobeArc[]>(() => [
    ...geoAnoms.slice(0, 15).map((a) => ({ id: a.id, lat: a.geo!.lat, lon: a.geo!.lon, severity: a.severity, ts: a.ts, c: a.geo!.country })),
    ...(sev === 'all' ? geoEvents.slice(0, 25).map((e) => ({ id: e.id, lat: e.geo!.lat, lon: e.geo!.lon, severity: null, ts: e.ts, c: e.geo!.country })) : []),
  ].filter((a) => !country || a.c === country), [geoAnoms, geoEvents, sev, country]);

  const countries = useMemo(() => {
    const by = new Map<string, { name: string; n: number; bytes: number; anoms: number }>();
    for (const e of geoEvents) { const c = by.get(e.geo!.country) ?? { name: e.geo!.countryName, n: 0, bytes: 0, anoms: 0 }; c.n++; c.bytes += e.bytes; by.set(e.geo!.country, c); }
    for (const a of anomalies) if (a.geo) { const c = by.get(a.geo.country) ?? { name: a.geo.countryName, n: 0, bytes: 0, anoms: 0 }; c.anoms++; by.set(a.geo.country, c); }
    return [...by.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [geoEvents, anomalies]);

  const timeline = useMemo(() => [
    ...geoAnoms.slice(0, 30).map((a) => ({ id: a.id, ts: a.ts, label: a.kind, sub: `${a.deviceName} → ${a.geo!.countryName}`, severity: a.severity as Severity | null, anomaly: true })),
    ...geoEvents.filter((e) => !country || e.geo!.country === country).slice(0, 30).map((e) => ({ id: e.id, ts: e.ts, label: `${e.protocol} ${fmtBytes(e.bytes)}`, sub: `${e.srcIp} → ${e.dstIp} (${e.geo!.country})`, severity: null, anomaly: false })),
  ].sort((a, b) => b.ts - a.ts).slice(0, 40), [geoAnoms, geoEvents, country]);

  const zoomTo = (c: string) => {
    const m = markers.find((x) => x.country === c) ?? geoEvents.find((e) => e.geo!.country === c)?.geo ?? anomalies.find((a) => a.geo?.country === c)?.geo;
    setCountry(c);
    if (m) setFocus({ lat: m.lat, lon: m.lon, nonce: Date.now() });
  };

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Threat intelligence" title="Global communication map" description={<span className="inline-flex flex-wrap items-center gap-2">External traffic and anomalies by approximate geography. <SourceBadge /></span>}>
        <div role="group" aria-label="Severity filter" className="flex flex-wrap gap-1">
          <button className="chip" aria-pressed={sev === 'all'} onClick={() => setSev('all')}>All traffic</button>
          {SEVERITY_ORDER.map((s) => <button key={s} className="chip" aria-pressed={sev === s} onClick={() => setSev(s)}><SeverityBadge severity={s} className="border-0 bg-transparent p-0" /></button>)}
        </div>
      </PageHeader>

      {geoEvents.length > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-warn/30 bg-warn/5 px-4 py-2.5 text-sm">
          <Info size={16} className="mt-0.5 shrink-0 text-warn" />
          <span>{allSimulated
            ? 'Simulated events. External hosts use RFC 5737 documentation address ranges and their locations come from a fixed simulated GeoIP table — they are not real hosts or real attack origins.'
            : 'Locations are approximate and only shown where a GeoIP source provided them.'} The green marker is {homeGeo.label.toLowerCase()}.</span>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="panel relative h-[min(68vh,720px)] overflow-hidden bg-bg">
          {geoEvents.length === 0 && geoAnoms.length === 0 ? (
            <EmptyState title="No geolocated events yet" body={live ? 'Real traffic is being monitored, but no GeoIP source is configured, so locations are unknown and nothing is drawn here by guesswork. See Live Monitoring for the actual destinations.' : 'Simulated demo traffic will appear here within a few seconds.'} />
          ) : tier === 'none' ? <FlatMap markers={markers} home={homeGeo} onSelect={(m) => zoomTo(m.country)} /> : (
            <ThreatGlobe markers={markers} arcs={arcs} home={homeGeo} focus={focus} tier={tier === 'high' ? 'high' : 'low'} reduced={reduced}
              onHover={(m, x, y) => setHover(m ? { m, x, y } : null)} onSelect={(m) => zoomTo(m.country)} />
          )}
          {country && (
            <button className="chip glass absolute left-4 top-4" onClick={() => { setCountry(null); setFocus(null); }}><RotateCcw size={12} /> Reset view · {country}</button>
          )}
          <AnimatePresence>
            {hover && (
              <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
                className="glass pointer-events-none fixed z-50 w-52 rounded-xl p-3 text-xs" style={{ left: hover.x + 14, top: hover.y + 14 }}>
                <div className="font-display text-sm">{hover.m.label}</div>
                <div className="mt-1 text-muted">{hover.m.count} events in view</div>
                {hover.m.severity && <div className="mt-2"><SeverityBadge severity={hover.m.severity} /></div>}
                <div className="mt-2 text-[10px] text-warn">Simulated location · click to zoom</div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="flex min-h-0 flex-col gap-4">
          <Panel title="Countries" bodyClass="p-2">
            <ul className="max-h-[260px] overflow-y-auto">
              {countries.map(([c, v]) => (
                <li key={c}>
                  <button onClick={() => zoomTo(c)} aria-pressed={country === c}
                    className={clsx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-line/5', country === c && 'bg-accent/10')}>
                    <span className="w-7 font-mono text-xs text-muted">{c}</span><span className="flex-1 truncate">{v.name}</span>
                    {v.anoms > 0 && <span className="rounded bg-crit/15 px-1.5 font-mono text-[10px] text-crit">{v.anoms} alerts</span>}
                    <span className="num text-xs text-muted">{v.n}</span>
                  </button>
                </li>
              ))}
              {countries.length === 0 && <li className="p-3 text-sm text-muted">No geolocated traffic.</li>}
            </ul>
          </Panel>
          <Panel title="Live event timeline" bodyClass="p-2" className="min-h-0 flex-1">
            <ol className="relative max-h-[300px] overflow-y-auto pl-4">
              <span className="absolute bottom-2 left-[13px] top-2 w-px bg-line/15" aria-hidden />
              <AnimatePresence initial={false}>
                {timeline.map((t) => (
                  <motion.li key={t.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }} className="relative py-1.5 pl-4">
                    <span className="absolute left-[-6px] top-3 h-2 w-2 rounded-full" style={{ background: t.severity ? SEVERITY_HEX[t.severity] : 'rgb(var(--accent))' }} aria-hidden />
                    <button disabled={!t.anomaly} onClick={() => openAnomaly(t.id)} className="w-full text-left disabled:cursor-default">
                      <div className="flex items-center gap-2 text-xs"><span className="num text-muted">{fmtTime(t.ts)}</span>{t.severity && <SeverityBadge severity={t.severity} />}</div>
                      <div className="truncate text-sm">{t.label}</div>
                      <div className="truncate font-mono text-[11px] text-muted">{t.sub}</div>
                    </button>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          </Panel>
        </div>
      </div>
    </div>
  );
}
