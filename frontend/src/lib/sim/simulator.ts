/**
 * In-browser simulation engine. Used only when the FastAPI backend is not
 * reachable (or the user forces local mode). It mirrors the backend's data
 * shapes. Every record is `simulated: true`; external hosts use RFC 5737
 * documentation ranges with a fixed, labelled *simulated* GeoIP table.
 *
 * Detection here is a transparent statistical baseline (per-device z-scores),
 * not machine learning, and is labelled as such in the UI.
 */
import type { Anomaly, Device, DeviceType, FlowEvent, Geo, Link, MetricPoint, Severity, TickPayload } from '../types';
import { FEATURES, FEATURE_LABELS, KIND_BY_FEATURE, STEPS_BY_FEATURE, type FeatureName } from './features';

export const WINDOW = 8;
const COOLDOWN = 30;

const REGIONS: [string, string, number, number][] = [
  ['US', 'United States', 39.8, -98.6], ['DE', 'Germany', 51.2, 10.4], ['GB', 'United Kingdom', 54.0, -2.0],
  ['IN', 'India', 21.0, 78.0], ['JP', 'Japan', 36.2, 138.3], ['BR', 'Brazil', -10.3, -53.2],
  ['SG', 'Singapore', 1.35, 103.8], ['AU', 'Australia', -25.3, 133.8], ['NL', 'Netherlands', 52.1, 5.3],
  ['ZA', 'South Africa', -29.0, 24.0], ['CA', 'Canada', 56.1, -106.3], ['FR', 'France', 46.2, 2.2],
];

const PROTOS: Record<DeviceType, [string, number, number][]> = {
  computer: [['HTTPS', 443, 0.62], ['DNS', 53, 0.18], ['HTTP', 80, 0.08], ['SMB', 445, 0.07], ['SSH', 22, 0.05]],
  server: [['HTTPS', 443, 0.5], ['SQL', 5432, 0.25], ['DNS', 53, 0.1], ['SSH', 22, 0.05], ['NTP', 123, 0.1]],
  iot: [['MQTT', 8883, 0.7], ['DNS', 53, 0.15], ['NTP', 123, 0.15]],
  cloud: [['HTTPS', 443, 0.9], ['DNS', 53, 0.1]],
  router: [['ICMP', 0, 0.4], ['DNS', 53, 0.3], ['NTP', 123, 0.3]],
  gateway: [['ICMP', 0, 0.5], ['HTTPS', 443, 0.5]],
};
const RATE: Record<DeviceType, number> = { computer: 0.9, server: 1.6, iot: 0.5, cloud: 1.1, router: 0.3, gateway: 0.25 };
const SCENARIOS = ['port_scan', 'exfiltration', 'brute_force', 'unusual_protocol', 'fan_out'] as const;
type ScenarioKind = (typeof SCENARIOS)[number];

/** Small seedable PRNG (mulberry32) so tests and demos are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)],
    logNormal: (mu: number, sigma: number) => {
      const u = Math.max(next(), 1e-9), v = next();
      return Math.exp(mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v));
    },
  };
}

interface External { ip: string; name: string; geo: Geo }
type Raw = Record<FeatureName, number>;

export function extractFeatures(window: FlowEvent[][]): Raw {
  const flows = window.flat();
  const out = Object.fromEntries(FEATURES.map((f) => [f, 0])) as Raw;
  if (!flows.length) return out;
  const outB = flows.filter((f) => f.direction !== 'inbound').reduce((s, f) => s + f.bytes, 0);
  const inB = flows.filter((f) => f.direction === 'inbound').reduce((s, f) => s + f.bytes, 0) + Math.floor(outB * 0.35);
  const packets = flows.reduce((s, f) => s + f.packets, 0);
  out.connections = flows.length;
  out.bytes_out = outB;
  out.bytes_in = inB;
  out.distinct_ports = new Set(flows.map((f) => f.port)).size;
  out.distinct_destinations = new Set(flows.map((f) => f.dstIp)).size;
  out.external_ratio = flows.filter((f) => f.external).length / flows.length;
  out.ssh_attempts = flows.filter((f) => f.protocol === 'SSH' || f.protocol === 'TELNET').length;
  out.avg_packet_size = (outB + inB) / Math.max(packets, 1);
  return out;
}

const LOG_FEATURES = new Set<FeatureName>(['bytes_out', 'bytes_in']);
const toModel = (f: FeatureName, v: number) => (LOG_FEATURES.has(f) ? Math.log1p(v) : v);
const fromModel = (f: FeatureName, v: number) => (LOG_FEATURES.has(f) ? Math.expm1(v) : v);

/** Per-device mean/std baseline with z-score scoring. */
export class BaselineDetector {
  readonly name = 'Statistical baseline (per-device z-scores, browser)';
  private samples = new Map<string, number[][]>();
  private stats = new Map<string, { mean: number[]; std: number[] }>();
  ready = false;

