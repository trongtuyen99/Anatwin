import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { zoneMatrix, type Level, type Needle } from "../ablation/ablation";
import type { MeshData } from "../pkg/types";
import { glassMaterial, shared } from "./materials";

const LEVEL_COLOR: Record<Level, number> = { cyan: 0x22d3ee, amber: 0xf59e0b, crimson: 0xf43f5e };
const GROW_MS = 900;

const vert = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec3 vView;
  #ifdef WINDOW
  attribute float aClear;
  varying float vClear;
  #endif
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    vView = normalize(cameraPosition - w.xyz);
    #ifdef WINDOW
    vClear = aClear;
    #endif
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/** Tumor + margin shell: covered parts faint cyan, uncovered parts blink crimson. */
function coverageMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uZoneW2U: { value: new THREE.Matrix4() }, uOpacity: { value: 1 } },
    vertexShader: vert,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform mat4 uZoneW2U;
      uniform float uOpacity;
      varying vec3 vWorld;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), vView)), 1.5);
        float rho = length((uZoneW2U * vec4(vWorld, 1.0)).xyz);
        vec3 c;
        if (rho > 1.0) {
          float blink = 0.5 + 0.5 * sin(uTime * 6.0);
          c = vec3(0.96, 0.25, 0.37) * (0.25 + 1.2 * f) * (0.35 + 0.65 * blink);
        } else {
          c = vec3(0.13, 0.83, 0.93) * (0.04 + 0.5 * f);
        }
        gl_FragColor = vec4(c * uOpacity, 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

/** Skin overlay that glows where a straight path to the target is clear. */
function windowMaterial() {
  return new THREE.ShaderMaterial({
    defines: { WINDOW: 1 },
    uniforms: { uTime: shared.uTime },
    vertexShader: vert,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vView;
      varying float vClear;
      void main() {
        if (vClear < 0.5) discard;
        float f = pow(1.0 - abs(dot(normalize(vN), vView)), 1.2);
        float pulse = 0.75 + 0.25 * sin(uTime * 2.0);
        gl_FragColor = vec4(vec3(0.13, 0.83, 0.93) * (0.14 + 0.5 * f) * pulse, 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}

const springOut = (t: number) => {
  const c1 = 1.4, c3 = c1 + 1;
  return t >= 1 ? 1 : 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/**
 * Ablation needle widget (F4): shaft from the skin entry to the tip, two
 * draggable handles, the ellipsoid zone, the coverage shell, the skin window
 * overlay and heat-sink markers. Entry drags snap to the skin surface; tip
 * drags move in the plane facing the camera.
 */
export class NeedleWidget {
  private group = new THREE.Group();
  private shaft: THREE.Mesh;
  private shaftMat = new THREE.MeshBasicMaterial({ color: LEVEL_COLOR.cyan });
  private entryH: THREE.Mesh;
  private tipH: THREE.Mesh;
  private zone: THREE.Mesh;
  private shellMat = coverageMaterial();
  private shells: THREE.Mesh[] = [];
  private windowMesh: THREE.Mesh | null = null;
  private windowMat = windowMaterial();
  private heat = new THREE.Group();
  private skin: THREE.Mesh | null = null;
  private raycaster = new THREE.Raycaster();
  private drag: { which: "entry" | "tip"; plane: THREE.Plane } | null = null;
  private enabled = false;
  private growStart = -1e9;
  private n: Needle = { entry: new THREE.Vector3(0, 100, 0), tip: new THREE.Vector3(), zone: [40, 30, 30] };
  showWindows = true;
  onChange: (n: Needle) => void = () => {};
  onDragEnd: (n: Needle, which: "entry" | "tip") => void = () => {};

  constructor(
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private dom: HTMLElement,
    private controls: OrbitControls,
  ) {
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1, 12), this.shaftMat);
    const handle = (r: number, color: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
      m.renderOrder = 10;
      return m;
    };
    this.entryH = handle(3.5, 0x22d3ee);
    this.tipH = handle(2.5, 0xffffff);
    this.zone = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), glassMaterial({ color: "#FB923C", intensity: 1.1, power: 1.6 }));
    this.zone.matrixAutoUpdate = false;
    this.zone.renderOrder = 4;
    this.group.add(this.shaft, this.entryH, this.tipH, this.zone, this.heat);
    this.group.visible = false;
    scene.add(this.group);
    // capture phase: runs before OrbitControls and the cut widget
    dom.addEventListener("pointerdown", (e) => this.onDown(e), { capture: true });
    dom.addEventListener("pointermove", (e) => this.onMove(e));
    window.addEventListener("pointerup", () => this.onUp());
  }

  get dragging() {
    return !!this.drag;
  }

  get active() {
    return this.enabled;
  }

  /** Skin mesh: entry drags snap to it, and it carries the window overlay. */
  setSkin(mesh: THREE.Mesh | null) {
    this.windowMesh?.removeFromParent();
    this.windowMesh = null;
    this.skin = mesh;
    if (!mesh) return;
    this.windowMesh = new THREE.Mesh(mesh.geometry, this.windowMat);
    this.windowMesh.renderOrder = 4;
    this.windowMesh.visible = false;
    this.group.add(this.windowMesh);
  }

  get skinGeometry(): THREE.BufferGeometry | null {
    return this.skin?.geometry ?? null;
  }

  /** Shell = tumor surface pushed out by the ablation margin. */
  setTargetShell(tumors: THREE.BufferGeometry[], margin: number) {
    this.shells.forEach((s) => (s.removeFromParent(), s.geometry.dispose()));
    this.shells = tumors.map((src) => {
      const pos = src.getAttribute("position") as THREE.BufferAttribute;
      const nrm = src.getAttribute("normal") as THREE.BufferAttribute;
      const out = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        out[3 * i] = pos.getX(i) + nrm.getX(i) * margin;
        out[3 * i + 1] = pos.getY(i) + nrm.getY(i) * margin;
        out[3 * i + 2] = pos.getZ(i) + nrm.getZ(i) * margin;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(out, 3));
      geo.setIndex(src.getIndex());
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, this.shellMat);
      m.renderOrder = 5;
      this.group.add(m);
      return m;
    });
  }

  setWindows(clear: Uint8Array | null) {
    const g = this.skin?.geometry;
    if (!g) return;
    if (clear) g.setAttribute("aClear", new THREE.BufferAttribute(Float32Array.from(clear), 1));
    else g.deleteAttribute("aClear");
  }

  setHeat(points: THREE.Vector3[]) {
    this.heat.clear();
    for (const p of points) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.5, 8, 24),
        new THREE.MeshBasicMaterial({ color: LEVEL_COLOR.amber, depthTest: false, transparent: true }));
      ring.position.copy(p);
      ring.renderOrder = 11;
      this.heat.add(ring);
    }
  }

  setLevel(l: Level) {
    this.shaftMat.color.setHex(LEVEL_COLOR[l]);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    this.group.visible = on;
    if (on) this.growStart = performance.now();
    if (!on) this.drag = null;
  }

  set(n: Needle, grow = false) {
    this.n = { entry: n.entry.clone(), tip: n.tip.clone(), zone: [...n.zone] };
    if (grow) this.growStart = performance.now();
    this.layout();
    this.onChange(this.get());
  }

  get(): Needle {
    return { entry: this.n.entry.clone(), tip: this.n.tip.clone(), zone: [...this.n.zone] };
  }

  private layout() {
    const { entry, tip } = this.n;
    const dir = tip.clone().sub(entry);
    const len = Math.max(dir.length(), 0.1);
    this.shaft.position.copy(entry).addScaledVector(dir, 0.5);
    this.shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    this.shaft.scale.set(1, len, 1);
    this.entryH.position.copy(entry);
    this.tipH.position.copy(tip);
    this.layoutZone();
  }

  private growFactor(now = performance.now()) {
    return springOut(Math.min(1, Math.max(0, (now - this.growStart) / GROW_MS)));
  }

  private layoutZone(now = performance.now()) {
    const g = Math.max(0.02, this.growFactor(now));
    const m = zoneMatrix(this.n, g);
    this.zone.matrix.copy(m);
    this.zone.matrixWorldNeedsUpdate = true;
    this.shellMat.uniforms.uZoneW2U.value.copy(m).invert();
  }

  /** Per frame: zone grow animation and overlay visibility. */
  update(now: number) {
    if (!this.enabled) return;
    if (now - this.growStart < GROW_MS + 50) this.layoutZone(now);
    if (this.windowMesh) {
      this.windowMesh.visible = this.showWindows && !!this.skin?.geometry.getAttribute("aClear");
    }
  }

  /** World-space meshes for the 2D slices. */
  overlayMeshes(): { shaft: MeshData; zone: MeshData } {
    const world = (mesh: THREE.Mesh, matrix: THREE.Matrix4): MeshData => {
      const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      const out = new Float32Array(pos.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
        out.set([v.x, v.y, v.z], 3 * i);
      }
      return { positions: out, indices: new Uint32Array(mesh.geometry.index!.array) };
    };
    this.shaft.updateMatrixWorld();
    return { shaft: world(this.shaft, this.shaft.matrixWorld), zone: world(this.zone, zoneMatrix(this.n)) };
  }

  // ---- pointer interaction -------------------------------------------------------
  private ray(e: PointerEvent) {
    const r = this.dom.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1),
      this.camera,
    );
  }

  private skinHit(): THREE.Vector3 | null {
    if (!this.skin) return null;
    return this.raycaster.intersectObject(this.skin, false)[0]?.point ?? null;
  }

  private onDown(e: PointerEvent) {
    if (!this.enabled || e.button !== 0) return;
    this.ray(e);
    const hit = this.raycaster.intersectObjects([this.entryH, this.tipH], false)[0];
    let which: "entry" | "tip";
    if (hit) which = hit.object === this.entryH ? "entry" : "tip";
    else if (e.shiftKey) {
      const p = this.skinHit();
      if (!p) return;
      this.n.entry.copy(p);
      this.layout();
      this.onChange(this.get());
      which = "entry";
    } else return;
    const normal = this.camera.getWorldDirection(new THREE.Vector3());
    this.drag = { which, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.n.tip) };
    this.controls.enabled = false;
    e.stopImmediatePropagation();
  }

  private onMove(e: PointerEvent) {
    if (!this.drag) return;
    this.ray(e);
    if (this.drag.which === "entry") {
      const p = this.skinHit();
      if (!p) return;
      this.n.entry.copy(p);
    } else {
      const p = this.raycaster.ray.intersectPlane(this.drag.plane, new THREE.Vector3());
      if (!p) return;
      this.n.tip.copy(p);
    }
    this.layout();
    this.onChange(this.get());
  }

  private onUp() {
    if (!this.drag) return;
    const which = this.drag.which;
    this.drag = null;
    this.controls.enabled = true;
    this.onDragEnd(this.get(), which);
  }
}
