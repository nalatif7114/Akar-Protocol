import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export type GeoPreviewPreset = "healthy" | "degraded" | "fire_hotspot";

interface PresetSpec {
  amp: number;
  accentHex: string;
  hotspotCount: number;
  elevationBias: number;
}

const PRESET_SPECS: Record<GeoPreviewPreset, PresetSpec> = {
  healthy: {
    amp: 0.62,
    accentHex: "#10B981",
    hotspotCount: 0,
    elevationBias: 0.34,
  },
  degraded: {
    amp: 0.34,
    accentHex: "#F59E0B",
    hotspotCount: 2,
    elevationBias: 0.42,
  },
  fire_hotspot: {
    amp: 0.16,
    accentHex: "#EF4444",
    hotspotCount: 4,
    elevationBias: 0.5,
  },
};

const HOTSPOT_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-1.35, -0.65],
  [1.25, 0.9],
  [-0.45, 1.85],
  [1.85, -1.35],
];

const SEGMENTS = 24;
const COLS = SEGMENTS + 1;
const SIZE = 6.2;
const HALF = SIZE / 2;
const PARCEL_PAD = HALF + 0.18;
const DATUM_PAD = PARCEL_PAD + 0.22;
const DATUM_Y = -0.45;
const SURFACE_OFFSET = 0.024;
const BEACON_POLE_HEIGHT = 0.62;
const CAMERA_FOV = 30;
const CAMERA_REF_ASPECT = 1.3;
const CAMERA_BASE = new THREE.Vector3(6.4, 8.0, 8.8).multiplyScalar(1.55);
const CAMERA_TARGET = new THREE.Vector3(0, -0.1, 0);
const ROT_BASE_Y = -0.3;
const ROT_LIMIT_Y = 0.14;
const ROT_LIMIT_X = 0.07;
const FOG_COLOR = 0x09090b;

function terrainHeight(x: number, z: number, t: number, amp: number): number {
  const edgeX = Math.cos((x / HALF) * (Math.PI * 0.48));
  const edgeZ = Math.cos((z / HALF) * (Math.PI * 0.48));
  const envelope = Math.max(0, edgeX * edgeZ);
  const wave =
    Math.sin(x * 0.72 + t * 0.55) * Math.cos(z * 0.64 - t * 0.38) * 0.62 +
    Math.sin((x + z) * 0.48 + t * 0.3) * 0.38;
  return (wave * 0.5 + 0.5) * amp * envelope;
}

interface HotspotMarker {
  group: THREE.Group;
  poleMat: THREE.LineBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  nodeMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  node: THREE.Mesh;
  x: number;
  z: number;
  phase: number;
}