  observe(id: string, raw: Raw) {
    if (this.ready) return;
    const arr = this.samples.get(id) ?? [];
    arr.push(FEATURES.map((f) => toModel(f, raw[f])));
    this.samples.set(id, arr);
  }

  fit() {
    for (const [id, rows] of this.samples) {
      const mean = FEATURES.map((_, i) => rows.reduce((s, r) => s + r[i], 0) / rows.length);
      const std = FEATURES.map((_, i) => Math.sqrt(rows.reduce((s, r) => s + (r[i] - mean[i]) ** 2, 0) / rows.length));
      this.stats.set(id, { mean, std });
    }
    this.samples.clear();
    this.ready = true;
  }

  score(id: string, raw: Raw) {
    const st = this.stats.get(id);
    if (!st) return null;
    const z = FEATURES.map((f, i) => {
      const floor = Math.max(st.std[i], Math.max(0.1 * Math.abs(st.mean[i]), 0.5));
      // one-sided: only increases over baseline are suspicious; going quiet is not an intrusion signal
      return Math.max(0, (toModel(f, raw[f]) - st.mean[i]) / floor);
    });
    const maxZ = Math.max(...z.map(Math.abs));
    const strong = z.filter((v) => Math.abs(v) >= 3).length;
    const flagged = maxZ >= 6 || strong >= 2;
    const risk = Math.round(Math.min(99, Math.max(0, 100 * (1 - Math.exp(-Math.max(0, maxZ - 2) / 5)))) * 10) / 10;
    return { z, risk, flagged, baseline: st.mean.map((m, i) => fromModel(FEATURES[i], m)) };
  }
}

export interface SimulatorOptions { seed?: number; tickSeconds?: number }

export class Simulator {
  devices: Record<string, Device> = {};
  links: Link[] = [];
  externals: External[] = [];
  detector = new BaselineDetector();
  private r: ReturnType<typeof rng>;
  private ipIndex = new Map<string, string>();
  private windows = new Map<string, FlowEvent[][]>();
  private scenarios = new Map<string, { kind: ScenarioKind; remaining: number; target: string }>();
  private cooldown = new Map<string, number>();
  private recentRisk = new Map<string, { risk: number; severity: Severity; tick: number }>();
  private open = new Map<string, { severity: Severity; tick: number }>();
  private seq = 0;
  private tickNo = 0;
  private warming = false;
  readonly tickSeconds: number;

  constructor(opts: SimulatorOptions = {}) {
    this.r = rng(opts.seed ?? 7);
    this.tickSeconds = opts.tickSeconds ?? 1;
    this.build();
  }

  private add(id: string, name: string, type: DeviceType, group: string, ip: string, os: string) {
    this.devices[id] = { id, name, type, group, ip, os, status: 'normal', risk: 0, lastSeen: null,
      bytesIn: 0, bytesOut: 0, connections: 0, online: true, simulated: true };
    this.ipIndex.set(ip, id);
  }
  private link(a: string, b: string) { this.links.push({ source: a, target: b }); }

