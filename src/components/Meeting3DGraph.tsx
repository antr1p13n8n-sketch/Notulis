import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import type {
  DecisionGraphNode,
  DecisionNodeType,
  MeetingDecisionGraph,
} from "../types/meeting";

interface Meeting3DGraphProps {
  graph: MeetingDecisionGraph;
  isPreviewMode?: boolean;
  selectedNodeId: string | null;
  onSelectNode: (node: DecisionGraphNode | null) => void;
}

const NODE_STYLE: Record<
  DecisionNodeType,
  { color: number; hex: string; label: string; radius: number }
> = {
  topic: { color: 0x38bdf8, hex: "#38bdf8", label: "Topik", radius: 0.56 },
  decision: { color: 0x10b981, hex: "#10b981", label: "Keputusan", radius: 0.62 },
  action: { color: 0x818cf8, hex: "#818cf8", label: "Tugas", radius: 0.54 },
  risk: { color: 0xf43f5e, hex: "#f43f5e", label: "Risiko", radius: 0.6 },
  speaker: { color: 0xfbbf24, hex: "#fbbf24", label: "Pembicara", radius: 0.5 },
};

const FILTER_OPTIONS: Array<{ id: DecisionNodeType | "all"; label: string; dotHex: string }> = [
  { id: "all", label: "Semua", dotHex: "#e2e8f0" },
  { id: "topic", label: "Topik", dotHex: NODE_STYLE.topic.hex },
  { id: "decision", label: "Keputusan", dotHex: NODE_STYLE.decision.hex },
  { id: "action", label: "Tugas", dotHex: NODE_STYLE.action.hex },
  { id: "risk", label: "Risiko", dotHex: NODE_STYLE.risk.hex },
  { id: "speaker", label: "Pembicara", dotHex: NODE_STYLE.speaker.hex },
];

const DEFAULT_CAM_POS = new THREE.Vector3(0, 5.4, 15.2);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.2, 0);

function detectSoftwareRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "");
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function truncateLabel(text: string, maxLen = 22): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function createFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;

    const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.48);
    grad.addColorStop(0, "rgba(56, 189, 248, 0.22)");
    grad.addColorStop(0.32, "rgba(79, 70, 229, 0.12)");
    grad.addColorStop(0.68, "rgba(15, 23, 42, 0.04)");
    grad.addColorStop(1, "rgba(7, 11, 22, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.lineWidth = 1.5;
    [64, 122, 182, 232].forEach((r, idx) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle =
        idx % 2 === 0 ? "rgba(56, 189, 248, 0.22)" : "rgba(148, 163, 184, 0.12)";
      ctx.stroke();
    });

    // Subtle radial ticks
    ctx.strokeStyle = "rgba(129, 140, 248, 0.18)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 182, cy + Math.sin(a) * 182);
      ctx.lineTo(cx + Math.cos(a) * (i % 3 === 0 ? 198 : 190), cy + Math.sin(a) * (i % 3 === 0 ? 198 : 190));
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLabelSpriteTexture(
  text: string,
  accentHex: string,
  maxAnisotropy: number
): { texture: THREE.CanvasTexture; aspect: number } {
  const canvas = document.createElement("canvas");
  const w = 512;
  const h = 112;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, w, h);

    // Crisp rounded slate badge
    const x = 14;
    const y = 16;
    const rw = w - 28;
    const rh = h - 32;
    const radius = 20;

    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + rw - radius, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + radius);
    ctx.lineTo(x + rw, y + rh - radius);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - radius, y + rh);
    ctx.lineTo(x + radius, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.fillStyle = "rgba(10, 16, 30, 0.90)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    // Accent dot
    ctx.beginPath();
    ctx.arc(x + 30, y + rh / 2, 10, 0, Math.PI * 2);
    ctx.fillStyle = accentHex;
    ctx.fill();

    // Text
    ctx.font = "600 31px Inter, system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "#f1f5f9";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(truncateLabel(text, 21), x + 54, y + rh / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return { texture: tex, aspect: w / h };
}

function getCoreAccentColor(alignmentScore: number): number {
  if (alignmentScore >= 75) return 0x10b981;
  if (alignmentScore >= 50) return 0x38bdf8;
  return 0xf43f5e;
}

