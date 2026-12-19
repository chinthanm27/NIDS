import { describe, expect, it } from 'vitest';
import { fmtBytes, toCsv, trend } from '../format';
import { forceLayout } from '../graph/force';

describe('format', () => {
  it('formats bytes', () => { expect(fmtBytes(0)).toBe('0 B'); expect(fmtBytes(1500)).toBe('1.5 KB'); expect(fmtBytes(2.5e9)).toBe('2.5 GB'); });
  it('escapes csv', () => { expect(toCsv([{ a: 'x,y', b: 1 }])).toBe('a,b\n"x,y",1'); });
  it('computes trend', () => { expect(trend([1, 1, 1, 1, 2, 2, 2, 2], 4)).toBeCloseTo(1); });
});

describe('forceLayout', () => {
  it('returns finite positions and keeps 2D flat', () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, group: String(i % 3) }));
    const links = nodes.slice(1).map((n, i) => ({ source: `n${i}`, target: n.id }));
    const pos = forceLayout(nodes, links, { dims: 2 });
    for (const p of Object.values(pos)) { expect(p.every(Number.isFinite)).toBe(true); expect(p[2]).toBe(0); }
  });

  it('fits a large star topology within the requested radius', () => {
    const nodes = [{ id: 'hub' }, ...Array.from({ length: 60 }, (_, i) => ({ id: `leaf${i}` }))];
    const links = nodes.slice(1).map((n) => ({ source: 'hub', target: n.id }));
    const pos = forceLayout(nodes, links, { dims: 3, spread: 14 });
    for (const p of Object.values(pos)) expect(Math.hypot(...p)).toBeLessThanOrEqual(14.001);
  });
});
