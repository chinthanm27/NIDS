'use client';
import { Canvas, useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import * as THREE from 'three';
import { Orb } from './Orb';

function Spinning({ active, reduced }: { active: boolean; reduced: boolean }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => { if (ref.current && !reduced) ref.current.rotation.y += Math.min(dt, 1 / 30) * (active ? 0.8 : 0.25); });
  return <group ref={ref}><Orb count={900} size={0.05} amp={active ? 0.16 : 0.06} color={active ? '#7DF3FF' : '#00E5FF'} reduced={reduced} /></group>;
}

export default function AssistantOrb({ active, reduced, size = 44 }: { active: boolean; reduced: boolean; size?: number }) {
  return (
    <div style={{ width: size, height: size }} aria-hidden>
      <Canvas dpr={[1, 2]} camera={{ position: [0, 0, 3.1], fov: 45 }} gl={{ alpha: true, antialias: false }} frameloop={reduced ? 'demand' : 'always'}>
        <Spinning active={active} reduced={reduced} />
      </Canvas>
    </div>
  );
}