function computeNodeBasePosition(
  node: DecisionGraphNode,
  indexInType: number,
  totalInType: number
): THREE.Vector3 {
  const safeTotal = Math.max(1, totalInType);
  const angleOffset: Record<DecisionNodeType, number> = {
    topic: 0,
    decision: 0.45,
    action: 0.9,
    risk: 1.35,
    speaker: 1.9,
  };
  const orbitRadius: Record<DecisionNodeType, number> = {
    topic: 4.5,
    decision: 6.2,
    action: 7.4,
    risk: 5.5,
    speaker: 8.1,
  };
  const baseY: Record<DecisionNodeType, number> = {
    topic: 0.95,
    decision: 2.05,
    action: -0.45,
    risk: -1.65,
    speaker: 1.35,
  };

  const theta = angleOffset[node.type] + (indexInType / safeTotal) * Math.PI * 2;
  const r = orbitRadius[node.type] + (indexInType % 2 === 0 ? 0.25 : -0.35);
  const bob = Math.sin(indexInType * 2.1 + angleOffset[node.type]) * 0.48;
  return new THREE.Vector3(Math.cos(theta) * r, baseY[node.type] + bob, Math.sin(theta) * r);
}

interface NodeVisualRecord {
  node: DecisionGraphNode;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  coreMat: THREE.MeshPhysicalMaterial;
  collarMat: THREE.MeshStandardMaterial;
  haloMesh?: THREE.Mesh;
  spriteMat: THREE.SpriteMaterial;
  basePos: THREE.Vector3;
  phase: number;
}

interface LinkVisualRecord {
  source: string;
  target: string;
  curve: THREE.CatmullRomCurve3;
  tubeMat: THREE.MeshStandardMaterial;
  pulseMesh: THREE.Mesh;
  pulseMat: THREE.MeshStandardMaterial;
  speed: number;
  offset: number;
}

