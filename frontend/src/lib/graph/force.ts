/** Deterministic force-directed layout (2D or 3D). Small graphs (< 500 nodes) only. */
export interface ForceNode { id: string; group?: string; weight?: number }
export interface ForceLink { source: string; target: string }
export interface LayoutOptions { dims?: 2 | 3; iterations?: number; seed?: number; spread?: number }

export function forceLayout(nodes: ForceNode[], links: ForceLink[], opts: LayoutOptions = {}) {
  const dims = opts.dims ?? 3;
  const iters = opts.iterations ?? 260;
  const spread = opts.spread ?? 10;
  const n = nodes.length;
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const pos = new Float32Array(n * 3);
  const vel = new Float32Array(n * 3);
  let s = opts.seed ?? 1;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  // groups start in their own neighbourhood so clusters form quickly
  const groups = [...new Set(nodes.map((nd) => nd.group ?? ''))];
  nodes.forEach((nd, i) => {
    const g = groups.indexOf(nd.group ?? '');
    const a = (g / Math.max(groups.length, 1)) * Math.PI * 2;
    pos[i * 3] = Math.cos(a) * spread * 0.6 + rand() * spread * 0.4;
    pos[i * 3 + 1] = Math.sin(a) * spread * 0.6 + rand() * spread * 0.4;
    pos[i * 3 + 2] = dims === 3 ? rand() * spread * 0.6 : 0;
  });
  const edges = links.map((l) => [idx.get(l.source), idx.get(l.target)]).filter(
    (e): e is [number, number] => e[0] !== undefined && e[1] !== undefined);
  const k = spread / Math.cbrt(Math.max(n, 1)) * 1.4;

  for (let it = 0; it < iters; it++) {
    const alpha = 1 - it / iters;
    // repulsion
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i * 3] - pos[j * 3], dy = pos[i * 3 + 1] - pos[j * 3 + 1], dz = pos[i * 3 + 2] - pos[j * 3 + 2];
        let d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1e-4) { dx = rand() * 0.1; dy = rand() * 0.1; d2 = 0.01; }
        const f = (k * k) / d2 * 0.08 * alpha;
        vel[i * 3] += dx * f; vel[i * 3 + 1] += dy * f; vel[i * 3 + 2] += dz * f;
        vel[j * 3] -= dx * f; vel[j * 3 + 1] -= dy * f; vel[j * 3 + 2] -= dz * f;
      }
    }
    // springs
    for (const [a, b] of edges) {
      const dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], dz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
      const f = ((d - k) / d) * 0.06 * alpha;
      vel[a * 3] += dx * f; vel[a * 3 + 1] += dy * f; vel[a * 3 + 2] += dz * f;
      vel[b * 3] -= dx * f; vel[b * 3 + 1] -= dy * f; vel[b * 3 + 2] -= dz * f;
    }
    // centering + integrate with damping
    for (let i = 0; i < n * 3; i++) {
      vel[i] -= pos[i] * 0.004 * alpha;
      if (dims === 2 && i % 3 === 2) vel[i] = 0;
      vel[i] *= 0.6;
      pos[i] += Math.max(-2, Math.min(2, vel[i]));
    }
  }
  // recentre and scale so the layout always fits within radius `spread` (keeps the camera framing stable)
  const c = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] += pos[i * 3 + a] / Math.max(n, 1);
  let maxR = 0;
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) pos[i * 3 + a] -= c[a];
    maxR = Math.max(maxR, Math.hypot(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
  }
  const scale = maxR > 0 ? spread / maxR : 1;
  const out: Record<string, [number, number, number]> = {};
  nodes.forEach((nd, i) => { out[nd.id] = [pos[i * 3] * scale, pos[i * 3 + 1] * scale, dims === 2 ? 0 : pos[i * 3 + 2] * scale]; });
  return out;
}
