/**
 * Grounded security assistant. It answers only from the events, anomalies and
 * devices currently held in the client store and cites them as references. It
 * never invents incidents: when data is missing it says so.
 */
import type { Anomaly, Device, FlowEvent } from './types';
import { fmtBytes, fmtTime, SEVERITY_LABEL, SEVERITY_ORDER } from './format';

export interface Ref { type: 'anomaly' | 'device'; id: string; label: string }
export interface Answer { text: string; refs: Ref[] }
export interface AssistantContext {
  anomalies: Anomaly[];
  devices: Record<string, Device>;
  events: FlowEvent[];
  sessionStart: number;
  selectedAnomalyId?: string | null;
  now?: number;
}

export const SUGGESTIONS = [
  'What happened in the last 24 hours?',
  'Why was this device flagged?',
  'Which devices have unusual activity?',
  "Summarize today's security alerts.",
  'Explain this anomaly in simple language.',
];

const aRef = (a: Anomaly): Ref => ({ type: 'anomaly', id: a.id, label: `${a.id} · ${a.deviceName}` });
const dRef = (d: Device): Ref => ({ type: 'device', id: d.id, label: d.name });

function coverage(ctx: AssistantContext, sinceTs: number) {
  const now = ctx.now ?? Date.now() / 1000;
  const oldest = Math.min(ctx.sessionStart, ...ctx.anomalies.map((a) => a.ts), ...ctx.events.slice(-1).map((e) => e.ts));
  const covered = now - Math.max(oldest, sinceTs);
  return covered < (now - sinceTs) - 60
    ? `Note: this console only holds data from the last ${Math.max(1, Math.round(covered / 60))} minutes, so the summary covers that period, not the full window you asked about.`
    : '';
}