  private build() {
    const r = this.r;
    this.add('gw-01', 'Edge Gateway 01', 'gateway', 'Core', '10.0.0.1', 'EdgeOS 7.2');
    this.add('gw-02', 'Edge Gateway 02', 'gateway', 'Core', '10.0.0.2', 'EdgeOS 7.2');
    for (const [id, name, ip] of [['rt-core', 'Core Router', '10.0.1.1'], ['rt-dc', 'Data Center Router', '10.10.0.1'],
      ['rt-corp', 'Corporate LAN Router', '10.20.0.1'], ['rt-iot', 'IoT VLAN Router', '10.30.0.1']]) {
      this.add(id, name, 'router', 'Core', ip, 'RouteOS 6.4');
    }
    this.link('gw-01', 'rt-core'); this.link('gw-02', 'rt-core');
    for (const id of ['rt-dc', 'rt-corp', 'rt-iot']) this.link('rt-core', id);
    this.link('rt-dc', 'rt-corp');
    ['auth', 'db-primary', 'db-replica', 'web-01', 'web-02', 'files', 'mail', 'backup', 'ci', 'metrics'].forEach((role, i) => {
      this.add(`srv-${role}`, `${role.toUpperCase()} Server`, 'server', 'Data Center', `10.10.1.${10 + i}`,
        r.pick(['Ubuntu 22.04', 'Debian 12', 'RHEL 9']));
      this.link('rt-dc', `srv-${role}`);
    });
    for (let i = 0; i < 26; i++) {
      const id = `ws-${String(i + 1).padStart(3, '0')}`;
      this.add(id, `Workstation ${String(i + 1).padStart(3, '0')}`, 'computer', 'Corporate LAN', `10.20.2.${20 + i}`,
        r.pick(['Windows 11', 'macOS 14', 'Ubuntu 24.04']));
      this.link('rt-corp', id);
    }
    const iot = ['Camera', 'Thermostat', 'Badge Reader', 'Printer', 'Sensor Hub', 'Smart Display'];
    for (let i = 0; i < 16; i++) {
      const id = `iot-${String(i + 1).padStart(2, '0')}`;
      this.add(id, `${iot[i % iot.length]} ${String(i + 1).padStart(2, '0')}`, 'iot', 'IoT VLAN', `10.30.3.${30 + i}`, 'Embedded Linux');
      this.link('rt-iot', id);
    }
    ['Object Storage', 'Identity Provider', 'CDN Edge', 'Analytics Warehouse', 'SaaS Email'].forEach((svc, i) => {
      const id = `cloud-${String(i + 1).padStart(2, '0')}`;
      this.add(id, svc, 'cloud', 'Cloud', `172.16.${i}.10`, 'Managed service');
      this.link(r.pick(['gw-01', 'gw-02']), id);
    });
    for (let i = 0; i < 24; i++) {
      const prefix = i % 2 === 0 ? '203.0.113' : '198.51.100';
      const [country, countryName, lat, lon] = REGIONS[i % REGIONS.length];
      const ip = `${prefix}.${10 + i * 7}`;
      this.externals.push({ ip, name: `external ${ip}`,
        geo: { country, countryName, lat: lat + (r.next() * 6 - 3), lon: lon + (r.next() * 6 - 3), simulated: true } });
    }
    this.devices['iot-07'].online = false;
  }

  private nextId(prefix: string) { this.seq += 1; return `${prefix}-L${String(this.seq).padStart(7, '0')}`; }

  private flow(ts: number, src: string, dstIp: string, protocol: string, port: number, bytes: number, packets: number): FlowEvent {
    const dev = this.devices[src];
    const dstId = this.ipIndex.get(dstIp) ?? null;
    const ext = dstId ? undefined : this.externals.find((e) => e.ip === dstIp);
    return { id: this.nextId('EV'), ts, deviceId: src, srcIp: dev.ip, dstIp, dstId,
      dstName: dstId ? this.devices[dstId].name : ext?.name ?? dstIp, protocol, port,
      bytes: Math.round(bytes), packets: Math.max(1, Math.round(packets)),
      direction: dstId ? 'internal' : 'outbound', external: !dstId, geo: ext?.geo ?? null, simulated: true };
  }