export default function HeroScene3D({ preset }: { preset: GeoPreviewPreset }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const presetRef = useRef<GeoPreviewPreset>(preset);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  presetRef.current = preset;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "default",
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = container.clientWidth || 520;
    const height = container.clientHeight || 360;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(FOG_COLOR, 0);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const fog = new THREE.Fog(FOG_COLOR, 19, 36);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.1, 100);

    const applyCameraFit = () => {
      const aspect = camera.aspect || 1;
      const fit = Math.max(1, CAMERA_REF_ASPECT / aspect);
      camera.position.copy(CAMERA_BASE).multiplyScalar(fit);
      camera.lookAt(CAMERA_TARGET);
      camera.updateMatrixWorld();
      const distance = camera.position.distanceTo(CAMERA_TARGET);
      fog.near = distance * 0.95;
      fog.far = distance * 1.85;
    };
    applyCameraFit();

    const root = new THREE.Group();
    scene.add(root);

    // Dark semi-transparent terrain skin just below the grid so rear lines read with depth.
    const surfaceGeometry = new THREE.BufferGeometry();
    const surfacePositions = new Float32Array(COLS * COLS * 3);
    for (let zi = 0; zi < COLS; zi++) {
      const z = -HALF + (zi / SEGMENTS) * SIZE;
      for (let xi = 0; xi < COLS; xi++) {
        const x = -HALF + (xi / SEGMENTS) * SIZE;
        const pOff = (zi * COLS + xi) * 3;
        surfacePositions[pOff] = x;
        surfacePositions[pOff + 1] = 0;
        surfacePositions[pOff + 2] = z;
      }
    }
    const surfaceIndices = new Uint16Array(SEGMENTS * SEGMENTS * 6);
    let indexCursor = 0;
    for (let zi = 0; zi < SEGMENTS; zi++) {
      for (let xi = 0; xi < SEGMENTS; xi++) {
        const a = zi * COLS + xi;
        const b = a + 1;
        const c = a + COLS;
        const d = c + 1;
        surfaceIndices[indexCursor++] = a;
        surfaceIndices[indexCursor++] = c;
        surfaceIndices[indexCursor++] = b;
        surfaceIndices[indexCursor++] = b;
        surfaceIndices[indexCursor++] = c;
        surfaceIndices[indexCursor++] = d;
      }
    }
    const surfacePosAttr = new THREE.BufferAttribute(surfacePositions, 3);
    surfaceGeometry.setAttribute("position", surfacePosAttr);
    surfaceGeometry.setIndex(new THREE.BufferAttribute(surfaceIndices, 1));
    const surfaceMaterial = new THREE.MeshBasicMaterial({
      color: "#0d0f12",
      transparent: true,
      opacity: 0.84,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeometry, surfaceMaterial);
    surfaceMesh.frustumCulled = false;
    surfaceMesh.renderOrder = 0;
    root.add(surfaceMesh);

    // Build flat architectural square grid (horizontal + vertical line segments only)
    const horizontalCount = SEGMENTS * COLS;
    const verticalCount = COLS * SEGMENTS;
    const totalSegments = horizontalCount + verticalCount;
    const linePositions = new Float32Array(totalSegments * 2 * 3);
    const lineColors = new Float32Array(totalSegments * 2 * 3);

    const pointPositions = new Float32Array(COLS * COLS * 3);
    const pointColors = new Float32Array(COLS * COLS * 3);

    const gridGeometry = new THREE.BufferGeometry();
    const linePosAttr = new THREE.BufferAttribute(linePositions, 3);
    const lineColAttr = new THREE.BufferAttribute(lineColors, 3);
    gridGeometry.setAttribute("position", linePosAttr);
    gridGeometry.setAttribute("color", lineColAttr);

    const gridMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
    });
    const gridMesh = new THREE.LineSegments(gridGeometry, gridMaterial);
    gridMesh.renderOrder = 1;
    root.add(gridMesh);

    const pointsGeometry = new THREE.BufferGeometry();
    const pointPosAttr = new THREE.BufferAttribute(pointPositions, 3);
    const pointColAttr = new THREE.BufferAttribute(pointColors, 3);
    pointsGeometry.setAttribute("position", pointPosAttr);
    pointsGeometry.setAttribute("color", pointColAttr);

    const pointsMaterial = new THREE.PointsMaterial({
      size: 0.055,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      sizeAttenuation: true,
    });
    const pointsMesh = new THREE.Points(pointsGeometry, pointsMaterial);
    pointsMesh.renderOrder = 2;
    root.add(pointsMesh);

    // Outer parcelRoot boundary frame
    const borderGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-PARCEL_PAD, 0, -PARCEL_PAD),
      new THREE.Vector3(PARCEL_PAD, 0, -PARCEL_PAD),
      new THREE.Vector3(PARCEL_PAD, 0, PARCEL_PAD),
      new THREE.Vector3(-PARCEL_PAD, 0, PARCEL_PAD),
    ]);
    const borderMaterial = new THREE.LineBasicMaterial({
      color: "#2E2E34",
      transparent: true,
      opacity: 0.95,
    });
    const borderLoop = new THREE.LineLoop(borderGeometry, borderMaterial);
    root.add(borderLoop);

    // Datum reference plane and four survey posts below the terrain
    const datumFloorGeometry = new THREE.PlaneGeometry(DATUM_PAD * 2, DATUM_PAD * 2);
    datumFloorGeometry.rotateX(-Math.PI / 2);
    const datumFloorMaterial = new THREE.MeshBasicMaterial({
      color: "#0c0e11",
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const datumFloor = new THREE.Mesh(datumFloorGeometry, datumFloorMaterial);
    datumFloor.position.y = DATUM_Y;
    root.add(datumFloor);

    const datumBorderGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-DATUM_PAD, DATUM_Y, -DATUM_PAD),
      new THREE.Vector3(DATUM_PAD, DATUM_Y, -DATUM_PAD),
      new THREE.Vector3(DATUM_PAD, DATUM_Y, DATUM_PAD),
      new THREE.Vector3(-DATUM_PAD, DATUM_Y, DATUM_PAD),
    ]);
    const datumBorderMaterial = new THREE.LineBasicMaterial({
      color: "#2e2e34",
      transparent: true,
      opacity: 0.62,
    });
    const datumBorderLoop = new THREE.LineLoop(datumBorderGeometry, datumBorderMaterial);
    root.add(datumBorderLoop);

    const datumPostsPositions = new Float32Array(4 * 2 * 3);
    let postCursor = 0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        datumPostsPositions[postCursor++] = sx * PARCEL_PAD;
        datumPostsPositions[postCursor++] = 0;
        datumPostsPositions[postCursor++] = sz * PARCEL_PAD;
        datumPostsPositions[postCursor++] = sx * PARCEL_PAD;
        datumPostsPositions[postCursor++] = DATUM_Y;
        datumPostsPositions[postCursor++] = sz * PARCEL_PAD;
      }
    }
    const datumPostsGeometry = new THREE.BufferGeometry();
    datumPostsGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(datumPostsPositions, 3),
    );
    const datumPostsMaterial = new THREE.LineBasicMaterial({
      color: "#3f3f46",
      transparent: true,
      opacity: 0.55,
    });
    const datumPosts = new THREE.LineSegments(datumPostsGeometry, datumPostsMaterial);
    root.add(datumPosts);

    // Sparse hotspot survey beacons (0, 2, or 4 visible depending on preset)
    const beaconPoleGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, BEACON_POLE_HEIGHT, 0),
    ]);
    const beaconRingGeometry = new THREE.RingGeometry(0.105, 0.145, 4);
    beaconRingGeometry.rotateX(-Math.PI / 2);
    const beaconNodeGeometry = new THREE.SphereGeometry(0.038, 10, 8);

    const hotspotMarkers: HotspotMarker[] = HOTSPOT_COORDS.map(([x, z], index) => {
      const group = new THREE.Group();
      const poleMat = new THREE.LineBasicMaterial({
        color: "#F59E0B",
        transparent: true,
        opacity: 0.55,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: "#F59E0B",
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      });
      const nodeMat = new THREE.MeshBasicMaterial({
        color: "#F59E0B",
        transparent: true,
        opacity: 0.95,
      });
      const pole = new THREE.Line(beaconPoleGeometry, poleMat);
      const ring = new THREE.Mesh(beaconRingGeometry, ringMat);
      ring.position.y = 0.02;
      const node = new THREE.Mesh(beaconNodeGeometry, nodeMat);
      node.position.y = BEACON_POLE_HEIGHT + 0.03;
      group.add(pole);
      group.add(ring);
      group.add(node);
      group.visible = false;
      root.add(group);
      return {
        group,
        poleMat,
        ringMat,
        nodeMat,
        ring,
        node,
        x,
        z,
        phase: index * 1.7,
      };
    });

    const baseColor = new THREE.Color("#2C2C32");
    const targetAccent = new THREE.Color(PRESET_SPECS[presetRef.current].accentHex);
    const currentAccent = targetAccent.clone();
    const mixedColor = new THREE.Color();

    let currentAmp = PRESET_SPECS[presetRef.current].amp;
    let currentBias = PRESET_SPECS[presetRef.current].elevationBias;
    let targetRotX = 0;
    let targetRotY = ROT_BASE_Y;
    let currentRotX = 0;
    let currentRotY = ROT_BASE_Y;
    let simTime = 0;
    let lastTimestamp = 0;
    let lastFrameDelta = 1 / 60;
    let inViewport = true;
    let rafId = 0;
    let disposed = false;

    const heights = new Float32Array(COLS * COLS);
    const coordsX = new Float32Array(COLS);
    const coordsZ = new Float32Array(COLS);
    for (let i = 0; i < COLS; i++) {
      const pos = -HALF + (i / SEGMENTS) * SIZE;
      coordsX[i] = pos;
      coordsZ[i] = pos;
    }

    const updateFrame = (instant: boolean) => {
      const spec = PRESET_SPECS[presetRef.current];
      targetAccent.set(spec.accentHex);

      const lerpFactor = instant ? 1 : 1 - Math.exp(-9 * lastFrameDelta);
      currentAmp += (spec.amp - currentAmp) * lerpFactor;
      currentBias += (spec.elevationBias - currentBias) * lerpFactor;
      currentAccent.lerp(targetAccent, lerpFactor);

      for (let zi = 0; zi < COLS; zi++) {
        const z = coordsZ[zi];
        for (let xi = 0; xi < COLS; xi++) {
          const x = coordsX[xi];
          const idx = zi * COLS + xi;
          const h = terrainHeight(x, z, simTime, currentAmp);
          heights[idx] = h;

          const pOff = idx * 3;
          pointPositions[pOff] = x;
          pointPositions[pOff + 1] = h;
          pointPositions[pOff + 2] = z;
          surfacePositions[pOff + 1] = h - SURFACE_OFFSET;

          const norm = spec.amp > 0 ? Math.min(1, h / Math.max(0.14, currentAmp)) : 0;
          const tColor = Math.max(0, Math.min(1, (norm - currentBias * 0.45) * 1.15));
          mixedColor.copy(baseColor).lerp(currentAccent, tColor * 0.85);
          pointColors[pOff] = mixedColor.r;
          pointColors[pOff + 1] = mixedColor.g;
          pointColors[pOff + 2] = mixedColor.b;
        }
      }

      let cursor = 0;
      const pushVertex = (xi: number, zi: number) => {
        const idx = zi * COLS + xi;
        const pOff = idx * 3;
        linePositions[cursor] = pointPositions[pOff];
        linePositions[cursor + 1] = pointPositions[pOff + 1];
        linePositions[cursor + 2] = pointPositions[pOff + 2];
        lineColors[cursor] = pointColors[pOff];
        lineColors[cursor + 1] = pointColors[pOff + 1];
        lineColors[cursor + 2] = pointColors[pOff + 2];
        cursor += 3;
      };

      for (let zi = 0; zi < COLS; zi++) {
        for (let xi = 0; xi < SEGMENTS; xi++) {
          pushVertex(xi, zi);
          pushVertex(xi + 1, zi);
        }
      }
      for (let xi = 0; xi < COLS; xi++) {
        for (let zi = 0; zi < SEGMENTS; zi++) {
          pushVertex(xi, zi);
          pushVertex(xi, zi + 1);
        }
      }

      linePosAttr.needsUpdate = true;
      lineColAttr.needsUpdate = true;
      pointPosAttr.needsUpdate = true;
      pointColAttr.needsUpdate = true;
      surfacePosAttr.needsUpdate = true;

      for (let i = 0; i < hotspotMarkers.length; i++) {
        const marker = hotspotMarkers[i];
        const visible = i < spec.hotspotCount;
        marker.group.visible = visible;
        if (!visible) continue;
        const y = terrainHeight(marker.x, marker.z, simTime, currentAmp);
        marker.group.position.set(marker.x, y, marker.z);
        marker.poleMat.color.copy(currentAccent);
        marker.ringMat.color.copy(currentAccent);
        marker.nodeMat.color.copy(currentAccent);
        const pulse = 0.5 + 0.5 * Math.sin(simTime * 2.4 + marker.phase);
        marker.ring.scale.setScalar(1 + pulse * 0.32);
        marker.ringMat.opacity = 0.35 + pulse * 0.5;
        marker.node.scale.setScalar(0.92 + pulse * 0.18);
      }

      currentRotX += (targetRotX - currentRotX) * (instant ? 1 : 0.06);
      currentRotY += (targetRotY - currentRotY) * (instant ? 1 : 0.06);
      root.rotation.x = currentRotX;
      root.rotation.y = currentRotY;
    };

    const renderOnce = (instant = false) => {
      updateFrame(instant);
      renderer.render(scene, camera);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      targetRotY = ROT_BASE_Y + nx * ROT_LIMIT_Y;
      targetRotX = ny * ROT_LIMIT_X;
      if (prefersReducedMotion) renderOnce(true);
    };

    const handlePointerLeave = () => {
      targetRotY = ROT_BASE_Y;
      targetRotX = 0;
      if (prefersReducedMotion) renderOnce(true);
    };

    container.addEventListener("pointermove", handlePointerMove);
    container.addEventListener("pointerleave", handlePointerLeave);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const nextW = container.clientWidth;
      const nextH = container.clientHeight;
      if (nextW === 0 || nextH === 0) return;
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      applyCameraFit();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(nextW, nextH);
      if (prefersReducedMotion) renderOnce(true);
    });
    resizeObserver.observe(container);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        inViewport = entries.some((entry) => entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    intersectionObserver.observe(container);

    const animate = (timestamp: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(animate);
      if (document.visibilityState !== "visible" || !inViewport) {
        lastTimestamp = timestamp;
        return;
      }
      const delta = lastTimestamp === 0 ? 0.016 : Math.min(0.05, (timestamp - lastTimestamp) / 1000);
      lastTimestamp = timestamp;
      lastFrameDelta = delta;
      simTime += delta;
      if (!prefersReducedMotion) {
        renderOnce(false);
      }
    };

    // Initial render
    renderOnce(true);
    if (!prefersReducedMotion) {
      rafId = window.requestAnimationFrame(animate);
    }

    const handlePresetWatch = window.setInterval(() => {
      if (prefersReducedMotion && !disposed) {
        renderOnce(true);
      }
    }, 120);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearInterval(handlePresetWatch);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerleave", handlePointerLeave);

      gridGeometry.dispose();
      gridMaterial.dispose();
      pointsGeometry.dispose();
      pointsMaterial.dispose();
      surfaceGeometry.dispose();
      surfaceMaterial.dispose();
      borderGeometry.dispose();
      borderMaterial.dispose();
      datumFloorGeometry.dispose();
      datumFloorMaterial.dispose();
      datumBorderGeometry.dispose();
      datumBorderMaterial.dispose();
      datumPostsGeometry.dispose();
      datumPostsMaterial.dispose();
      beaconPoleGeometry.dispose();
      beaconRingGeometry.dispose();
      beaconNodeGeometry.dispose();
      for (const m of hotspotMarkers) {
        m.poleMat.dispose();
        m.ringMat.dispose();
        m.nodeMat.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglUnavailable) {
    return (
      <div className="akar-lp-webgl-fallback" aria-label="Parcel wireframe fallback">
        <span>parcel-bakau-001</span>
        <span className="akar-lp-muted">WebGL unavailable in this browser.</span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="akar-lp-canvas"
      role="img"
      aria-label={`Interactive 3D topographic parcel preview showing ${preset.replace("_", " ")} satellite state`}
    />
  );
}
