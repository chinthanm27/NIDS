import { describe, expect, it } from 'vitest';
import { answer } from '../assistant';
import { Simulator } from '../sim/simulator';
import type { Anomaly } from '../types';

function ctx() {
  const s = new Simulator({ seed: 4 });
  s.warmup(120);
  s.inject('ws-002', 'port_scan', 10);
  const anomalies: Anomaly[] = [];
  for (let i = 0; i < 10; i++) anomalies.unshift(...s.tick().anomalies);
  return { anomalies, devices: s.devices, events: [], sessionStart: Date.now() / 1000 - 600 };
}

describe('assistant', () => {
  it('summarises real anomalies and cites them', () => {
    const c = ctx();
    const a = answer('What happened in the last 24 hours?', c);
    expect(a.text).toContain(`${c.anomalies.length} anomal`);
    expect(a.refs.every((r) => c.anomalies.some((x) => x.id === r.id))).toBe(true);
    expect(a.text).toMatch(/last \d+ minutes/); // honest about coverage
  });

  it('explains why a named device was flagged', () => {
    const a = answer('Why was Workstation 002 flagged?', ctx());
    expect(a.text).toContain('Workstation 002');
    expect(a.refs[0].type).toBe('anomaly');
  });

  it('says so when nothing is recorded', () => {
    const a = answer('Explain this anomaly in simple language.', { anomalies: [], devices: {}, events: [], sessionStart: 0 });
    expect(a.text).toMatch(/no anomaly/i);
  });
});
