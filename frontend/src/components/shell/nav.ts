import {
  Activity, Bell, BrainCircuit, FileText, Globe2, History, LayoutDashboard, Network, Radar, Server, Settings, Siren, Sparkles,
} from 'lucide-react';

export const NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, key: 'o' },
  { href: '/monitoring', label: 'Live Monitoring', icon: Activity, key: 'm' },
  { href: '/explorer', label: '3D Network Explorer', icon: Network, key: 'e' },
  { href: '/threats', label: 'Threat Intelligence', icon: Globe2, key: 't' },
  { href: '/anomalies', label: 'Anomaly Detection', icon: Radar, key: 'a' },
  { href: '/devices', label: 'Device Management', icon: Server, key: 'd' },
  { href: '/incidents', label: 'Incident Investigation', icon: Siren, key: 'i' },
  { href: '/assistant', label: 'AI Security Assistant', icon: Sparkles, key: 'c' },
  { href: '/ml', label: 'ML Analytics', icon: BrainCircuit, key: 'l' },
  { href: '/replay', label: 'Historical Replay', icon: History, key: 'h' },
  { href: '/reports', label: 'Reports', icon: FileText, key: 'r' },
  { href: '/notifications', label: 'Notifications', icon: Bell, key: 'n' },
  { href: '/settings', label: 'Settings', icon: Settings, key: 's' },
] as const;
