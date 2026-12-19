'use client';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  Anomaly, AnomalyStatus, AppNotification, Device, FlowEvent, Link, MetricPoint, Note, Snapshot, TickPayload,
} from './types';

export const EVENT_CAP = 2000;
export const METRIC_CAP = 3600;
export const HISTORY_CAP = 1800;
export const ANOMALY_CAP = 500;

// ----------------------------------------------------------------- settings
export type Theme = 'dark' | 'light' | 'system';
export type Quality = 'auto' | 'high' | 'low';
export type SourcePref = 'auto' | 'backend' | 'local';

export interface SettingsState {
  theme: Theme;
  accent: 'cyan' | 'violet' | 'emerald' | 'amber';
  quality: Quality;
  lowPerformance: boolean;
  reducedMotion: 'system' | 'on' | 'off';
  sound: boolean;
  environment: 'production' | 'staging' | 'lab';
  apiUrl: string;
  sourcePref: SourcePref;
  homeGeo: { lat: number; lon: number; label: string };
  dashboardOrder: string[];
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
}

export const DEFAULT_CARD_ORDER = ['traffic', 'devices', 'sessions', 'anomalies', 'critical', 'health', 'latency', 'eps'];

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'dark',
      accent: 'cyan',
      quality: 'auto',
      lowPerformance: false,
      reducedMotion: 'system',
      sound: false, // muted by default
      environment: 'production',
      apiUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000',
      sourcePref: 'auto',
      homeGeo: { lat: 48, lon: 10, label: 'Monitored network (location not configured)' },
      dashboardOrder: DEFAULT_CARD_ORDER,
      set: (patch) => set(patch),
    }),
    { name: 'netsentinel-settings', storage: createJSONStorage(() => localStorage), skipHydration: true },
  ),
);

// --------------------------------------------------------------------- data
export type Source = 'backend' | 'local';
export type Connection = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface BootStep { id: string; label: string; done: boolean }

interface DataState {
  source: Source | null;
  connection: Connection;
  backendMode: 'demo' | 'live' | null;
  dbStatus: 'ok' | 'error' | null;
  error: string | null;
  boot: BootStep[];
  ready: boolean;
  devices: Record<string, Device>;
  links: Link[];
  events: FlowEvent[];
  anomalies: Anomaly[];
  metrics: MetricPoint[];
  history: Snapshot[];
  notifications: AppNotification[];
  totalBytes: number;
  totalAnomalies: number;
  paused: boolean;
  sessionStart: number;

  setBoot: (id: string, done?: boolean) => void;
  /** forget everything from the previous session */
  reset: () => void;
  setConnection: (c: Connection, error?: string | null) => void;
  init: (p: { source: Source; devices: Device[]; links: Link[]; events?: FlowEvent[]; anomalies?: Anomaly[];
    metrics?: MetricPoint[]; backendMode?: 'demo' | 'live' | null; dbStatus?: 'ok' | 'error' | null }) => void;
  ingest: (t: TickPayload) => void;
  patchAnomaly: (id: string, patch: Partial<Anomaly>) => void;
  addNote: (id: string, note: Note) => void;
  setPaused: (p: boolean) => void;
  notify: (n: Omit<AppNotification, 'id' | 'ts' | 'read'>) => void;
  markRead: (id?: string) => void;
  clearNotifications: () => void;
}

const BOOT: BootStep[] = [
  { id: 'ui', label: 'Interface loaded', done: true },
  { id: 'api', label: 'Locating data source', done: false },
  { id: 'topology', label: 'Loading network topology', done: false },
  { id: 'baseline', label: 'Calibrating detector baseline', done: false },
  { id: 'stream', label: 'Opening event stream', done: false },
];

let nid = 0;
const nextNid = () => `N${Date.now().toString(36)}${(nid++).toString(36)}`;