export function Meeting3DGraph({
  graph,
  isPreviewMode = false,
  selectedNodeId,
  onSelectNode,
}: Meeting3DGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [activeFilter, setActiveFilter] = useState<DecisionNodeType | "all">("all");
  const [spreadFactor, setSpreadFactor] = useState(1.0);
  const [isAutoRotate, setIsAutoRotate] = useState(true);
  const [isDockCollapsed, setIsDockCollapsed] = useState(false);

  // Refs synced to animation loop so React UI never recreates WebGL
  const filterRef = useRef<DecisionNodeType | "all">("all");
  const spreadRef = useRef(1.0);
  const currentSpreadRef = useRef(1.0);
  const autoRotateRef = useRef(true);
  const selectedIdRef = useRef<string | null>(selectedNodeId);
  const onSelectNodeRef = useRef(onSelectNode);

  useEffect(() => {
    filterRef.current = activeFilter;
  }, [activeFilter]);

  useEffect(() => {
    spreadRef.current = spreadFactor;
  }, [spreadFactor]);

  useEffect(() => {
    autoRotateRef.current = isAutoRotate;
  }, [isAutoRotate]);

  useEffect(() => {
    selectedIdRef.current = selectedNodeId;
  }, [selectedNodeId]);

  useEffect(() => {
    onSelectNodeRef.current = onSelectNode;
  }, [onSelectNode]);

  // Press H to toggle bottom control dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "h" || e.key === "H") {
        setIsDockCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Scene refs shared between initialization effect & graph rebuild effect
  const sceneStateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    constellationGroup: THREE.Group;
    linksGroup: THREE.Group;
    coreAccentMat: THREE.MeshPhysicalMaterial;
    coreRingMat: THREE.MeshStandardMaterial;
    nodeRecords: Map<string, NodeVisualRecord>;
    linkRecords: LinkVisualRecord[];
    hitTargets: THREE.Object3D[];
    isSoftwareGl: boolean;
    maxAnisotropy: number;
    disposeConstellation: () => void;
    cameraGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null;
  } | null>(null);

  const nodeTypeCounts = useMemo(() => {
    const counts: Record<DecisionNodeType | "all", number> = {
      all: graph.nodes.length,
      topic: 0,
      decision: 0,
      action: 0,
      risk: 0,
      speaker: 0,
    };
    for (const n of graph.nodes) {
      counts[n.type] += 1;
    }
    return counts;
  }, [graph.nodes]);

  const handleResetView = () => {
    const st = sceneStateRef.current;
    if (!st) return;
    st.cameraGoal = {
      pos: DEFAULT_CAM_POS.clone(),
      target: DEFAULT_CAM_TARGET.clone(),
    };
    onSelectNode(null);
  };

  // Initialize Three.js engine once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const width = Math.max(320, mount.clientWidth);
    const height = Math.max(320, mount.clientHeight);

    const probeCanvas = document.createElement("canvas");
    const probeCtx =
      probeCanvas.getContext("webgl2") || probeCanvas.getContext("webgl");
    const isSoftwareGl = probeCtx ? detectSoftwareRenderer(probeCtx) : false;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: "high-performance",
      alpha: false,
    });
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b16);
    scene.fog = new THREE.FogExp2(0x070b16, 0.025);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 120);
    camera.position.copy(DEFAULT_CAM_POS);
    camera.layers.enable(1);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 5.5;
    controls.maxDistance = 26;
    controls.maxPolarAngle = Math.PI * 0.62;
    controls.minPolarAngle = Math.PI * 0.12;
    controls.autoRotate = !isSoftwareGl;
    controls.autoRotateSpeed = 0.55;
    controls.update();

    // Lighting rig (warm key, cool hemisphere fill, violet rim)
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(10, 14, 9);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -12;
      keyLight.shadow.camera.right = 12;
      keyLight.shadow.camera.top = 12;
      keyLight.shadow.camera.bottom = -12;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x818cf8, 1.35);
    rimLight.position.set(-11, 6, -10);
    scene.add(rimLight);

    const corePointLight = new THREE.PointLight(0x38bdf8, 8, 16, 2);
    corePointLight.position.set(0, 0.4, 0);
    scene.add(corePointLight);

    // Procedural floor studio disc
    const floorTex = createFloorTexture();
    const floorGeo = new THREE.PlaneGeometry(28, 28);
    const floorMat = new THREE.MeshBasicMaterial({
      map: floorTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -3.6;
    scene.add(floorMesh);

    // Composite Multi-Part Central Intelligence Core
    const coreGroup = new THREE.Group();
    coreGroup.position.set(0, 0.2, 0);
    scene.add(coreGroup);

    const coreGeo = new THREE.OctahedronGeometry(0.95, 1);
    const coreAccentMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.55,
      roughness: 0.18,
      metalness: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreAccentMat);
    coreGroup.add(coreMesh);

    const shellGeo = new THREE.IcosahedronGeometry(1.38, 1);
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: isSoftwareGl ? 0.22 : 0.35,
      transmission: isSoftwareGl ? 0 : 0.65,
      ior: 1.38,
      depthWrite: false,
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    shellMesh.renderOrder = 2;
    coreGroup.add(shellMesh);

    const ringGeo1 = new THREE.TorusGeometry(1.78, 0.045, 16, 64);
    const coreRingMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.9,
      roughness: 0.22,
      emissive: 0x1e293b,
      emissiveIntensity: 0.25,
    });
    const gyroRing1 = new THREE.Mesh(ringGeo1, coreRingMat);
    gyroRing1.rotation.x = Math.PI * 0.42;
    coreGroup.add(gyroRing1);

    const ringGeo2 = new THREE.TorusGeometry(2.12, 0.032, 16, 64);
    const gyroRing2 = new THREE.Mesh(ringGeo2, coreRingMat);
    gyroRing2.rotation.y = Math.PI * 0.35;
    gyroRing2.rotation.x = -Math.PI * 0.18;
    coreGroup.add(gyroRing2);

    const capGeo = new THREE.ConeGeometry(0.24, 0.55, 6);
    const capTop = new THREE.Mesh(capGeo, coreRingMat);
    capTop.position.y = 1.66;
    const capBottom = new THREE.Mesh(capGeo, coreRingMat);
    capBottom.position.y = -1.66;
    capBottom.rotation.z = Math.PI;
    coreGroup.add(capTop, capBottom);

    const finGeo = new THREE.BoxGeometry(0.12, 0.52, 0.18);
    const fins: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(finGeo, coreRingMat);
      const a = (i / 4) * Math.PI * 2;
      fin.position.set(Math.cos(a) * 1.78, 0, Math.sin(a) * 1.78);
      fin.rotation.y = -a;
      gyroRing1.add(fin);
      fins.push(fin);
    }

    // Instanced ambient orbital data motes
    const moteCount = 120;
    const moteGeo = new THREE.OctahedronGeometry(0.055, 0);
    const moteMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.6,
      roughness: 0.25,
      metalness: 0.2,
    });
    const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    motes.frustumCulled = false;

    const moteMeta = Array.from({ length: moteCount }, (_, i) => {
      const seed = i * 1.6180339;
      return {
        radius: 3.4 + ((seed * 13.7) % 8.2),
        angle: (seed * 6.283) % (Math.PI * 2),
        height: -3.0 + ((seed * 7.3) % 7.2),
        speed: 0.08 + ((seed * 2.3) % 0.14),
        scale: 0.55 + ((seed * 3.1) % 0.9),
      };
    });

    const scratchObj = new THREE.Object3D();
    for (let i = 0; i < moteCount; i++) {
      const m = moteMeta[i];
      scratchObj.position.set(
        Math.cos(m.angle) * m.radius,
        m.height,
        Math.sin(m.angle) * m.radius
      );
      scratchObj.scale.setScalar(m.scale);
      scratchObj.updateMatrix();
      motes.setMatrixAt(i, scratchObj.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
    motes.computeBoundingSphere();
    scene.add(motes);

    const constellationGroup = new THREE.Group();
    scene.add(constellationGroup);
    const linksGroup = new THREE.Group();
    scene.add(linksGroup);

    const stateObj = {
      renderer,
      scene,
      camera,
      controls,
      constellationGroup,
      linksGroup,
      coreAccentMat,
      coreRingMat,
      nodeRecords: new Map<string, NodeVisualRecord>(),
      linkRecords: [] as LinkVisualRecord[],
      hitTargets: [] as THREE.Object3D[],
      isSoftwareGl,
      maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
      disposeConstellation: () => {},
      cameraGoal: null as { pos: THREE.Vector3; target: THREE.Vector3 } | null,
    };
    sceneStateRef.current = stateObj;

    // Cancel camera animation as soon as user interacts
    const onControlStart = () => {
      stateObj.cameraGoal = null;
    };
    controls.addEventListener("start", onControlStart);

    // Raycasting on pointer click (ignore drag gestures > 6px)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const toNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 36) return;

      toNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(stateObj.hitTargets, false);
      if (hits.length > 0) {
        const hitNode = hits[0].object.userData.node as DecisionGraphNode | undefined;
        if (hitNode) {
          onSelectNodeRef.current(hitNode);
          const rec = stateObj.nodeRecords.get(hitNode.id);
          if (rec) {
            const worldPos = new THREE.Vector3();
            rec.group.getWorldPosition(worldPos);
            const offset = worldPos.clone().normalize().multiplyScalar(5.8);
            offset.y += 1.6;
            stateObj.cameraGoal = {
              pos: worldPos.clone().add(offset),
              target: worldPos,
            };
          }
          return;
        }
      }
      onSelectNodeRef.current(null);
    };

    let lastHoverCheck = 0;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 50) return;
      lastHoverCheck = now;
      toNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(stateObj.hitTargets, false);
      renderer.domElement.style.cursor = hits.length > 0 ? "pointer" : "grab";
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);

    // ResizeObserver for crisp responsive sizing
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        const h = Math.max(240, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(mount);

    // Animation loop with software-GL fence sync throttle
    const clock = new THREE.Clock();
    const scratchCurvePt = new THREE.Vector3();
    let rafId = 0;
    let timeoutId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      if (!isSoftwareGl) {
        rafId = requestAnimationFrame(cb);
        return;
      }
      const gl2 = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl2.fenceSync === "function") {
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl2.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl2.deleteSync(sync);
            return;
          }
          if (!sync || gl2.clientWaitSync(sync, 0, 0) !== gl2.TIMEOUT_EXPIRED) {
            if (sync) gl2.deleteSync(sync);
            timeoutId = window.setTimeout(cb, 80);
            return;
          }
          timeoutId = window.setTimeout(poll, 16);
        };
        timeoutId = window.setTimeout(poll, 16);
      } else {
        timeoutId = window.setTimeout(cb, 80);
      }
    };

    const tick = () => {
      if (disposed) return;
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;

      controls.autoRotate = !isSoftwareGl && autoRotateRef.current && !stateObj.cameraGoal;
      controls.update();

      // Smooth camera transition
      if (stateObj.cameraGoal) {
        camera.position.x = THREE.MathUtils.damp(
          camera.position.x,
          stateObj.cameraGoal.pos.x,
          4.2,
          dt
        );
        camera.position.y = THREE.MathUtils.damp(
          camera.position.y,
          stateObj.cameraGoal.pos.y,
          4.2,
          dt
        );
        camera.position.z = THREE.MathUtils.damp(
          camera.position.z,
          stateObj.cameraGoal.pos.z,
          4.2,
          dt
        );
        controls.target.x = THREE.MathUtils.damp(
          controls.target.x,
          stateObj.cameraGoal.target.x,
          4.2,
          dt
        );
        controls.target.y = THREE.MathUtils.damp(
          controls.target.y,
          stateObj.cameraGoal.target.y,
          4.2,
          dt
        );
        controls.target.z = THREE.MathUtils.damp(
          controls.target.z,
          stateObj.cameraGoal.target.z,
          4.2,
          dt
        );
        if (
          camera.position.distanceTo(stateObj.cameraGoal.pos) < 0.08 &&
          controls.target.distanceTo(stateObj.cameraGoal.target) < 0.08
        ) {
          stateObj.cameraGoal = null;
        }
      }

      // Animate central core gyroscopes
      coreMesh.rotation.y = elapsed * 0.45;
      coreMesh.rotation.x = Math.sin(elapsed * 0.35) * 0.28;
      shellMesh.rotation.y = -elapsed * 0.16;
      gyroRing1.rotation.z = elapsed * 0.38;
      gyroRing2.rotation.y = elapsed * 0.28 + Math.PI * 0.35;
      coreGroup.position.y = 0.2 + Math.sin(elapsed * 0.8) * 0.14;

      // Smoothly damp spread factor
      currentSpreadRef.current = THREE.MathUtils.damp(
        currentSpreadRef.current,
        spreadRef.current,
        5.5,
        dt
      );
      const spread = currentSpreadRef.current;
      stateObj.linksGroup.scale.setScalar(spread);
      const filter = filterRef.current;
      const selectedId = selectedIdRef.current;

      // Collect neighbors of selected node
      const connectedIds = new Set<string>();
      if (selectedId) {
        connectedIds.add(selectedId);
        for (const lr of stateObj.linkRecords) {
          if (lr.source === selectedId) connectedIds.add(lr.target);
          if (lr.target === selectedId) connectedIds.add(lr.source);
        }
      }

      // Animate node orbs
      stateObj.nodeRecords.forEach((rec) => {
        const isMatchFilter = filter === "all" || rec.node.type === filter;
        const isSelected = selectedId === rec.node.id;
        const isHighlighted = !selectedId || connectedIds.has(rec.node.id);
        const dimFactor = !isMatchFilter ? 0.14 : isHighlighted ? 1.0 : 0.28;

        rec.group.position.set(
          rec.basePos.x * spread,
          rec.basePos.y * spread + Math.sin(elapsed * 1.15 + rec.phase) * 0.16,
          rec.basePos.z * spread
        );
        const targetScale = isSelected ? 1.32 : isMatchFilter ? 1.0 : 0.72;
        const nextScale = THREE.MathUtils.damp(rec.group.scale.x, targetScale, 6, dt);
        rec.group.scale.setScalar(nextScale);

        rec.coreMat.emissiveIntensity = isSelected
          ? 0.95
          : isMatchFilter && isHighlighted
            ? 0.42
            : 0.08;
        rec.coreMat.opacity = dimFactor;
        rec.collarMat.opacity = dimFactor;
        rec.spriteMat.opacity = isMatchFilter ? (isHighlighted ? 0.96 : 0.34) : 0.12;
        if (rec.haloMesh) {
          rec.haloMesh.rotation.z = elapsed * 0.9 + rec.phase;
        }
      });

      // Animate link energy pulses
      for (const lr of stateObj.linkRecords) {
        const touchesSelection =
          !selectedId || lr.source === selectedId || lr.target === selectedId;
        const sNode = stateObj.nodeRecords.get(lr.source)?.node;
        const tNode = stateObj.nodeRecords.get(lr.target)?.node;
        const matchesFilter =
          filter === "all" || sNode?.type === filter || tNode?.type === filter;

        const targetOp = !matchesFilter
          ? 0.05
          : selectedId
            ? touchesSelection
              ? 0.78
              : 0.08
            : 0.34;
        lr.tubeMat.opacity = THREE.MathUtils.damp(lr.tubeMat.opacity, targetOp, 6, dt);

        const t = (elapsed * lr.speed + lr.offset) % 1;
        lr.curve.getPointAt(t, scratchCurvePt);
        lr.pulseMesh.position.copy(scratchCurvePt).multiplyScalar(spread);
        lr.pulseMesh.visible = matchesFilter && (!selectedId || touchesSelection);
        lr.pulseMat.opacity = targetOp > 0.2 ? 0.95 : 0.18;
      }

      // Orbit instanced ambient motes
      for (let i = 0; i < moteCount; i++) {
        const m = moteMeta[i];
        const a = m.angle + elapsed * m.speed;
        scratchObj.position.set(
          Math.cos(a) * m.radius * (0.85 + 0.15 * spread),
          m.height + Math.sin(elapsed * 0.6 + i) * 0.2,
          Math.sin(a) * m.radius * (0.85 + 0.15 * spread)
        );
        scratchObj.rotation.set(elapsed * 0.4 + i, elapsed * 0.5, 0);
        scratchObj.scale.setScalar(m.scale);
        scratchObj.updateMatrix();
        motes.setMatrixAt(i, scratchObj.matrix);
      }
      motes.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);
      afterDraw(tick);
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      resizeObserver.disconnect();
      controls.removeEventListener("start", onControlStart);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);

      stateObj.disposeConstellation();

      coreGeo.dispose();
      coreAccentMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      ringGeo1.dispose();
      ringGeo2.dispose();
      capGeo.dispose();
      finGeo.dispose();
      coreRingMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      envTarget.dispose();
      pmrem.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mount) {
        mount.removeChild(renderer.domElement);
      }
      sceneStateRef.current = null;
      void fins;
    };
  }, []);

  // Rebuild constellation group whenever graph data changes
  useEffect(() => {
    const st = sceneStateRef.current;
    if (!st) return;

    st.disposeConstellation();

    const coreHex = getCoreAccentColor(graph.alignmentScore);
    st.coreAccentMat.color.setHex(coreHex);
    st.coreAccentMat.emissive.setHex(coreHex);

    const disposables: Array<{ dispose: () => void }> = [];
    const nodeRecords = new Map<string, NodeVisualRecord>();
    const linkRecords: LinkVisualRecord[] = [];
    const hitTargets: THREE.Object3D[] = [];

    // Group indices per type for balanced 3D orbital constellation layout
    const byTypeCount: Record<DecisionNodeType, number> = {
      topic: 0,
      decision: 0,
      action: 0,
      risk: 0,
      speaker: 0,
    };
    for (const n of graph.nodes) byTypeCount[n.type] += 1;

    const byTypeCursor: Record<DecisionNodeType, number> = {
      topic: 0,
      decision: 0,
      action: 0,
      risk: 0,
      speaker: 0,
    };

    const sharedCollarGeo = new THREE.TorusGeometry(0.68, 0.045, 12, 32);
    const sharedHaloGeo = new THREE.TorusGeometry(0.92, 0.025, 10, 40);
    const sharedPulseGeo = new THREE.SphereGeometry(0.11, 10, 10);
    const sharedBeaconGeo = new THREE.ConeGeometry(0.12, 0.24, 6);
    disposables.push(sharedCollarGeo, sharedHaloGeo, sharedPulseGeo, sharedBeaconGeo);

    graph.nodes.forEach((node, idx) => {
      const style = NODE_STYLE[node.type] ?? NODE_STYLE.topic;
      const typeIdx = byTypeCursor[node.type]++;
      const basePos = computeNodeBasePosition(node, typeIdx, byTypeCount[node.type]);

      const group = new THREE.Group();
      group.position.copy(basePos);

      // Inner semantic core sphere
      const sphereGeo = new THREE.SphereGeometry(style.radius, 24, 24);
      const coreMat = new THREE.MeshPhysicalMaterial({
        color: style.color,
        emissive: style.color,
        emissiveIntensity: 0.42,
        roughness: 0.22,
        metalness: 0.18,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
        transparent: true,
        opacity: 1,
      });
      const sphereMesh = new THREE.Mesh(sphereGeo, coreMat);
      sphereMesh.castShadow = !st.isSoftwareGl;
      group.add(sphereMesh);
      disposables.push(sphereGeo, coreMat);

      // Metallic equatorial collar
      const collarMat = new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        metalness: 0.88,
        roughness: 0.24,
        transparent: true,
        opacity: 1,
      });
      const collarMesh = new THREE.Mesh(sharedCollarGeo, collarMat);
      collarMesh.scale.setScalar(style.radius / 0.54);
      collarMesh.rotation.x = Math.PI * 0.46;
      collarMesh.rotation.y = idx * 0.4;
      group.add(collarMesh);
      disposables.push(collarMat);

      // Polar beacon cap
      const beaconMesh = new THREE.Mesh(sharedBeaconGeo, collarMat);
      beaconMesh.position.y = style.radius + 0.16;
      group.add(beaconMesh);

      // High-priority tilted satellite halo
      let haloMesh: THREE.Mesh | undefined;
      if (node.priority === "Tinggi") {
        const haloMat = new THREE.MeshStandardMaterial({
          color: style.color,
          emissive: style.color,
          emissiveIntensity: 0.65,
          roughness: 0.2,
          metalness: 0.4,
        });
        haloMesh = new THREE.Mesh(sharedHaloGeo, haloMat);
        haloMesh.scale.setScalar(style.radius / 0.56);
        haloMesh.rotation.x = Math.PI * 0.25;
        group.add(haloMesh);
        disposables.push(haloMat);
      }

      // Crisp floating label sprite
      const { texture, aspect } = createLabelSpriteTexture(
        node.label,
        style.hex,
        st.maxAnisotropy
      );
      const spriteMat = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(1.95 * (aspect / 4.5), 0.45, 1);
      sprite.position.y = style.radius + 0.72;
      sprite.renderOrder = 10;
      group.add(sprite);
      disposables.push(texture, spriteMat);

      // Invisible enlarged raycast proxy mesh on layer 1
      const hitGeo = new THREE.SphereGeometry(style.radius * 1.6, 12, 12);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.layers.set(1);
      hitMesh.userData.node = node;
      group.add(hitMesh);
      hitTargets.push(hitMesh);
      disposables.push(hitGeo, hitMat);

      st.constellationGroup.add(group);
      nodeRecords.set(node.id, {
        node,
        group,
        hitMesh,
        coreMat,
        collarMat,
        haloMesh,
        spriteMat,
        basePos,
        phase: idx * 0.85,
      });
    });

    // Build curved energy link tubes + animated energy beads
    graph.links.forEach((link, idx) => {
      const sRec = nodeRecords.get(link.source);
      const tRec = nodeRecords.get(link.target);
      if (!sRec || !tRec) return;

      const p0 = sRec.basePos.clone();
      const p2 = tRec.basePos.clone();
      const mid = p0.clone().add(p2).multiplyScalar(0.5);
      // Bow gently outward/upward away from central core
      if (mid.lengthSq() < 0.5) {
        mid.set(0, 1.4, 0);
      } else {
        mid.multiplyScalar(1.22);
        mid.y += 0.55;
      }

      const curve = new THREE.CatmullRomCurve3([p0, mid, p2]);
      const tubeGeo = new THREE.TubeGeometry(curve, 22, 0.028, 6, false);
      const accentColor = NODE_STYLE[sRec.node.type]?.color ?? 0x38bdf8;
      const tubeMat = new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 0.45,
        transparent: true,
        opacity: 0.34,
        roughness: 0.28,
        metalness: 0.4,
      });
      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      st.linksGroup.add(tubeMesh);
      disposables.push(tubeGeo, tubeMat);

      const pulseMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: accentColor,
        emissiveIntensity: 1.2,
        transparent: true,
        opacity: 0.9,
      });
      const pulseMesh = new THREE.Mesh(sharedPulseGeo, pulseMat);
      st.constellationGroup.add(pulseMesh);
      disposables.push(pulseMat);

      linkRecords.push({
        source: link.source,
        target: link.target,
        curve,
        tubeMat,
        pulseMesh,
        pulseMat,
        speed: 0.14 + (idx % 5) * 0.032,
        offset: (idx * 0.27) % 1,
      });
    });

    // Subtle anchor tethers from central core to topic nodes
    graph.nodes
      .filter((n) => n.type === "topic")
      .forEach((n) => {
        const rec = nodeRecords.get(n.id);
        if (!rec) return;
        const tetherCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0.2, 0),
          rec.basePos.clone().multiplyScalar(0.5).add(new THREE.Vector3(0, 0.25, 0)),
          rec.basePos.clone(),
        ]);
        const tGeo = new THREE.TubeGeometry(tetherCurve, 14, 0.018, 5, false);
        const tMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0ea5e9,
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.22,
        });
        st.linksGroup.add(new THREE.Mesh(tGeo, tMat));
        disposables.push(tGeo, tMat);
      });

    st.nodeRecords = nodeRecords;
    st.linkRecords = linkRecords;
    st.hitTargets = hitTargets;

    st.disposeConstellation = () => {
      while (st.constellationGroup.children.length > 0) {
        st.constellationGroup.remove(st.constellationGroup.children[0]);
      }
      while (st.linksGroup.children.length > 0) {
        st.linksGroup.remove(st.linksGroup.children[0]);
      }
      for (const d of disposables) {
        d.dispose();
      }
      st.nodeRecords.clear();
      st.linkRecords = [];
      st.hitTargets = [];
    };
  }, [graph]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[460px] sm:h-[540px] rounded-2xl overflow-hidden bg-[#070b16] border border-slate-800/90 select-none"
    >
      {/* Dedicated empty mount point for Three.js WebGL canvas */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Minimal top-left title overlay (solid translucent, zero backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-3.5 left-4 flex flex-col gap-0.5">
        <span className="text-[11px] font-semibold tracking-wider uppercase text-sky-400">
          {isPreviewMode ? "Pratinjau Konstelasi 3D" : "Peta Keputusan 3D AI"}
        </span>
        <span className="text-xs text-slate-300">
          Seret untuk memutar · Gulir untuk zoom · Klik simpul untuk inspeksi
        </span>
      </div>

      {/* Collapsible bottom control dock (zero backdrop-blur over WebGL) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[96%] flex flex-col items-center gap-1.5">
        {!isDockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-700/80 text-slate-200">
            <div className="flex flex-wrap items-center gap-1">
              {FILTER_OPTIONS.map((opt) => {
                const isActive = activeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveFilter(opt.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-sky-500/25 text-sky-200 border border-sky-400/50"
                        : "text-slate-300 hover:bg-slate-800/90 border border-transparent"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: opt.dotHex }}
                    />
                    {opt.label}
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {nodeTypeCounts[opt.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="hidden sm:inline-block h-4 w-px bg-slate-700/80" />

            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 whitespace-nowrap">
              <span>Sebaran 3D</span>
              <input
                type="range"
                min={0.75}
                max={1.75}
                step={0.05}
                value={spreadFactor}
                onChange={(e) => setSpreadFactor(Number(e.target.value))}
                className="w-20 accent-sky-400 cursor-pointer"
              />
            </label>

            <span className="hidden sm:inline-block h-4 w-px bg-slate-700/80" />

            <button
              type="button"
              onClick={() => setIsAutoRotate((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isAutoRotate ? (
                <>
                  <Pause className="w-3 h-3" />
                  Jeda
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  Putar
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleResetView}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setIsDockCollapsed((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-slate-950/90 border border-slate-700/80 text-[10px] font-medium text-slate-300 hover:text-white cursor-pointer"
        >
          {isDockCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" />
              Tampilkan Kontrol (H)
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" />
              Sembunyikan (H)
            </>
          )}
        </button>
      </div>
    </div>
  );
}
