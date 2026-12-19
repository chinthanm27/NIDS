import { describe, expect, it } from 'vitest';
import { Simulator, extractFeatures } from '../sim/simulator';

describe('Simulator', () => {
  it('builds a consistent topology', () => {
    const s = new Simulator({ seed: 1 });
    const ids = new Set(Object.keys(s.devices));
    expect(ids.size).toBeGreaterThan(50);
    for (const l of s.links) { expect(ids.has(l.source)).toBe(true); expect(ids.has(l.target)).toBe(true); }
  });

  it('labels every record as simulated and only uses documentation IP ranges externally', () => {
    const s = new Simulator({ seed: 2 });
    s.warmup(60);
    const t = s.tick();
    expect(t.events.length).toBeGreaterThan(0);
    for (const e of t.events) {
      expect(e.simulated).toBe(true);
      if (e.external) expect(e.dstIp.startsWith('203.0.113.') || e.dstIp.startsWith('198.51.100.')).toBe(true);
      if (e.geo) expect(e.geo.simulated).toBe(true);
    }
  });

  it('detects an injected port scan with feature attribution', () => {
    const s = new Simulator({ seed: 3 });
    s.warmup(120);
    s.inject('ws-004', 'port_scan', 10);
    const found = [];
    for (let i = 0; i < 10; i++) found.push(...s.tick().anomalies.filter((a) => a.deviceId === 'ws-004'));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].features[0].name).toBe('distinct_ports');
    expect(found[0].kind).toBe('Port scanning pattern');
    expect(found[0].relatedEvents.length).toBeGreaterThan(0);
  });

  it('extracts zero features from an empty window', () => {
    expect(extractFeatures([[], []]).connections).toBe(0);
  });
});