export const useData = create<DataState>()((set, get) => ({
  source: null,
  connection: 'idle',
  backendMode: null,
  dbStatus: null,
  error: null,
  boot: BOOT,
  ready: false,
  devices: {},
  links: [],
  events: [],
  anomalies: [],
  metrics: [],
  history: [],
  notifications: [],
  totalBytes: 0,
  totalAnomalies: 0,
  paused: false,
  sessionStart: Date.now() / 1000,

  setBoot: (id, done = true) => set((s) => {
    const boot = s.boot.map((b) => (b.id === id ? { ...b, done } : b));
    return { boot, ready: boot.every((b) => b.done) };
  }),
  reset: () => set({
    source: null, connection: 'idle', backendMode: null, dbStatus: null, error: null, boot: BOOT, ready: false, devices: {}, links: [],
    events: [], anomalies: [], metrics: [], history: [], notifications: [], totalBytes: 0, totalAnomalies: 0, paused: false, sessionStart: Date.now() / 1000,
  }),
  setConnection: (connection, error = null) => set({ connection, error }),
  init: (p) => set(() => ({
    source: p.source,
    devices: Object.fromEntries(p.devices.map((d) => [d.id, d])),
    links: p.links,
    events: (p.events ?? []).slice(0, EVENT_CAP),
    anomalies: (p.anomalies ?? []).slice(0, ANOMALY_CAP),
    metrics: (p.metrics ?? []).slice(-METRIC_CAP),
    history: [],
    totalAnomalies: p.anomalies?.length ?? 0,
    backendMode: p.backendMode ?? null,
    dbStatus: p.dbStatus ?? null,
  })),
  ingest: (t) => {
    if (get().paused) return;
    set((s) => {
      const devices = { ...s.devices };
      for (const d of t.topology?.devices ?? []) devices[d.id] = d;
      for (const d of t.devices) if (devices[d.id]) devices[d.id] = { ...devices[d.id], ...d, online: d.status !== 'offline' };
      const events = [...t.events.slice().reverse(), ...s.events].slice(0, EVENT_CAP);
      const anomalies = [...t.anomalies.slice().reverse(), ...s.anomalies].slice(0, ANOMALY_CAP);
      const metrics = [...s.metrics, t.metrics].slice(-METRIC_CAP);
      const history = [...s.history, { ts: t.metrics.ts, metrics: t.metrics,
        devices: t.devices.map((d) => ({ id: d.id, status: d.status, risk: d.risk })) }].slice(-HISTORY_CAP);
      const notes = t.anomalies.filter((a) => a.severity === 'critical' || a.severity === 'high').map((a): AppNotification => ({
        id: nextNid(), ts: a.ts, read: false, severity: a.severity, anomalyId: a.id,
        title: `${a.severity === 'critical' ? 'Critical' : 'High'} · ${a.kind}`, body: `${a.deviceName} · risk ${Math.round(a.riskScore)}`,
      }));
      return {
        devices, events, anomalies, metrics, history,
        links: t.topology?.links ?? s.links,
        notifications: [...notes, ...s.notifications].slice(0, 200),
        totalBytes: s.totalBytes + t.metrics.bytesInPs + t.metrics.bytesOutPs,
        totalAnomalies: s.totalAnomalies + t.anomalies.length,
      };
    });
  },
  patchAnomaly: (id, patch) => set((s) => ({ anomalies: s.anomalies.map((a) => (a.id === id ? { ...a, ...patch } : a)) })),
  addNote: (id, note) => set((s) => ({ anomalies: s.anomalies.map((a) => (a.id === id ? { ...a, notes: [...a.notes, note] } : a)) })),
  setPaused: (paused) => set({ paused }),
  notify: (n) => set((s) => ({ notifications: [{ ...n, id: nextNid(), ts: Date.now() / 1000, read: false }, ...s.notifications].slice(0, 200) })),
  markRead: (id) => set((s) => ({ notifications: s.notifications.map((n) => (!id || n.id === id ? { ...n, read: true } : n)) })),
  clearNotifications: () => set({ notifications: [] }),
}));

// ----------------------------------------------------------------------- ui
interface UiState {
  sidebarCollapsed: boolean;
  paletteOpen: boolean;
  notificationsOpen: boolean;
  assistantOpen: boolean;
  shortcutsOpen: boolean;
  focusMode: boolean;
  socMode: boolean;
  selectedAnomalyId: string | null;
  /** the entrance animation is on screen; heavy views wait for it */
  introActive: boolean;
  user: { name: string; email: string; demo: boolean } | null;
  set: (patch: Partial<Omit<UiState, 'set'>>) => void;
  openAnomaly: (id: string | null) => void;
}

export const useUi = create<UiState>()((set) => ({
  sidebarCollapsed: false,
  paletteOpen: false,
  notificationsOpen: false,
  assistantOpen: false,
  shortcutsOpen: false,
  focusMode: false,
  socMode: false,
  selectedAnomalyId: null,
  introActive: true, // until BootSequence decides, so heavy views never mount behind the entrance
  user: null,
  set: (patch) => set(patch),
  openAnomaly: (selectedAnomalyId) => set({ selectedAnomalyId }),
}));