  private baseline(ts: number): FlowEvent[] {
    const r = this.r;
    const out: FlowEvent[] = [];
    const hour = (ts / 3600) % 24;
    const factor = 0.65 + 0.35 * Math.sin(((hour - 6) / 24) * 2 * Math.PI);
    const servers = Object.keys(this.devices).filter((d) => d.startsWith('srv-'));
    const clouds = Object.keys(this.devices).filter((d) => d.startsWith('cloud-'));
    for (const dev of Object.values(this.devices)) {
      if (!dev.online) continue;
      const lam = RATE[dev.type] * factor;
      const n = Math.floor(lam) + (r.next() < lam - Math.floor(lam) ? 1 : 0);
      for (let k = 0; k < n; k++) {
        let roll = r.next(), acc = 0;
        let proto = PROTOS[dev.type][0];
        for (const p of PROTOS[dev.type]) { acc += p[2]; if (roll <= acc) { proto = p; break; } }
        roll = r.next();
        const dst = (dev.type === 'computer' || dev.type === 'iot') && roll < 0.45 ? this.devices[r.pick(servers)].ip
          : roll < 0.75 && dev.type !== 'cloud' ? this.devices[r.pick(clouds)].ip : r.pick(this.externals.slice(0, 8)).ip;
        const size = r.logNormal(dev.type === 'iot' ? 7 : 9.2, 0.8);
        out.push(this.flow(ts, dev.id, dst, proto[0], proto[1], size, size / (500 + r.next() * 700)));
      }
    }
    return out;
  }

  private scenarioFlows(ts: number): FlowEvent[] {
    const r = this.r;
    const out: FlowEvent[] = [];
    const servers = Object.keys(this.devices).filter((d) => d.startsWith('srv-'));
    for (const [dev, sc] of this.scenarios) {
      if (sc.kind === 'port_scan') {
        const t = this.devices[r.pick(servers)].ip;
        for (let i = r.int(20, 45); i > 0; i--) out.push(this.flow(ts, dev, t, 'TCP', r.int(1, 1024), r.int(60, 180), 1));
      } else if (sc.kind === 'exfiltration') {
        for (let i = r.int(2, 4); i > 0; i--) { const b = r.int(2e6, 9e6); out.push(this.flow(ts, dev, sc.target, 'HTTPS', 443, b, b / 1400)); }
      } else if (sc.kind === 'brute_force') {
        for (let i = r.int(12, 30); i > 0; i--) out.push(this.flow(ts, dev, this.devices['srv-auth'].ip, 'SSH', 22, r.int(300, 900), r.int(4, 9)));
      } else if (sc.kind === 'unusual_protocol') {
        for (let i = r.int(4, 9); i > 0; i--) out.push(this.flow(ts, dev, sc.target, r.pick(['SSH', 'TELNET']), r.pick([22, 23, 2323]), r.int(200, 2000), r.int(3, 12)));
      } else {
        const all = Object.values(this.devices);
        for (let i = 0; i < 18; i++) out.push(this.flow(ts, dev, r.pick(all).ip, 'ICMP', 0, 84, 1));
      }
      sc.remaining -= 1;
      if (sc.remaining <= 0) this.scenarios.delete(dev);
    }
    return out;
  }

  /** Force a scenario (used by tests and the "Inject test scenario" control). */
  inject(deviceId: string, kind: ScenarioKind = 'port_scan', ticks = 10) {
    this.scenarios.set(deviceId, { kind, remaining: ticks, target: this.externals[0].ip });
  }

  warmup(ticks = 120) { for (const _ of this.warmupSteps(ticks)) { /* run to completion */ } }

  /** Same as warmup(), yielding after every tick so a caller can spread it over several frames. */
  *warmupSteps(ticks = 120): Generator<void> {
    this.warming = true;
    const start = Date.now() / 1000 - ticks * this.tickSeconds;
    for (let i = 0; i < ticks; i++) { this.tick(start + i * this.tickSeconds); yield; }
    this.detector.fit();
    this.warming = false;
    for (const d of Object.values(this.devices)) { d.bytesIn = 0; d.bytesOut = 0; d.connections = 0; }
  }

