'use client';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { fibonacciSphere } from './common';

const vertexShader = /* glsl */ `
  attribute float aSeed;
  uniform float uTime;
  uniform float uAmp;
  uniform float uSize;
  uniform float uHalfHeight;
  uniform float uScatter; // 0 = sphere, 1 = dispersed cloud
  uniform float uDepthFade;
  varying float vAlpha;
  void main() {
    vec3 p = position;
    float ripple = 1.0 + uAmp * sin(uTime * 2.2 + p.x * 4.0 + p.y * 3.0) * cos(uTime * 1.3 + p.z * 5.0);
    p *= ripple * (1.0 + uScatter * (0.4 + aSeed * 2.2));
    float a = uScatter * (0.8 + aSeed * 1.2);
    p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float facing = normalize(normalMatrix * position).z;
    vAlpha = mix(0.9, mix(0.28, 0.95, smoothstep(-0.5, 0.7, facing)), uDepthFade) * (1.0 - 0.35 * uScatter);
    vAlpha *= smoothstep(0.02, 0.35, -mv.z); // fade dots that pass right by the camera
    gl_PointSize = min(uSize * uHalfHeight / -mv.z, 64.0);
    gl_Position = projectionMatrix * mv;
  }`;
const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(uColor, vAlpha * smoothstep(0.5, 0.3, d));
    #include <colorspace_fragment>
  }`;

interface OrbProps {
  count: number;
  size: number;
  amp?: number;
  color?: string;
  reduced?: boolean;
  /** dim the far side; used when the orb is large */
  depthFade?: boolean;
  scatter?: MutableRefObject<number>;
}

/** The rippling dot sphere. One draw call; all motion runs in the vertex shader, nothing per-dot on the CPU. */
export function Orb({ count, size, amp = 0.06, color = '#00E5FF', reduced = false, depthFade = false, scatter }: OrbProps) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(fibonacciSphere(count, 1), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(Float32Array.from({ length: count }, Math.random), 1));
    return g;
  }, [count]);
  useEffect(() => () => geo.dispose(), [geo]);
  const uniforms = useMemo(() => ({
    uTime: { value: 0 }, uAmp: { value: 0.06 }, uSize: { value: 0.05 }, uHalfHeight: { value: 300 }, uScatter: { value: 0 },
    uDepthFade: { value: 0 }, uColor: { value: new THREE.Color() },
  }), []);
  useFrame(({ gl, size: view }, dt) => {
    const u = mat.current?.uniforms;
    if (!u) return;
    const step = Math.min(dt, 1 / 30);
    if (!reduced) u.uTime.value += step;
    u.uAmp.value += (amp - u.uAmp.value) * (1 - Math.exp(-step * 5)); // ease between calm and active
    u.uSize.value = size;
    u.uHalfHeight.value = (view.height * gl.getPixelRatio()) / 2;
    u.uScatter.value = scatter?.current ?? 0;
    u.uDepthFade.value = depthFade ? 1 : 0;
    u.uColor.value.set(color);
  });
  return (
    <points geometry={geo} frustumCulled={false}>
      <shaderMaterial ref={mat} uniforms={uniforms} vertexShader={vertexShader} fragmentShader={fragmentShader} transparent depthWrite={false} depthTest={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}
