'use client';
import { AdaptiveDpr, Html, OrbitControls, PerformanceMonitor } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { STATUS_HEX } from '@/lib/format';
import type { DeviceStatus, DeviceType, FlowEvent } from '@/lib/types';

export type NodeKind = DeviceType | 'group';
export interface GraphNode { id: string; label: string; kind: NodeKind; status: DeviceStatus; risk: number; count?: number }
export interface GraphLink { source: string; target: string }

interface Props {
  nodes: GraphNode[];
  links: GraphLink[];
  positions: Record<string, [number, number, number]>;
  selectedId: string | null;
  hoveredId: string | null;
  highlight: Set<string>;
  flat: boolean;
  showLabels: boolean;
  frozen: boolean;
  focusId: string | null;
  events: FlowEvent[];
  tier: 'high' | 'low';
  reduced: boolean;
  onHover: (id: string | null, x: number, y: number) => void;
  onSelect: (id: string | null) => void;
}

const KINDS: NodeKind[] = ['gateway', 'router', 'server', 'computer', 'iot', 'cloud', 'group'];
const GEOMETRY: Record<NodeKind, () => THREE.BufferGeometry> = {
  gateway: () => new THREE.OctahedronGeometry(0.42),
  router: () => new THREE.DodecahedronGeometry(0.36),
  server: () => new THREE.BoxGeometry(0.42, 0.42, 0.42),
  computer: () => new THREE.SphereGeometry(0.22, 16, 16),
  iot: () => new THREE.TetrahedronGeometry(0.26),
  cloud: () => new THREE.IcosahedronGeometry(0.34),
  group: () => new THREE.IcosahedronGeometry(0.7, 1),
};
const MAX_PACKETS = 400;

function NodeLayer({ kind, nodes, cur, selectedId, hoveredId, highlight, onHover, onSelect }: {
  kind: NodeKind; nodes: GraphNode[]; cur: React.MutableRefObject<Map<string, THREE.Vector3>>;
  selectedId: string | null; hoveredId: string | null; highlight: Set<string>;
  onHover: Props['onHover']; onSelect: Props['onSelect'];
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => GEOMETRY[kind](), [kind]);
  useEffect(() => () => geo.dispose(), [geo]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const color = useMemo(() => new THREE.Color(), []);
  const dimmed = highlight.size > 0;

  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    nodes.forEach((n, i) => {
      color.set(STATUS_HEX[n.status]);
      if (dimmed && !highlight.has(n.id)) color.multiplyScalar(0.25);
      else color.multiplyScalar(n.id === selectedId ? 2.2 : 1.35); // > 1 feeds bloom
      m.setColorAt(i, color);
    });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [nodes, selectedId, highlight, dimmed, color]);

  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const t = clock.elapsedTime;
    nodes.forEach((n, i) => {
      const p = cur.current.get(n.id);
      if (!p) return;
      tmp.position.copy(p);
      const base = n.kind === 'group' ? 1 + Math.min(1, (n.count ?? 1) / 20) : 1;
      const pulse = n.status === 'critical' ? 1 + 0.12 * Math.sin(t * 5) : 1;
      tmp.scale.setScalar(base * pulse * (n.id === hoveredId || n.id === selectedId ? 1.35 : 1));
      tmp.rotation.set(t * 0.2 + i, t * 0.3, 0);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
    });
    m.count = nodes.length;
    m.instanceMatrix.needsUpdate = true;
  });

  const idAt = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId != null ? nodes[e.instanceId]?.id ?? null : null);
  return (
    <instancedMesh
      ref={ref} args={[geo, undefined, Math.max(1, nodes.length)]} frustumCulled={false}
      onPointerMove={(e) => { e.stopPropagation(); onHover(idAt(e), e.nativeEvent.clientX, e.nativeEvent.clientY); }}
      onPointerOut={() => onHover(null, 0, 0)}
      onClick={(e) => { e.stopPropagation(); onSelect(idAt(e)); }}
    >
      <meshStandardMaterial roughness={0.35} metalness={0.2} toneMapped={false} wireframe={kind === 'group'} />
    </instancedMesh>
  );
}