function summary(ctx: AssistantContext, hours: number, label: string): Answer {
  const now = ctx.now ?? Date.now() / 1000;
  const since = now - hours * 3600;
  const list = ctx.anomalies.filter((a) => a.ts >= since);
  if (!list.length) return { text: `No anomalies were recorded ${label}. ${coverage(ctx, since)}`.trim(), refs: [] };
  const bySev = SEVERITY_ORDER.map((s) => [s, list.filter((a) => a.severity === s).length] as const).filter(([, n]) => n);
  const byKind = new Map<string, number>();
  for (const a of list) byKind.set(a.kind, (byKind.get(a.kind) ?? 0) + 1);
  const byDev = new Map<string, Anomaly[]>();
  for (const a of list) byDev.set(a.deviceId, [...(byDev.get(a.deviceId) ?? []), a]);
  const topDevs = [...byDev.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3);
  const open = list.filter((a) => a.status === 'open' || a.status === 'investigating').length;
  const worst = [...list].sort((a, b) => b.riskScore - a.riskScore).slice(0, 3);
  const lines = [
    `**${list.length} anomalies** ${label}: ${bySev.map(([s, n]) => `${n} ${SEVERITY_LABEL[s].toLowerCase()}`).join(', ')}. ${open} still need attention.`,
    `Most common patterns: ${[...byKind.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k} (${n})`).join(', ')}.`,
    `Most affected devices: ${topDevs.map(([id, as]) => `${ctx.devices[id]?.name ?? id} (${as.length})`).join(', ')}.`,
    `Highest-risk findings: ${worst.map((a) => `${a.id} on ${a.deviceName} at ${fmtTime(a.ts)} (risk ${Math.round(a.riskScore)})`).join('; ')}.`,
  ];
  const cov = coverage(ctx, since);
  if (cov) lines.push(cov);
  if (list.some((a) => a.simulated)) lines.push('_These anomalies come from simulated demo traffic._');
  return { text: lines.join('\n\n'), refs: worst.map(aRef) };
}

function findAnomaly(q: string, ctx: AssistantContext): Anomaly | undefined {
  const idMatch = q.match(/AN-[A-Z0-9]+/i);
  if (idMatch) return ctx.anomalies.find((a) => a.id.toLowerCase() === idMatch[0].toLowerCase());
  const dev = findDevice(q, ctx);
  if (dev) return ctx.anomalies.find((a) => a.deviceId === dev.id);
  if (ctx.selectedAnomalyId) return ctx.anomalies.find((a) => a.id === ctx.selectedAnomalyId);
  return ctx.anomalies[0];
}

function findDevice(q: string, ctx: AssistantContext): Device | undefined {
  const lq = q.toLowerCase();
  return Object.values(ctx.devices).find((d) => lq.includes(d.name.toLowerCase()) || lq.includes(d.id.toLowerCase()) || lq.includes(d.ip));
}

function whyFlagged(q: string, ctx: AssistantContext): Answer {
  const a = findAnomaly(q, ctx);
  if (!a) return { text: 'There are no flagged anomalies in the current data, so there is nothing to explain yet.', refs: [] };
  const top = a.features.filter((f) => Math.abs(f.z) >= 2).slice(0, 3);
  const text = [
    `**${a.deviceName}** was flagged as _${a.kind}_ (${a.id}, ${SEVERITY_LABEL[a.severity].toLowerCase()} severity, risk ${Math.round(a.riskScore)}/100) at ${fmtTime(a.ts)}.`,
    `Expected: ${a.expected}. Observed: ${a.observed}.`,
    top.length ? `Contributing signals:\n${top.map((f) => `- ${f.label}: ${f.value.toLocaleString()} vs typical ${f.baseline.toLocaleString()} (${f.z > 0 ? '+' : ''}${f.z.toFixed(1)}σ)`).join('\n')}` : '',
    `Detector: ${a.detector}. ${a.relatedEvents.length} related flow events are attached for verification.`,
    `Status: ${a.status.replace('_', ' ')}.`,
  ].filter(Boolean).join('\n\n');
  return { text, refs: [aRef(a), ...(ctx.devices[a.deviceId] ? [dRef(ctx.devices[a.deviceId])] : [])] };
}

function unusual(ctx: AssistantContext): Answer {
  const devs = Object.values(ctx.devices).filter((d) => d.status === 'critical' || d.status === 'suspicious' || d.risk > 20)
    .sort((a, b) => b.risk - a.risk).slice(0, 6);
  if (!devs.length) return { text: 'No devices currently show unusual activity. All online devices are within their learned baselines.', refs: [] };
  const lines = devs.map((d) => {
    const last = ctx.anomalies.find((a) => a.deviceId === d.id);
    return `- **${d.name}** (${d.ip}) — ${d.status}, current risk ${Math.round(d.risk)}${last ? `; last finding: ${last.kind} at ${fmtTime(last.ts)}` : ''}`;
  });
  return { text: `${devs.length} device${devs.length > 1 ? 's' : ''} show unusual activity right now:\n\n${lines.join('\n')}`, refs: devs.map(dRef) };
}

function simple(q: string, ctx: AssistantContext): Answer {
  const a = findAnomaly(q, ctx);
  if (!a) return { text: 'There is no anomaly selected or recorded yet to explain.', refs: [] };
  const top = a.features[0];
  const ratio = top.baseline > 0 ? top.value / top.baseline : null;
  const plain: Record<string, string> = {
    distinct_ports: 'knocked on many different "doors" (network ports) of other machines in a short time — the kind of thing a scanner does',
    bytes_out: 'sent much more data out of the network than it normally does',
    bytes_in: 'received much more data than it normally does',
    ssh_attempts: 'tried to open remote-login sessions (SSH/Telnet) far more often than usual',
    distinct_destinations: 'talked to many more different machines than usual',
    external_ratio: 'sent an unusually large share of its traffic to the internet',
    connections: 'opened a burst of connections well above its normal rate',
    avg_packet_size: 'sent packets with an unusual size profile',
  };
  const text = `In plain terms: **${a.deviceName}** ${plain[top.name] ?? 'behaved differently from usual'}${ratio && ratio > 1.5 ? ` — about ${ratio.toFixed(ratio > 10 ? 0 : 1)}× its normal level` : ''}. ` +
    `The system learned what "normal" looks like for this device and this window stood out. That does not prove an attack — it could be a legitimate tool or update — so the next step is to check the related events and confirm with the device owner.`;
  return { text, refs: [aRef(a)] };
}

function topTalkers(ctx: AssistantContext): Answer {
  const by = new Map<string, number>();
  for (const e of ctx.events) by.set(e.deviceId, (by.get(e.deviceId) ?? 0) + e.bytes);
  const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!top.length) return { text: 'No flow events have been received yet.', refs: [] };
  return {
    text: `Top talkers across the ${ctx.events.length} most recent flows:\n\n${top.map(([id, b], i) => `${i + 1}. ${ctx.devices[id]?.name ?? id} — ${fmtBytes(b)}`).join('\n')}`,
    refs: top.flatMap(([id]) => (ctx.devices[id] ? [dRef(ctx.devices[id])] : [])),
  };
}

export function answer(question: string, ctx: AssistantContext): Answer {
  const q = question.toLowerCase();
  if (/(24 ?h|last day|yesterday|what happened)/.test(q)) return summary(ctx, 24, 'in the last 24 hours');
  if (/(today|summar)/.test(q)) {
    const now = new Date((ctx.now ?? Date.now() / 1000) * 1000);
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000;
    return summary(ctx, ((ctx.now ?? Date.now() / 1000) - midnight) / 3600, 'today');
  }
  if (/(simple|plain|eli5|layman)/.test(q)) return simple(question, ctx);
  if (/(why|flagged|explain)/.test(q)) return whyFlagged(question, ctx);
  if (/(unusual|suspicious|risky|which devices)/.test(q)) return unusual(ctx);
  if (/(top talker|bandwidth|most traffic)/.test(q)) return topTalkers(ctx);
  const dev = findDevice(question, ctx);
  if (dev) {
    const as = ctx.anomalies.filter((a) => a.deviceId === dev.id);
    return { text: `**${dev.name}** (${dev.ip}, ${dev.os}) is ${dev.status} with risk ${Math.round(dev.risk)}. It has ${as.length} recorded anomal${as.length === 1 ? 'y' : 'ies'} in this session${as[0] ? `, most recently ${as[0].kind} at ${fmtTime(as[0].ts)}` : ''}.`, refs: [dRef(dev), ...as.slice(0, 3).map(aRef)] };
  }
  return {
    text: `I can answer questions about the network data in this console. Try:\n\n${SUGGESTIONS.map((s) => `- ${s}`).join('\n')}\n- Who are the top talkers?\n- Ask about a device by name, e.g. "Workstation 004".`,
    refs: [],
  };
}
