export type DeviceType = 'gateway' | 'router' | 'server' | 'computer' | 'iot' | 'cloud';
export type DeviceStatus = 'normal' | 'active' | 'suspicious' | 'critical' | 'offline';
export type Severity = 'low' | 'medium' | 'high' | 'critical';
export type AnomalyStatus = 'open' | 'investigating' | 'acknowledged' | 'false_positive' | 'resolved';

export interface Geo {
  country: string;
  countryName: string;
  lat: number;
  lon: number;
  simulated: boolean;
}

export interface Device {
  id: string;
  name: string;
  type: DeviceType;
  group: string;
  ip: string;
  os: string;
  status: DeviceStatus;
  risk: number;
  lastSeen: number | null;
  bytesIn: number;
  bytesOut: number;
  connections: number;
  online: boolean;
  simulated: boolean;
}

export interface Link {
  source: string;
  target: string;
}

export interface FlowEvent {
  id: string;
  ts: number; // unix seconds
  deviceId: string;
  srcIp: string;
  dstIp: string;
  dstId: string | null;
  dstName: string;
  protocol: string;
  port: number;
  bytes: number;
  packets: number;
  direction: 'outbound' | 'inbound' | 'internal';
  external: boolean;
  geo: Geo | null;
  simulated: boolean;
}

export interface FeatureContribution {
  name: string;
  label: string;
  value: number;
  baseline: number;
  z: number;
  contribution: number;
}

export interface Note {
  id: string;
  ts: number;
  author: string;
  text: string;
}

export interface Anomaly {
  id: string;
  ts: number;
  deviceId: string;
  deviceName: string;
  severity: Severity;
  riskScore: number;
  kind: string;
  status: AnomalyStatus;
  expected: string;
  observed: string;
  explanation: string;
  features: FeatureContribution[];
  relatedEventIds: string[];
  relatedEvents: FlowEvent[];
  steps: string[];
  notes: Note[];
  geo: Geo | null;
  detector: string;
  simulated: boolean;
}

export interface MetricPoint {
  ts: number;
  bytesInPs: number;
  bytesOutPs: number;
  eps: number;
  activeSessions: number;
  devicesOnline: number;
  devicesTotal: number;
  openAnomalies: number;
  criticalOpen: number;
  health: number;
  latencyMs: number;
  protocols: Record<string, number>;
  detectorReady: boolean;
  simulated: boolean;
  /** 0..1 baseline learning progress (backend only) */
  learning?: number;
  /** unix time of the last contact from a live collector */
  lastIngest?: number | null;
}

export type DeviceDelta = Pick<Device, 'id' | 'status' | 'risk' | 'lastSeen' | 'bytesIn' | 'bytesOut' | 'connections'>;

export interface TickPayload {
  type: 'tick';
  metrics: MetricPoint;
  events: FlowEvent[];
  anomalies: Anomaly[];
  devices: DeviceDelta[];
  /** sent when live monitoring discovers devices */
  topology?: { devices: Device[]; links: Link[] };
}

export interface Snapshot {
  ts: number;
  metrics: MetricPoint;
  devices: { id: string; status: DeviceStatus; risk: number }[];
}

export interface AppNotification {
  id: string;
  ts: number;
  title: string;
  body: string;
  severity: Severity | 'info';
  anomalyId?: string;
  read: boolean;
}

export interface MlEvaluation {
  available: boolean;
  ready: boolean;
  detector: string;
  reason?: string;
  trainedSamples: number;
  features: string[];
  evaluatedWindows: number;
  positives?: number;
  groundTruth: string | null;
  confusion?: { tp: number; fp: number; fn: number; tn: number };
  precision?: number;
  recall?: number;
  f1?: number;
  accuracy?: number;
  auc?: number;
  threshold?: number | string;
  roc?: { fpr: number; tpr: number }[];
  histogram?: { bins: number[]; normal: number[]; anomalous: number[] };
  perScenario?: { scenario: string; windows: number; detected: number; recall: number }[];
}
