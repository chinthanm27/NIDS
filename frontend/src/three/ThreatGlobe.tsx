'use client';
import { AdaptiveDpr, OrbitControls, Stars } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import gsap from 'gsap';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { SEVERITY_HEX } from '@/lib/format';
import type { Severity } from '@/lib/types';
import { arcCurve, atmosphereShader, fibonacciSphere, latLonToVec3 } from './common';

const R = 2;

export interface GlobeMarker { id: string; lat: number; lon: number; country: string; label: string; count: number; severity: Severity | null }
export interface GlobeArc { id: string; lat: number; lon: number; severity: Severity | null; ts: number }

interface Props {
  markers: GlobeMarker[];
  arcs: GlobeArc[];
  home: { lat: number; lon: number };
  focus: { lat: number; lon: number; nonce: number } | null;
  tier: 'high' | 'low';
  reduced: boolean;
  onHover: (m: GlobeMarker | null, x: number, y: number) => void;
  onSelect: (m: GlobeMarker) => void;
}

/** Neutral dot sphere + graticule. No coastline data is bundled, so none is drawn. */
function Base() {
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(fibonacciSphere(6000, R), 3));
    return g;
  }, []);
  const grat = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (let lat = -60; lat <= 60; lat += 30) for (let lon = -180; lon < 180; lon += 3) pts.push(latLonToVec3(lat, lon, R * 1.001), latLonToVec3(lat, lon + 3, R * 1.001));
    for (let lon = -180; lon < 180; lon += 30) for (let lat = -87; lat < 87; lat += 3) pts.push(latLonToVec3(lat, lon, R * 1.001), latLonToVec3(lat + 3, lon, R * 1.001));
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, []);
  useEffect(() => () => { geo.dispose(); grat.dispose(); }, [geo, grat]);
  return (
    <>
      <mesh><sphereGeometry args={[R * 0.99, 64, 64]} /><meshBasicMaterial color="#070B12" /></mesh>
      <points geometry={geo}><pointsMaterial size={0.012} color="#3B4A60" transparent opacity={0.9} sizeAttenuation /></points>
      <lineSegments geometry={grat}><lineBasicMaterial color="#00E5FF" transparent opacity={0.07} /></lineSegments>
      <mesh scale={1.14}>
        <sphereGeometry args={[R, 64, 64]} />
        <shaderMaterial transparent side={THREE.BackSide} depthWrite={false} blending={THREE.AdditiveBlending}
          uniforms={{ uColor: { value: new THREE.Color('#00B8FF') }, uPower: { value: 4.5 }, uIntensity: { value: 0.55 } }} {...atmosphereShader} />
      </mesh>
    </>
  );
}

