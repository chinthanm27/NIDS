export const FEATURES = [
  'connections', 'bytes_out', 'bytes_in', 'distinct_ports',
  'distinct_destinations', 'external_ratio', 'ssh_attempts', 'avg_packet_size',
] as const;
export type FeatureName = (typeof FEATURES)[number];

export const FEATURE_LABELS: Record<FeatureName, string> = {
  connections: 'Connections',
  bytes_out: 'Outbound bytes',
  bytes_in: 'Inbound bytes',
  distinct_ports: 'Distinct destination ports',
  distinct_destinations: 'Distinct destinations',
  external_ratio: 'External traffic ratio',
  ssh_attempts: 'SSH/Telnet attempts',
  avg_packet_size: 'Average packet size',
};

export const KIND_BY_FEATURE: Record<FeatureName, string> = {
  distinct_ports: 'Port scanning pattern',
  bytes_out: 'Unusual outbound data volume',
  bytes_in: 'Unusual inbound data volume',
  ssh_attempts: 'Repeated SSH/Telnet attempts',
  distinct_destinations: 'Connection fan-out',
  external_ratio: 'Unusual external communication',
  connections: 'Connection burst',
  avg_packet_size: 'Abnormal packet size profile',
};

export const STEPS_BY_FEATURE: Record<FeatureName, string[]> = {
  distinct_ports: [
    'Review the destination port list in the related events for sequential or sweeping patterns.',
    'Confirm whether an authorised vulnerability scanner or inventory tool runs on this host.',
    'Check endpoint telemetry for newly started processes around the first flagged event.',
  ],
  bytes_out: [
    'Identify the destination of the largest outbound flows and verify it is a sanctioned service.',
    "Compare transfer volume with this device's normal backup or sync schedule.",
    'Review which user session or process was active during the transfer window.',
  ],
  bytes_in: [
    'Identify the source of inbound volume and confirm it matches expected downloads or updates.',
    'Check for large file writes on the host during the flagged window.',
  ],
  ssh_attempts: [
    'Review authentication logs on the destination host for failed logins in this window.',
    'Confirm whether this device is expected to initiate SSH/Telnet sessions at all.',
    'Verify that credentials used by this device have not been changed or shared.',
  ],
  distinct_destinations: [
    'List the distinct destinations contacted and look for unfamiliar internal hosts.',
    'Check whether a discovery or monitoring agent is installed on this device.',
  ],
  external_ratio: [
    'Review the external destinations and their reputation in your threat intelligence sources.',
    "Confirm the device's role requires direct internet access.",
  ],
  connections: [
    'Correlate the connection spike with scheduled jobs or user activity on the device.',
    'Inspect the protocol mix of the burst in the related events table.',
  ],
  avg_packet_size: [
    'Inspect payload sizes in the related events for padding or tunnelling patterns.',
    "Compare against the application protocol's typical packet profile.",
  ],
};
