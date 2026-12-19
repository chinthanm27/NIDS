'use client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Orb } from './Orb';

type Tier = 'high' | 'low';
const FOV = 45;
const DOTS = { high: 3200, low: 1800 };
const DOT_SIZE = 0.026;
const MAX_STEP = 1 / 30; // after a long frame, continue from where we were instead of jumping ahead
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = THREE.MathUtils.lerp;
/** Move the camera back in tall or narrow panels so the whole sphere stays visible. */
const fitFor = (w: number, h: number) => Math.max(1, 1.1 / (w / h));

/** Sparse static backdrop. */
function Dust({ count }: { count: number }) {
  const geo = useMemo(() => {
    const p = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) v.randomDirection().multiplyScalar(9 + Math.random() * 14).toArray(p, i * 3);
    return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3));
  }, [count]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <points geometry={geo}><pointsMaterial size={1.6} sizeAttenuation={false} color="#7FB9C9" transparent opacity={0.4} depthWrite={false} /></points>;
}

function BackdropRig({ warp, reduced, tier, distance }: { warp: boolean; reduced: boolean; tier: Tier; distance: number }) {
  const group = useRef<THREE.Group>(null);
  const dive = useRef(0);
  const { camera, pointer, size } = useThree();
  const z = distance * fitFor(size.width, size.height);
  useFrame((_, raw) => {
    const g = group.current;
    if (!g) return;
    const dt = Math.min(raw, MAX_STEP);
    if (warp) dive.current = clamp01(dive.current + dt / 1.05);
    camera.position.z = lerp(z, 0.1, dive.current ** 3);
    if (reduced) return;
    const ease = 1 - Math.exp(-dt * 2.5); // same feel at any frame rate
    g.rotation.y += dt * (0.18 + dive.current * 1.4);
    g.rotation.x = lerp(g.rotation.x, 0.2 + pointer.y * 0.15, ease);
    g.position.x = lerp(g.position.x, pointer.x * 0.08, ease);
  });
  return <group ref={group} rotation={[0.2, 0, 0.12]}><Orb count={DOTS[tier]} size={DOT_SIZE} reduced={reduced} depthFade /></group>;
}

/** Background globe for the landing and sign-in pages. Stops rendering when scrolled out of view. */
export default function OrbGlobe({ tier, warp, reduced, distance = 3.1 }: { tier: Tier; warp: boolean; reduced: boolean; distance?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    if (box.current) io.observe(box.current);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={box} className="h-full w-full" aria-hidden>
      <Canvas dpr={[1, 1.5]} camera={{ fov: FOV, near: 0.01, far: 60, position: [0, 0, distance] }} frameloop={!visible ? 'never' : reduced ? 'demand' : 'always'}
        gl={{ antialias: false, alpha: true, powerPreference: 'high-performance' }}>
        <Dust count={tier === 'high' ? 500 : 250} />
        <BackdropRig warp={warp} reduced={reduced} tier={tier} distance={distance} />
      </Canvas>
    </div>
  );
}

const ASSEMBLE_S = 1.8;
const HOLD_UNTIL_S = 2.7;
const DIVE_S = 1.0;

interface IntroProps { tier: Tier; ready: boolean; onDive: () => void; onDone: () => void }

/** Entrance timeline: dots gather into the sphere -> hold until data is ready -> camera flies through it. */
function IntroRig({ tier, ready, onDive, onDone }: IntroProps) {
  const group = useRef<THREE.Group>(null);
  const scatter = useRef(1);
  const time = useRef(0);
  const dive = useRef(-1);
  const { camera, size } = useThree();
  useFrame((_, raw) => {
    const dt = Math.min(raw, MAX_STEP);
    const t = (time.current += dt);
    const k = clamp01(t / ASSEMBLE_S);
    const settle = 1 - (1 - k) ** 4;
    scatter.current = 1 - settle;
    if (dive.current < 0 && ready && t >= HOLD_UNTIL_S) { dive.current = 0; onDive(); }
    if (dive.current >= 0 && dive.current < 1) {
      dive.current = clamp01(dive.current + dt / DIVE_S);
      if (dive.current === 1) onDone();
    }
    const d = Math.max(0, dive.current);
    const z = lerp(4.8, 3.5, settle) * fitFor(size.width, size.height);
    camera.position.set(0, 0, lerp(z, 0.05, d ** 3)); // centred: the welcome text sits inside the sphere
    if (group.current) group.current.rotation.y += dt * (0.22 + 1.6 * (1 - k) ** 2 + 1.2 * d);
  });
  return <group ref={group} rotation={[0.2, 0, 0.12]}><Orb count={DOTS[tier]} size={DOT_SIZE} scatter={scatter} depthFade /></group>;
}

export function IntroGlobe(props: IntroProps) {
  return (
    <Canvas dpr={[1, 1.5]} camera={{ fov: FOV, near: 0.01, far: 60, position: [0, 0, 4.8] }} gl={{ antialias: false, powerPreference: 'high-performance' }}>
      <color attach="background" args={['#05070B']} />
      <Dust count={props.tier === 'high' ? 500 : 250} />
      <IntroRig {...props} />
    </Canvas>
  );
}
