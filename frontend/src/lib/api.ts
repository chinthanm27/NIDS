import { useSettings } from './store';
import type { Anomaly, AnomalyStatus, Device, FlowEvent, Link, MetricPoint, MlEvaluation, Note, Snapshot } from './types';

function token() {
  try { return sessionStorage.getItem('ns-token'); } catch { return null; }
}

let onUnauthorized: () => void = () => {};
/** Called when the API rejects our session (expired or missing). */
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function req<T>(path: string, init: RequestInit = {}, timeoutMs = 4000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const tk = token();
  try {
    const res = await fetch(useSettings.getState().apiUrl + path, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}), ...init.headers },
    });
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized();
      const detail = await res.json().then((b) => b?.detail, () => null);
      throw new Error(`${res.status} ${typeof detail === 'string' ? detail : res.statusText || 'Request failed'}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export interface Health { status: string; mode: 'demo' | 'live'; simulated: boolean; detectorReady: boolean; db: 'ok' | 'error'; dbError: string | null; authRequired: boolean; signupOpen: boolean; hasUsers: boolean; onlineAccounts?: boolean }
export interface Session { token: string; user: { email: string; name: string } }

export interface MonitorStatus { available: boolean; state: 'stopped' | 'starting' | 'running' | 'failed'; managed: boolean; error: string | null }

export const api = {
  health: () => req<Health>('/api/health', {}, 2500),
  login: (email: string, password: string) =>
    req<Session>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, 12000),
  register: (name: string, email: string, password: string) =>
    req<Session>('/api/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) }, 12000),
  topology: () => req<{ devices: Device[]; links: Link[] }>('/api/topology'),
  events: (limit = 500) => req<FlowEvent[]>(`/api/events?limit=${limit}`),
  anomalies: () => req<Anomaly[]>('/api/anomalies?limit=300'),
  timeseries: (minutes: number) => req<MetricPoint[]>(`/api/metrics/timeseries?minutes=${minutes}`),
  replay: (minutes: number) => req<Snapshot[]>(`/api/replay?minutes=${minutes}`, {}, 10000),
  monitor: () => req<MonitorStatus>('/api/monitor'),
  startMonitor: () => req<MonitorStatus>('/api/monitor/start', { method: 'POST' }, 8000),
  stopMonitor: () => req<MonitorStatus>('/api/monitor/stop', { method: 'POST' }, 10000),
  ml: () => req<MlEvaluation>('/api/ml/metrics'),
  patchAnomaly: (id: string, status: AnomalyStatus) => req<Anomaly>(`/api/anomalies/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  addNote: (id: string, text: string, author: string) =>
    req<Note>(`/api/anomalies/${id}/notes`, { method: 'POST', body: JSON.stringify({ text, author }) }),
};
