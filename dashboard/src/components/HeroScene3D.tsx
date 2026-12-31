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
    amp: 0.86,
    accentHex: "#059669",
    hotspotCount: 0,
    elevationBias: 0.28,
  },
  degraded: {
    amp: 0.52,
    accentHex: "#D97706",
    hotspotCount: 2,
    elevationBias: 0.34,
  },
  fire_hotspot: {
    amp: 0.24,
    accentHex: "#DC2626",
    hotspotCount: 4,
    elevationBias: 0.4,
  },
};

const HOTSPOT_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-1.35, -0.65],
  [1.25, 0.9],
  [-0.45, 1.85],
  [1.85, -1.35],
];

const SEGMENTS = 32;
const COLS = SEGMENTS + 1;
const SIZE = 6.2;
const HALF = SIZE / 2;
const PARCEL_PAD = HALF + 0.18;
const DATUM_PAD = PARCEL_PAD + 0.22;
const DATUM_Y = -0.45;
const SURFACE_OFFSET = 0.026;
const BEACON_POLE_HEIGHT = 0.78;
const BEACON_NODE_Y = BEACON_POLE_HEIGHT + 0.05;
const SCAN_HEIGHT = 0.95;
const FIELD_GAIN = 1.42;
const CAMERA_FOV = 30;
const CAMERA_REF_ASPECT = 1.42;
const CAMERA_BASE = new THREE.Vector3(6.4, 6.2, 8.8).multiplyScalar(1.36);
const CAMERA_TARGET = new THREE.Vector3(0, -0.14, 0);
const ROT_BASE_Y = -0.3;
const ROT_LIMIT_Y = 0.14;
const ROT_LIMIT_X = 0.07;
const FOG_COLOR = 0xf6f7f6;

function terrainHeight(x: number, z: number, t: number, amp: number): number {
  const edgeX = Math.cos((x / HALF) * (Math.PI * 0.46));
  const edgeZ = Math.cos((z / HALF) * (Math.PI * 0.46));
  const envelope = Math.max(0, edgeX * edgeZ);
  if (envelope <= 0 || amp <= 0) return 0;

  // Asymmetric mangrove ridge lines + tidal channel instead of one symmetric mound.
  const ridgeA =
    Math.exp(-Math.pow((x * 0.86 - z * 0.42 + 0.82) / 0.98, 2)) *
    (0.74 + 0.26 * Math.cos((x + z) * 1.35 + 0.5 + t * 0.14));
  const ridgeB =
    Math.exp(-Math.pow((x * 0.5 + z * 0.96 - 1.12) / 0.82, 2)) *
    (0.66 + 0.34 * Math.sin(x * 1.55 - 0.65 - t * 0.11));
  const ridgeC = Math.exp(-Math.pow((x * 0.98 + z * 0.3 + 1.62) / 0.62, 2)) * 0.52;
  const channel = Math.exp(-Math.pow((x * 0.74 - z * 0.86 + 0.16) / 0.48, 2));
  const micro = 0.5 + 0.5 * Math.sin(x * 1.42 + t * 0.36) * Math.cos(z * 1.58 - t * 0.28);
  const field = Math.max(
    0,
    ridgeA * 0.54 + ridgeB * 0.48 + ridgeC * 0.3 - channel * 0.36 + micro * 0.16,
  );

  return Math.min(1, field * FIELD_GAIN) * amp * Math.pow(envelope, 0.72);
}