function Scene(p: Props) {
  const cur = useRef(new Map<string, THREE.Vector3>());
  const target = useRef(new Map<string, THREE.Vector3>());
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const byKind = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, p.nodes.filter((n) => n.kind === k)])) as Record<NodeKind, GraphNode[]>, [p.nodes]);
  const nodeIds = useMemo(() => new Set(p.nodes.map((n) => n.id)), [p.nodes]);
  const statusById = useMemo(() => new Map(p.nodes.map((n) => [n.id, n.status])), [p.nodes]);

  // layout targets; new nodes spawn at origin and glide in
  useEffect(() => {
    for (const n of p.nodes) {
      const pos = p.positions[n.id] ?? [0, 0, 0];
      target.current.set(n.id, new THREE.Vector3(pos[0], pos[1], p.flat ? 0 : pos[2]));
      if (!cur.current.has(n.id)) cur.current.set(n.id, new THREE.Vector3());
    }
  }, [p.nodes, p.positions, p.flat]);

  // links
  const linkGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Math.max(1, p.links.length) * 6), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Math.max(1, p.links.length) * 6), 3));
    return g;
  }, [p.links]);
  useEffect(() => () => linkGeo.dispose(), [linkGeo]);
  useEffect(() => {
    const col = linkGeo.getAttribute('color') as THREE.BufferAttribute;
    const c = new THREE.Color();
    p.links.forEach((l, i) => {
      const hot = p.highlight.has(l.source) && p.highlight.has(l.target);
      const crit = statusById.get(l.source) === 'critical' || statusById.get(l.target) === 'critical';
      const sus = statusById.get(l.source) === 'suspicious' || statusById.get(l.target) === 'suspicious';
      if (hot) c.set('#00E5FF').multiplyScalar(1.4);
      else if (crit) c.set('#FF4057').multiplyScalar(0.9);
      else if (sus) c.set('#FFB020').multiplyScalar(0.6);
      else c.set('#3A4A63').multiplyScalar(p.highlight.size ? 0.35 : 1);
      col.setXYZ(i * 2, c.r, c.g, c.b); col.setXYZ(i * 2 + 1, c.r, c.g, c.b);
    });
    col.needsUpdate = true;
  }, [linkGeo, p.links, p.highlight, statusById]);

  // packets travel along links, spawned from incoming flow events
  const packets = useRef<THREE.InstancedMesh>(null);
  const pk = useRef<{ a: string; b: string; t: number; speed: number; crit: boolean }[]>([]);
  const adjacency = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of p.links) { m.set(l.source, [...(m.get(l.source) ?? []), l.target]); m.set(l.target, [...(m.get(l.target) ?? []), l.source]); }
    return m;
  }, [p.links]);
  const lastEvent = useRef<string | null>(null);
  useEffect(() => {
    if (p.frozen || p.reduced) return;
    const fresh: FlowEvent[] = [];
    for (const e of p.events) { if (e.id === lastEvent.current) break; fresh.push(e); if (fresh.length > 60) break; }
    lastEvent.current = p.events[0]?.id ?? null;
    for (const e of fresh) {
      if (!nodeIds.has(e.deviceId)) continue;
      const nbrs = adjacency.get(e.deviceId);
      if (!nbrs?.length) continue;
      const b = e.dstId && nbrs.includes(e.dstId) ? e.dstId : nbrs[0];
      if (pk.current.length < MAX_PACKETS) pk.current.push({ a: e.deviceId, b, t: 0, speed: 0.9 + Math.random() * 0.8, crit: statusById.get(e.deviceId) === 'critical' });
    }
  }, [p.events, p.frozen, p.reduced, adjacency, nodeIds, statusById]);

  // pulse rings around anomalous nodes
  const pulseIds = useMemo(() => p.nodes.filter((n) => n.status === 'critical' || n.status === 'suspicious'), [p.nodes]);
  const rings = useRef<THREE.InstancedMesh>(null);

  const tmp = useMemo(() => new THREE.Object3D(), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const focusGoal = useRef<{ target: THREE.Vector3; cam: THREE.Vector3 } | null>(null);

  useEffect(() => {
    if (!p.focusId) return;
    // callers may append ":<timestamp>" to re-trigger focus on the same node
    const t = target.current.get(p.focusId.replace(/:\d+$/, ''));
    if (!t) return;
    const dir = camera.position.clone().sub(controls.current?.target ?? new THREE.Vector3()).normalize();
    focusGoal.current = { target: t.clone(), cam: t.clone().add(dir.multiplyScalar(9)) };
  }, [p.focusId, camera]);

  useEffect(() => {
    if (!controls.current) return;
    if (p.flat) {
      focusGoal.current = { target: new THREE.Vector3(), cam: new THREE.Vector3(0, 0, 32) };
    }
  }, [p.flat]);

  useFrame(({ clock }, dt) => {
    const k = p.reduced ? 1 : Math.min(1, dt * 4);
    for (const [id, t] of target.current) {
      const c = cur.current.get(id);
      if (c) c.lerp(t, k);
    }
    // links follow nodes
    const pos = linkGeo.getAttribute('position') as THREE.BufferAttribute;
    p.links.forEach((l, i) => {
      const a = cur.current.get(l.source), b = cur.current.get(l.target);
      if (!a || !b) return;
      pos.setXYZ(i * 2, a.x, a.y, a.z); pos.setXYZ(i * 2 + 1, b.x, b.y, b.z);
    });
    pos.needsUpdate = true;
    linkGeo.computeBoundingSphere();

    // packets
    const m = packets.current;
    if (m) {
      let n = 0;
      pk.current = pk.current.filter((q) => (q.t += dt * q.speed) < 1);
      for (const q of pk.current) {
        const a = cur.current.get(q.a), b = cur.current.get(q.b);
        if (!a || !b) continue;
        tmp.position.lerpVectors(a, b, q.t);
        tmp.scale.setScalar(Math.sin(q.t * Math.PI) * 0.9 + 0.3);
        tmp.updateMatrix();
        m.setMatrixAt(n, tmp.matrix);
        m.setColorAt(n, tmpColor.set(q.crit ? '#FF4057' : '#7DF3FF').multiplyScalar(1.8));
        n++;
      }
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    // pulse rings face the camera
    const r = rings.current;
    if (r) {
      const t = clock.elapsedTime;
      pulseIds.forEach((nd, i) => {
        const c = cur.current.get(nd.id);
        if (!c) return;
        tmp.position.copy(c);
        tmp.quaternion.copy(camera.quaternion);
        const phase = ((t * 0.8 + i * 0.37) % 1);
        tmp.scale.setScalar(p.reduced ? 1.2 : 0.8 + phase * 1.6);
        tmp.updateMatrix();
        r.setMatrixAt(i, tmp.matrix);
        r.setColorAt(i, tmpColor.set(STATUS_HEX[nd.status]).multiplyScalar(p.reduced ? 0.8 : (1 - phase) * 1.6));
      });
      r.count = pulseIds.length;
      r.instanceMatrix.needsUpdate = true;
      if (r.instanceColor) r.instanceColor.needsUpdate = true;
    }

    // camera focus animation
    const g = focusGoal.current;
    if (g && controls.current) {
      controls.current.target.lerp(g.target, 0.08);
      camera.position.lerp(g.cam, 0.08);
      if (camera.position.distanceTo(g.cam) < 0.05) focusGoal.current = null;
      controls.current.update();
    }
  });

  const labelled = p.showLabels ? p.nodes : p.nodes.filter((n) => n.id === p.selectedId || n.id === p.hoveredId || n.kind === 'group' || n.kind === 'gateway' || n.kind === 'router');

  return (
    <>
      <ambientLight intensity={0.5} />
      <pointLight position={[20, 20, 20]} intensity={600} />
      <pointLight position={[-20, -10, -10]} intensity={300} color="#7C5CFC" />
      <lineSegments geometry={linkGeo} frustumCulled={false}>
        <lineBasicMaterial vertexColors transparent opacity={0.75} toneMapped={false} />
      </lineSegments>
      {KINDS.map((k) => byKind[k].length > 0 && (
        <NodeLayer key={k} kind={k} nodes={byKind[k]} cur={cur} selectedId={p.selectedId} hoveredId={p.hoveredId}
          highlight={p.highlight} onHover={p.onHover} onSelect={p.onSelect} />
      ))}
      <instancedMesh ref={packets} args={[undefined, undefined, MAX_PACKETS]} frustumCulled={false}>
        <sphereGeometry args={[0.07, 8, 8]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={rings} args={[undefined, undefined, 128]} frustumCulled={false}>
        <ringGeometry args={[0.55, 0.62, 48]} />
        <meshBasicMaterial transparent opacity={0.9} toneMapped={false} side={THREE.DoubleSide} depthWrite={false} />
      </instancedMesh>
      {labelled.map((n) => <Label key={n.id} node={n} cur={cur} />)}
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} enableRotate={!p.flat} minDistance={4} maxDistance={80} />
    </>
  );
}

function Label({ node, cur }: { node: GraphNode; cur: React.MutableRefObject<Map<string, THREE.Vector3>> }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(() => { const c = cur.current.get(node.id); if (c && ref.current) ref.current.position.copy(c); });
  return (
    <group ref={ref}>
      <Html center distanceFactor={22} style={{ pointerEvents: 'none' }} zIndexRange={[10, 0]}>
        <div className="translate-y-5 whitespace-nowrap rounded-md border border-line/15 bg-bg/70 px-1.5 py-0.5 font-mono text-[10px] text-fg/90 backdrop-blur">
          {node.label}{node.count ? ` · ${node.count}` : ''}
        </div>
      </Html>
    </group>
  );
}

export default function NetworkGraph3D(props: Props) {
  const [dpr, setDpr] = useState(props.tier === 'high' ? 1.75 : 1);
  return (
    <Canvas dpr={dpr} camera={{ position: [0, 6, 30], fov: 50 }} gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      onPointerMissed={() => props.onSelect(null)}>
      <PerformanceMonitor onDecline={() => setDpr(1)} />
      <AdaptiveDpr pixelated />
      <Scene {...props} />
      {props.tier === 'high' && (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.9} intensity={0.7} radius={0.6} />
        </EffectComposer>
      )}
    </Canvas>
  );
}
