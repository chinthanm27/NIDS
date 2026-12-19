'use client';
import clsx from 'clsx';
import { useMemo } from 'react';
import { forceLayout } from '@/lib/graph/force';
import { DEVICE_STATUS_LABEL, STATUS_HEX } from '@/lib/format';
import type { Device, DeviceStatus, Link } from '@/lib/types';

/** SVG topology. Used as the no-WebGL fallback, in replay, and as a dashboard preview. */
export function Topology2D({ devices, links, statuses, selectedId, onSelect, highlight, className, labels }: {
  devices: Device[]; links: Link[]; statuses?: Record<string, DeviceStatus>; selectedId?: string | null;
  onSelect?: (id: string) => void; highlight?: Set<string>; className?: string; labels?: boolean;
}) {
  const ids = useMemo(() => devices.map((d) => d.id).join(), [devices]);
  const pos = useMemo(() => forceLayout(devices.map((d) => ({ id: d.id, group: d.group })), links, { dims: 2, iterations: 220 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids, links]);
  const pts = Object.values(pos);
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = 2;
  const minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad, w = Math.max(...xs) - minX + pad, h = Math.max(...ys) - minY + pad;
  const status = (d: Device) => statuses?.[d.id] ?? d.status;
  const dim = highlight && highlight.size > 0;
  return (
    <svg viewBox={`${minX} ${minY} ${w} ${h}`} className={clsx('h-full w-full', className)} role="img" aria-label="Network topology diagram">
      {links.map((l, i) => {
        const a = pos[l.source], b = pos[l.target];
        if (!a || !b) return null;
        const hot = highlight?.has(l.source) && highlight?.has(l.target);
        return <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={hot ? 'rgb(var(--accent))' : 'rgb(var(--line) / .25)'} strokeWidth={hot ? 0.12 : 0.06} opacity={dim && !hot ? 0.3 : 1} />;
      })}
      {devices.map((d) => {
        const p = pos[d.id];
        const s = status(d);
        const r = d.type === 'gateway' || d.type === 'router' ? 0.55 : d.type === 'server' || d.type === 'cloud' ? 0.42 : 0.3;
        return (
          <g key={d.id} transform={`translate(${p[0]} ${p[1]})`} opacity={dim && !highlight!.has(d.id) ? 0.3 : 1}
            onClick={onSelect ? () => onSelect(d.id) : undefined} className={onSelect ? 'cursor-pointer' : undefined}>
            <title>{`${d.name} — ${DEVICE_STATUS_LABEL[s]}`}</title>
            {(s === 'critical' || s === 'suspicious') && (
              <circle r={r * 2.2} fill="none" stroke={STATUS_HEX[s]} strokeWidth={0.08} opacity={0.7}>
                <animate attributeName="r" values={`${r * 1.2};${r * 3}`} dur="1.6s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.8;0" dur="1.6s" repeatCount="indefinite" />
              </circle>
            )}
            {s === 'critical' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} fill={STATUS_HEX[s]} />
              : s === 'suspicious' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} fill={STATUS_HEX[s]} transform="rotate(45)" />
                : <circle r={r} fill={STATUS_HEX[s]} />}
            {d.id === selectedId && <circle r={r * 1.9} fill="none" stroke="rgb(var(--fg))" strokeWidth={0.1} />}
            {labels && (d.type === 'router' || d.type === 'gateway' || d.id === selectedId) && (
              <text y={r + 0.9} textAnchor="middle" fontSize={0.62} fill="rgb(var(--muted))" fontFamily="var(--font-mono)">{d.name}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
