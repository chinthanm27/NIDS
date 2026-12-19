'use client';
/**
 * Data controller. Tries the FastAPI backend (REST + WebSocket); if it is not
 * reachable, runs the in-browser Simulator. The active source is always shown
 * in the UI so simulated data is never mistaken for live data.
 */
import { api, setUnauthorizedHandler } from './api';
import { useMonitor } from './monitor';
import { Simulator } from './sim/simulator';
import { useData, useSettings, useUi } from './store';
import type { AnomalyStatus, Note, TickPayload } from './types';
import { playAlert } from './sound';

let started = false;
let sim: Simulator | null = null;
let simTimer: ReturnType<typeof setInterval> | null = null;
let ws: WebSocket | null = null;
let wsRetry = 0;
let wsTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;

function onTick(t: TickPayload) {
  useData.getState().ingest(t);
  if (useSettings.getState().sound && t.anomalies.some((a) => a.severity === 'critical')) playAlert();
}

export function stopEngine() {
  if (simTimer) clearInterval(simTimer);
  if (wsTimer) clearTimeout(wsTimer);
  if (pingTimer) clearInterval(pingTimer);
  simTimer = wsTimer = pingTimer = null;
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  sim = null;
  started = false;
}

const stored = (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } };

/** Sign out: drop credentials and every trace of the previous session's data from this tab. */
export function endSession() {
  stopEngine();
  try { ['ns-user', 'ns-token', 'ns-booted', 'ns-run-asked'].forEach((k) => sessionStorage.removeItem(k)); } catch { /* storage blocked */ }
  useData.getState().reset();
  useMonitor.setState({ status: null, panelOpen: false, error: null });
  useUi.setState({ user: null, selectedAnomalyId: null });
}

function requireSignIn() {
  if (window.location.pathname === '/login') return;
  const next = window.location.pathname;
  endSession();
  window.location.replace(`/login?next=${encodeURIComponent(next)}`);
}
setUnauthorizedHandler(requireSignIn);

export async function startEngine(force?: 'backend' | 'local') {
  if (started && !force) return;
  stopEngine();
  started = true;
  const pref = force ?? useSettings.getState().sourcePref;
  const d = useData.getState();
  d.setConnection('connecting');
  if (pref !== 'local') {
    try {
      const health = await api.health();
      if (health.authRequired && !stored('ns-token')) return requireSignIn();
      d.setBoot('api');
      const [topo, anomalies, metrics, events] = await Promise.all([
        api.topology(), api.anomalies(), api.timeseries(15), api.events(400),
      ]);
      d.init({ source: 'backend', devices: topo.devices, links: topo.links, anomalies, metrics, events,
        backendMode: health.mode, dbStatus: health.db });
      d.setBoot('topology');
      d.setBoot('baseline');
      connectWs();
      return;
    } catch (err) {
      if (!started) return; // sent to the sign-in page meanwhile
      if (pref === 'backend') {
        d.setConnection('offline', `Backend unreachable at ${useSettings.getState().apiUrl}`);
        d.setBoot('api'); d.setBoot('topology'); d.setBoot('baseline'); d.setBoot('stream');
        return;
      }
    }
  }
  startLocal();
}

function startLocal() {
  const d = useData.getState();
  d.setBoot('api');
  sim = new Simulator({ seed: Math.floor(Math.random() * 1e6) });
  d.init({ source: 'local', devices: Object.values(sim.devices), links: sim.links });
  d.setBoot('topology');
  // learn the baseline in ~4 ms slices so the entrance animation keeps its frame rate
  const current = sim;
  const steps = current.warmupSteps(120);
  const slice = () => {
    if (sim !== current) return; // stopped or replaced meanwhile
    const end = performance.now() + 4;
    while (performance.now() < end) if (steps.next().done) return finish();
    setTimeout(slice, 8);
  };
  const finish = () => {
    d.setBoot('baseline');
    d.setConnection('online');
    d.setBoot('stream');
    simTimer = setInterval(() => sim && onTick(sim.tick()), current.tickSeconds * 1000);
  };
  setTimeout(slice, 30);
}

function connectWs() {
  const d = useData.getState();
  const url = useSettings.getState().apiUrl.replace(/^http/, 'ws') + '/ws/stream?token=' + encodeURIComponent(stored('ns-token') ?? '');
  ws = new WebSocket(url);
  ws.onopen = () => {
    wsRetry = 0;
    d.setConnection('online');
    d.setBoot('stream');
    pingTimer = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send('ping'), 20000);
  };
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.type === 'hello' && data.mode !== useData.getState().backendMode) startEngine('backend'); // API restarted in another mode
    else if (data.type === 'tick') onTick(data as TickPayload);
    else if (data.type === 'anomaly_update') useData.getState().patchAnomaly(data.anomaly.id, { status: data.anomaly.status });
  };
  ws.onclose = (ev) => {
    if (ev.code === 4401) return requireSignIn();
    if (pingTimer) clearInterval(pingTimer);
    wsRetry += 1;
    d.setBoot('stream');
    d.setConnection(wsRetry > 5 ? 'offline' : 'reconnecting', wsRetry > 5 ? 'Lost connection to the event stream' : null);
    wsTimer = setTimeout(connectWs, Math.min(15000, 1000 * 2 ** Math.min(wsRetry, 4)));
  };
}

/** Status changes and notes are persisted to the backend when it is the data source. */
export async function setAnomalyStatus(id: string, status: AnomalyStatus) {
  const d = useData.getState();
  const prev = d.anomalies.find((a) => a.id === id)?.status;
  d.patchAnomaly(id, { status });
  sim?.setAnomalyStatus(id, status);
  if (d.source === 'backend') {
    try { await api.patchAnomaly(id, status); } catch {
      if (prev) d.patchAnomaly(id, { status: prev });
      d.notify({ title: 'Could not save status', body: `Backend rejected the update for ${id}`, severity: 'info' });
    }
  }
}

export async function addAnomalyNote(id: string, text: string, author: string) {
  const d = useData.getState();
  let note: Note = { id: Math.random().toString(36).slice(2, 10), ts: Date.now() / 1000, author, text };
  if (d.source === 'backend') {
    try { note = await api.addNote(id, text, author); } catch {
      d.notify({ title: 'Note saved locally only', body: 'The backend could not be reached.', severity: 'info' });
    }
  }
  d.addNote(id, note);
}

export function injectTestScenario(deviceId: string) {
  if (!sim) return false;
  sim.inject(deviceId, 'port_scan', 10);
  return true;
}