  setAnomalyStatus(id: string, status: string) {
    if (status !== 'open' && status !== 'investigating') this.open.delete(id);
  }

  tick(ts = Date.now() / 1000): TickPayload {
    const r = this.r;
    this.tickNo += 1;
    if (!this.warming) {
      if (r.next() < 0.01) { const d = r.pick(Object.values(this.devices).filter((x) => x.type === 'iot' || x.type === 'computer')); d.online = !d.online; }
      if (this.scenarios.size < 2 && r.next() < 0.035) {
        const kind = r.pick(SCENARIOS);
        const pool = Object.values(this.devices).filter((d) => d.online && !this.scenarios.has(d.id) &&
          (kind === 'unusual_protocol' ? d.type === 'iot' : ['computer', 'server', 'iot'].includes(d.type)));
        if (pool.length) this.inject(r.pick(pool).id, kind, r.int(8, 18));
      }
    }
    const events = [...this.baseline(ts), ...this.scenarioFlows(ts)];
    const per = new Map<string, FlowEvent[]>();
    for (const e of events) per.set(e.deviceId, [...(per.get(e.deviceId) ?? []), e]);
    for (const dev of Object.values(this.devices)) {
      const fs = per.get(dev.id) ?? [];
      const w = this.windows.get(dev.id) ?? [];
      w.push(fs); if (w.length > WINDOW) w.shift();
      this.windows.set(dev.id, w);
      if (fs.length) {
        const b = fs.reduce((s, f) => s + f.bytes, 0);
        dev.lastSeen = ts; dev.bytesOut += b; dev.bytesIn += Math.floor(b * 0.35); dev.connections += fs.length;
      }
    }
    const t0 = performance.now();
    const anomalies = this.detect(ts);
    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    this.updateStatuses();
    return { type: 'tick', metrics: this.metrics(ts, events, latencyMs), events, anomalies,
      devices: Object.values(this.devices).map(({ id, status, risk, lastSeen, bytesIn, bytesOut, connections }) =>
        ({ id, status, risk, lastSeen, bytesIn, bytesOut, connections })) };
  }

  private detect(ts: number): Anomaly[] {
    const out: Anomaly[] = [];
    for (const dev of Object.values(this.devices)) {
      const w = this.windows.get(dev.id) ?? [];
      if (!dev.online || w.length < WINDOW / 2) continue;
      const raw = extractFeatures(w);
      if (raw.connections === 0) continue; // an empty window carries no evidence
      if (!this.detector.ready) { this.detector.observe(dev.id, raw); continue; }
      const s = this.detector.score(dev.id, raw);
      if (!s || !s.flagged || (this.cooldown.get(dev.id) ?? -1e9) + COOLDOWN >= this.tickNo) continue;
      this.cooldown.set(dev.id, this.tickNo);
      out.push(this.makeAnomaly(ts, dev, raw, s, w));
    }
    return out;
  }