function Markers({ markers, onHover, onSelect }: Pick<Props, 'markers' | 'onHover' | 'onSelect'>) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const heat = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const c = useMemo(() => new THREE.Color(), []);
  const max = Math.max(1, ...markers.map((m) => m.count));
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    markers.forEach((m, i) => {
      const p = latLonToVec3(m.lat, m.lon, R * 1.005);
      tmp.position.copy(p);
      tmp.lookAt(p.clone().multiplyScalar(2));
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      ref.current?.setMatrixAt(i, tmp.matrix);
      ref.current?.setColorAt(i, c.set(m.severity ? SEVERITY_HEX[m.severity] : '#00E5FF').multiplyScalar(1.6));
      // heat disc: radius scales with event count
      tmp.scale.setScalar(0.6 + (m.count / max) * 2.6 * (1 + 0.06 * Math.sin(t * 2 + i)));
      tmp.updateMatrix();
      heat.current?.setMatrixAt(i, tmp.matrix);
      heat.current?.setColorAt(i, c.set(m.severity ? SEVERITY_HEX[m.severity] : '#00E5FF').multiplyScalar(0.55));
    });
    for (const r of [ref.current, heat.current]) {
      if (!r) continue;
      r.count = markers.length;
      r.instanceMatrix.needsUpdate = true;
      if (r.instanceColor) r.instanceColor.needsUpdate = true;
    }
  });
  return (
    <>
      <instancedMesh ref={heat} args={[undefined, undefined, 64]} frustumCulled={false}>
        <circleGeometry args={[0.09, 32]} />
        <meshBasicMaterial transparent opacity={0.35} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={ref} args={[undefined, undefined, 64]} frustumCulled={false}
        onPointerMove={(e) => { e.stopPropagation(); const m = e.instanceId != null ? markers[e.instanceId] : null; onHover(m ?? null, e.nativeEvent.clientX, e.nativeEvent.clientY); }}
        onPointerOut={() => onHover(null, 0, 0)}
        onClick={(e) => { e.stopPropagation(); const m = e.instanceId != null ? markers[e.instanceId] : null; if (m) onSelect(m); }}>
        <cylinderGeometry args={[0.035, 0.035, 0.02, 16]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

function Arcs({ arcs, home }: Pick<Props, 'arcs' | 'home'>) {
  const group = useRef<THREE.Group>(null);
  const items = useMemo(() => arcs.slice(0, 40).map((a) => {
    const curve = arcCurve(latLonToVec3(home.lat, home.lon, R), latLonToVec3(a.lat, a.lon, R), R, 0.6);
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(60));
    const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(a.severity ? SEVERITY_HEX[a.severity] : '#00E5FF').multiplyScalar(1.3),
      transparent: true, opacity: a.severity ? 0.85 : 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    return { id: a.id, line: new THREE.Line(geo, mat), born: a.ts };
  }), [arcs, home]);
  useEffect(() => () => items.forEach((i) => { i.line.geometry.dispose(); (i.line.material as THREE.Material).dispose(); }), [items]);
  useFrame(() => {
    const now = Date.now() / 1000;
    for (const it of items) {
      const age = now - it.born;
      it.line.geometry.setDrawRange(0, Math.min(61, Math.floor(Math.max(0, age) * 60)));
    }
  });
  return <group ref={group}>{items.map((i) => <primitive key={i.id} object={i.line} />)}</group>;
}

function Rig({ focus, reduced, controls }: { focus: Props['focus']; reduced: boolean; controls: React.RefObject<OrbitControlsImpl> }) {
  const { camera } = useThree();
  useEffect(() => {
    if (!focus) return;
    const dest = latLonToVec3(focus.lat, focus.lon, 1).normalize().multiplyScalar(4.4);
    if (reduced) { camera.position.copy(dest); return; }
    const from = camera.position.clone();
    const st = { t: 0 };
    const tw = gsap.to(st, { t: 1, duration: 1.1, ease: 'power3.inOut', onUpdate: () => {
      // slerp along the sphere so the zoom feels like a fly-over
      const v = from.clone().normalize().lerp(dest.clone().normalize(), st.t).normalize();
      const dist = THREE.MathUtils.lerp(from.length(), dest.length(), st.t) + Math.sin(st.t * Math.PI) * 0.8;
      camera.position.copy(v.multiplyScalar(dist));
      controls.current?.update();
    } });
    return () => { tw.kill(); };
  }, [focus, camera, reduced, controls]);
  return null;
}

export default function ThreatGlobe(p: Props) {
  const controls = useRef<OrbitControlsImpl>(null);
  return (
    <Canvas dpr={p.tier === 'high' ? 1.75 : 1} camera={{ position: [0, 1.5, 6.2], fov: 45 }} gl={{ antialias: true, alpha: true }}>
      <AdaptiveDpr pixelated />
      <Stars radius={50} depth={30} count={p.tier === 'high' ? 1500 : 500} factor={2} fade speed={p.reduced ? 0 : 0.3} />
      <Base />
      <Markers markers={p.markers} onHover={p.onHover} onSelect={p.onSelect} />
      <Arcs arcs={p.arcs} home={p.home} />
      <mesh position={latLonToVec3(p.home.lat, p.home.lon, R * 1.01)}>
        <sphereGeometry args={[0.045, 16, 16]} />
        <meshBasicMaterial color="#00E6A0" toneMapped={false} />
      </mesh>
      <OrbitControls ref={controls} enablePan={false} minDistance={2.8} maxDistance={10} autoRotate={!p.reduced && !p.focus} autoRotateSpeed={0.35} enableDamping />
      <Rig focus={p.focus} reduced={p.reduced} controls={controls} />
      {p.tier === 'high' && <EffectComposer multisampling={0}><Bloom mipmapBlur luminanceThreshold={0.8} intensity={0.8} /></EffectComposer>}
    </Canvas>
  );
}