interface HotspotMarker {
  group: THREE.Group;
  poleMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  nodeMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  halo: THREE.Mesh;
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

    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.1, 120);

    const applyCameraFit = () => {
      const aspect = camera.aspect || 1;
      const fit = Math.max(1, CAMERA_REF_ASPECT / aspect);
      camera.position.copy(CAMERA_BASE).multiplyScalar(fit);
      camera.lookAt(CAMERA_TARGET);
      camera.updateMatrixWorld();
      const distance = camera.position.distanceTo(CAMERA_TARGET);
      fog.near = distance * 0.9;
      fog.far = distance * 1.52;
    };
    applyCameraFit();

    const root = new THREE.Group();
    scene.add(root);

    // Subtle elevation-shaded terrain skin just below the grid so contours read as volume.
    const surfaceGeometry = new THREE.BufferGeometry();
    const surfacePositions = new Float32Array(COLS * COLS * 3);
    const surfaceColors = new Float32Array(COLS * COLS * 3);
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
    const surfaceColorAttr = new THREE.BufferAttribute(surfaceColors, 3);
    surfaceGeometry.setAttribute("position", surfacePosAttr);
    surfaceGeometry.setAttribute("color", surfaceColorAttr);
    surfaceGeometry.setIndex(new THREE.BufferAttribute(surfaceIndices, 1));
    const surfaceMaterial = new THREE.MeshBasicMaterial({
      color: "#ffffff",
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeometry, surfaceMaterial);
    surfaceMesh.frustumCulled = false;
    surfaceMesh.renderOrder = 0;
    root.add(surfaceMesh);

    // Build 32×32 lidar grid (horizontal + vertical line segments only)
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
      opacity: 0.97,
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
      size: 0.054,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      sizeAttenuation: true,
    });
    const pointsMesh = new THREE.Points(pointsGeometry, pointsMaterial);
    pointsMesh.renderOrder = 2;
    root.add(pointsMesh);

    // Crisp canopy-peak points that sit slightly brighter above ridge tops.
    const peakPositions = new Float32Array(COLS * COLS * 3);
    const peakColors = new Float32Array(COLS * COLS * 3);
    const peakGeometry = new THREE.BufferGeometry();
    const peakPosAttr = new THREE.BufferAttribute(peakPositions, 3);
    const peakColAttr = new THREE.BufferAttribute(peakColors, 3);
    peakGeometry.setAttribute("position", peakPosAttr);
    peakGeometry.setAttribute("color", peakColAttr);
    const peakMaterial = new THREE.PointsMaterial({
      size: 0.115,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      sizeAttenuation: true,
      depthWrite: false,
    });
    const peakPoints = new THREE.Points(peakGeometry, peakMaterial);
    peakPoints.frustumCulled = false;
    peakPoints.renderOrder = 3;
    root.add(peakPoints);

    // Outer parcelRoot boundary frame
    const borderGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-PARCEL_PAD, 0, -PARCEL_PAD),
      new THREE.Vector3(PARCEL_PAD, 0, -PARCEL_PAD),
      new THREE.Vector3(PARCEL_PAD, 0, PARCEL_PAD),
      new THREE.Vector3(-PARCEL_PAD, 0, PARCEL_PAD),
    ]);
    const borderMaterial = new THREE.LineBasicMaterial({
      color: "#475569",
      transparent: true,
      opacity: 0.95,
    });
    const borderLoop = new THREE.LineLoop(borderGeometry, borderMaterial);
    root.add(borderLoop);

    // Datum reference plane, border, survey posts and coordinate ticks below the terrain
    const datumFloorGeometry = new THREE.PlaneGeometry(DATUM_PAD * 2, DATUM_PAD * 2);
    datumFloorGeometry.rotateX(-Math.PI / 2);
    const datumFloorMaterial = new THREE.MeshBasicMaterial({
      color: "#e7eeea",
      transparent: true,
      opacity: 0.88,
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
      color: "#64748b",
      transparent: true,
      opacity: 0.95,
    });
    const datumBorderLoop = new THREE.LineLoop(datumBorderGeometry, datumBorderMaterial);
    root.add(datumBorderLoop);

    // Four corner survey posts: crisp poles from datum floor up to parcel edge.
    const datumPosts = new THREE.Group();
    const postHeight = Math.abs(DATUM_Y);
    const datumPostGeometry = new THREE.CylinderGeometry(0.014, 0.019, postHeight, 6);
    const datumPostMaterial = new THREE.MeshBasicMaterial({
      color: "#475569",
      transparent: true,
      opacity: 0.95,
    });
    const datumPostCapGeometry = new THREE.SphereGeometry(0.032, 10, 8);
    const datumPostCapMaterial = new THREE.MeshBasicMaterial({ color: "#334155" });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(datumPostGeometry, datumPostMaterial);
        post.position.set(sx * PARCEL_PAD, DATUM_Y / 2, sz * PARCEL_PAD);
        datumPosts.add(post);
        const cap = new THREE.Mesh(datumPostCapGeometry, datumPostCapMaterial);
        cap.position.set(sx * PARCEL_PAD, 0.012, sz * PARCEL_PAD);
        datumPosts.add(cap);
      }
    }
    root.add(datumPosts);

    const tickPositions: number[] = [];
    const tickDivisions = 8;
    const tickLen = 0.11;
    for (let i = 1; i < tickDivisions; i++) {
      const p = -DATUM_PAD + (i / tickDivisions) * (DATUM_PAD * 2);
      for (const s of [-1, 1]) {
        // ticks on the X-parallel edges
        tickPositions.push(
          p,
          DATUM_Y,
          s * DATUM_PAD,
          p,
          DATUM_Y,
          s * (DATUM_PAD - tickLen),
        );
        // ticks on the Z-parallel edges
        tickPositions.push(
          s * DATUM_PAD,
          DATUM_Y,
          p,
          s * (DATUM_PAD - tickLen),
          DATUM_Y,
          p,
        );
      }
    }
    const datumTicksGeometry = new THREE.BufferGeometry();
    datumTicksGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(tickPositions), 3),
    );
    const datumTicksMaterial = new THREE.LineBasicMaterial({
      color: "#64748b",
      transparent: true,
      opacity: 0.82,
    });
    const datumTicks = new THREE.LineSegments(datumTicksGeometry, datumTicksMaterial);
    root.add(datumTicks);

    // Satellite lidar scan sweep line (main hairline + faint translucent band)
    const scanGroup = new THREE.Group();
    scanGroup.position.y = SCAN_HEIGHT;
    const scanLineGeometry = new THREE.PlaneGeometry(SIZE + 0.06, 0.042);
    scanLineGeometry.rotateX(-Math.PI / 2);
    const scanLineMaterial = new THREE.MeshBasicMaterial({
      color: "#059669",
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const scanLine = new THREE.Mesh(scanLineGeometry, scanLineMaterial);
    scanGroup.add(scanLine);

    const scanBandGeometry = new THREE.PlaneGeometry(SIZE + 0.06, 0.26);
    scanBandGeometry.rotateX(-Math.PI / 2);
    const scanBandMaterial = new THREE.MeshBasicMaterial({
      color: "#059669",
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const scanBand = new THREE.Mesh(scanBandGeometry, scanBandMaterial);
    scanBand.position.y = -0.002;
    scanGroup.add(scanBand);
    scanGroup.renderOrder = 4;
    root.add(scanGroup);

    // Hotspot survey beacons (0, 2, or 4 visible depending on preset)
    const beaconPoleGeometry = new THREE.CylinderGeometry(0.016, 0.024, BEACON_POLE_HEIGHT, 6);
    beaconPoleGeometry.translate(0, BEACON_POLE_HEIGHT / 2, 0);
    const beaconRingGeometry = new THREE.RingGeometry(0.148, 0.2, 4);
    beaconRingGeometry.rotateX(-Math.PI / 2);
    const beaconHaloGeometry = new THREE.RingGeometry(0.235, 0.258, 4);
    beaconHaloGeometry.rotateX(-Math.PI / 2);
    const beaconNodeGeometry = new THREE.SphereGeometry(0.058, 12, 10);

    const hotspotMarkers: HotspotMarker[] = HOTSPOT_COORDS.map(([x, z], index) => {
      const group = new THREE.Group();
      const poleMat = new THREE.MeshBasicMaterial({
        color: "#D97706",
        transparent: true,
        opacity: 0.95,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: "#D97706",
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const haloMat = new THREE.MeshBasicMaterial({
        color: "#D97706",
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const nodeMat = new THREE.MeshBasicMaterial({
        color: "#D97706",
        transparent: true,
        opacity: 1,
      });
      const pole = new THREE.Mesh(beaconPoleGeometry, poleMat);
      const ring = new THREE.Mesh(beaconRingGeometry, ringMat);
      ring.position.y = 0.025;
      const halo = new THREE.Mesh(beaconHaloGeometry, haloMat);
      halo.position.y = 0.03;
      const node = new THREE.Mesh(beaconNodeGeometry, nodeMat);
      node.position.y = BEACON_NODE_Y;
      group.add(pole);
      group.add(ring);
      group.add(halo);
      group.add(node);
      group.visible = false;
      root.add(group);
      return {
        group,
        poleMat,
        ringMat,
        haloMat,
        nodeMat,
        ring,
        halo,
        node,
        x,
        z,
        phase: index * 1.7,
      };
    });

    const baseColor = new THREE.Color("#475569");
    const targetAccent = new THREE.Color(PRESET_SPECS[presetRef.current].accentHex);
    const currentAccent = targetAccent.clone();
    const mixedColor = new THREE.Color();
    const peakColor = new THREE.Color();
    const inkColor = new THREE.Color("#0b1210");
    const surfaceLowColor = new THREE.Color("#edf2ef");
    const surfaceWhite = new THREE.Color("#ffffff");
    const surfaceHighColor = new THREE.Color();
    const surfaceMixed = new THREE.Color();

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
      surfaceHighColor.copy(currentAccent).lerp(surfaceWhite, 0.78);

      let peakCursor = 0;

      for (let zi = 0; zi < COLS; zi++) {
        const z = coordsZ[zi];
        for (let xi = 0; xi < COLS; xi++) {
          const x = coordsX[xi];
          const idx = zi * COLS + xi;
          const h = terrainHeight(x, z, simTime, currentAmp);

          const pOff = idx * 3;
          pointPositions[pOff] = x;
          pointPositions[pOff + 1] = h;
          pointPositions[pOff + 2] = z;
          surfacePositions[pOff + 1] = h - SURFACE_OFFSET;

          const norm =
            currentAmp > 0.001 ? Math.min(1, h / Math.max(0.18, currentAmp)) : 0;
          const tColor = Math.max(
            0,
            Math.min(1, (norm - currentBias) / Math.max(0.28, 1 - currentBias)),
          );
          mixedColor.copy(baseColor).lerp(currentAccent, tColor * 0.92);
          pointColors[pOff] = mixedColor.r;
          pointColors[pOff + 1] = mixedColor.g;
          pointColors[pOff + 2] = mixedColor.b;

          surfaceMixed.copy(surfaceLowColor).lerp(surfaceHighColor, Math.pow(norm, 1.15));
          surfaceColors[pOff] = surfaceMixed.r;
          surfaceColors[pOff + 1] = surfaceMixed.g;
          surfaceColors[pOff + 2] = surfaceMixed.b;

          if (norm > 0.56) {
            peakColor.copy(currentAccent);
            peakPositions[peakCursor] = x;
            peakPositions[peakCursor + 1] = h + 0.018;
            peakPositions[peakCursor + 2] = z;
            peakColors[peakCursor] = peakColor.r;
            peakColors[peakCursor + 1] = peakColor.g;
            peakColors[peakCursor + 2] = peakColor.b;
            peakCursor += 3;
          }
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
      surfaceColorAttr.needsUpdate = true;
      peakPosAttr.needsUpdate = true;
      peakColAttr.needsUpdate = true;
      peakGeometry.setDrawRange(0, peakCursor / 3);

      // Scan sweep back and forth along Z; static at Z=0 under reduced motion.
      const sweepPhase = prefersReducedMotion ? 0 : Math.sin(simTime * 0.52);
      scanGroup.position.z = sweepPhase * (HALF + 0.08);
      scanLineMaterial.color.copy(currentAccent);
      scanBandMaterial.color.copy(currentAccent);

      for (let i = 0; i < hotspotMarkers.length; i++) {
        const marker = hotspotMarkers[i];
        const visible = i < spec.hotspotCount;
        marker.group.visible = visible;
        if (!visible) continue;
        const y = terrainHeight(marker.x, marker.z, simTime, currentAmp);
        marker.group.position.set(marker.x, y - 0.012, marker.z);
        marker.poleMat.color.copy(currentAccent);
        marker.ringMat.color.copy(currentAccent);
        marker.haloMat.color.copy(currentAccent);
        marker.nodeMat.color.copy(currentAccent).lerp(inkColor, 0.2);

        const pulse = 0.5 + 0.5 * Math.sin(simTime * 2.2 + marker.phase);
        marker.ring.scale.setScalar(1 + pulse * 0.22);
        marker.ringMat.opacity = 0.68 + pulse * 0.28;
        marker.halo.scale.setScalar(0.92 + pulse * 0.5);
        marker.haloMat.opacity = 0.34 - pulse * 0.18;
        marker.node.scale.setScalar(0.9 + pulse * 0.22);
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
      peakGeometry.dispose();
      peakMaterial.dispose();
      surfaceGeometry.dispose();
      surfaceMaterial.dispose();
      borderGeometry.dispose();
      borderMaterial.dispose();
      datumFloorGeometry.dispose();
      datumFloorMaterial.dispose();
      datumBorderGeometry.dispose();
      datumBorderMaterial.dispose();
      datumPostGeometry.dispose();
      datumPostMaterial.dispose();
      datumPostCapGeometry.dispose();
      datumPostCapMaterial.dispose();
      datumTicksGeometry.dispose();
      datumTicksMaterial.dispose();
      scanLineGeometry.dispose();
      scanLineMaterial.dispose();
      scanBandGeometry.dispose();
      scanBandMaterial.dispose();
      beaconPoleGeometry.dispose();
      beaconRingGeometry.dispose();
      beaconHaloGeometry.dispose();
      beaconNodeGeometry.dispose();
      for (const m of hotspotMarkers) {
        m.poleMat.dispose();
        m.ringMat.dispose();
        m.haloMat.dispose();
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