  private makeAnomaly(ts: number, dev: Device, raw: Raw, s: NonNullable<ReturnType<BaselineDetector['score']>>, w: FlowEvent[][]): Anomaly {
    const total = s.z.reduce((acc, z) => acc + (Math.abs(z) >= 1 ? Math.abs(z) : 0), 0) || 1;
    const features = FEATURES.map((name, i) => ({ name, label: FEATURE_LABELS[name], value: round(raw[name]),
      baseline: round(s.baseline[i]), z: round(s.z[i], 2), contribution: Math.abs(s.z[i]) >= 1 ? round(Math.abs(s.z[i]) / total) : 0 }))
      .sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    const top = features[0];
    const severity: Severity = s.risk >= 90 ? 'critical' : s.risk >= 75 ? 'high' : s.risk >= 60 ? 'medium' : 'low';
    const related = w.flat().slice(-14);
    const second = Math.abs(features[1]?.z ?? 0) >= 2 ? features[1] : null;
    let explanation = `${dev.name} (${dev.ip}) was scored ${Math.round(s.risk)}/100 because its last ${WINDOW}-second activity window deviated from its own learned baseline. The strongest signal was ${top.label.toLowerCase()}: ${fmtNum(top.value)} observed against a typical ${fmtNum(top.baseline)} (${signed(top.z)}σ).`;
    if (second) explanation += ` ${second.label} was also unusual at ${fmtNum(second.value)} (typical ${fmtNum(second.baseline)}).`;
    explanation += ' This is a statistical deviation from normal behaviour, not a confirmed attack; use the related events to verify.';
    const id = this.nextId('AN');
    this.open.set(id, { severity, tick: this.tickNo });
    this.recentRisk.set(dev.id, { risk: s.risk, severity, tick: this.tickNo });
    const f = top.name as FeatureName;
    return { id, ts, deviceId: dev.id, deviceName: dev.name, severity, riskScore: s.risk, kind: KIND_BY_FEATURE[f], status: 'open',
      expected: `${top.label} ≈ ${fmtNum(top.baseline)} per ${WINDOW}s window`, observed: `${top.label} = ${fmtNum(top.value)} (${signed(top.z)}σ)`,
      explanation, features, relatedEventIds: related.map((e) => e.id), relatedEvents: related,
      steps: [...STEPS_BY_FEATURE[f], 'Document findings and decide whether containment is required under your response policy.'],
      notes: [], geo: [...related].reverse().find((e) => e.geo)?.geo ?? null, detector: this.detector.name, simulated: true };
  }

  private updateStatuses() {
    for (const dev of Object.values(this.devices)) {
      const rr = this.recentRisk.get(dev.id);
      const age = rr ? this.tickNo - rr.tick : 1e9;
      dev.risk = rr ? Math.round(rr.risk * Math.exp(-age / 120) * 10) / 10 : 0;
      const w = this.windows.get(dev.id);
      dev.status = !dev.online ? 'offline' : rr && age < 90 && (rr.severity === 'critical' || rr.severity === 'high') ? 'critical'
        : rr && age < 90 ? 'suspicious' : w && w[w.length - 1]?.length ? 'active' : 'normal';
    }
  }

  private metrics(ts: number, events: FlowEvent[], latencyMs: number): MetricPoint {
    const protocols: Record<string, number> = {};
    for (const e of events) protocols[e.protocol] = (protocols[e.protocol] ?? 0) + 1;
    const out = events.filter((e) => e.direction !== 'inbound').reduce((s, e) => s + e.bytes, 0);
    const devs = Object.values(this.devices);
    const online = devs.filter((d) => d.online).length;
    let sessions = 0;
    for (const w of this.windows.values()) for (const t of w.slice(-5)) sessions += t.length;
    const crit = [...this.open.values()].filter((o) => o.severity === 'critical' || o.severity === 'high').length;
    // recent open alerts weigh more (half-life ~5 min) so health reflects current posture
    let load = 0;
    for (const o of this.open.values()) load += (o.severity === 'critical' || o.severity === 'high' ? 0.12 : 0.03) * 0.5 ** (((this.tickNo - o.tick) * this.tickSeconds) / 300);
    const health = Math.max(0, 100 * Math.exp(-load) - ((devs.length - online) / devs.length) * 20);
    return { ts, bytesInPs: Math.floor((out * 0.35) / this.tickSeconds), bytesOutPs: Math.floor(out / this.tickSeconds),
      eps: events.length / this.tickSeconds, activeSessions: sessions, devicesOnline: online, devicesTotal: devs.length,
      openAnomalies: this.open.size, criticalOpen: crit, health: Math.round(health * 10) / 10, latencyMs, protocols,
      detectorReady: this.detector.ready, simulated: true };
  }
}

function round(v: number, d = 3) { const k = 10 ** d; return Math.round(v * k) / k; }
function signed(v: number) { return `${v >= 0 ? '+' : ''}${v.toFixed(1)}`; }
export function fmtNum(v: number) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  if (a < 1 && v !== 0) return v.toFixed(2);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
