let ctx: AudioContext | null = null;
let last = 0;

/** Short two-tone chime. Rate-limited; only called when the user enabled sound. */
export function playAlert() {
  const now = Date.now();
  if (now - last < 4000) return;
  last = now;
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime;
    for (const [i, f] of [880, 660].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + i * 0.14);
      g.gain.exponentialRampToValueAtTime(0.08, t + i * 0.14 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.14 + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.14);
      o.stop(t + i * 0.14 + 0.2);
    }
  } catch {
    /* audio unavailable */
  }
}
