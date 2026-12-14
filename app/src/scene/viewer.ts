import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MeshData, Structure } from "../pkg/types";
import { CutWidget } from "./cutWidget";
import { glassMaterial, liverMaterial, shared, solidMaterial, type TerritoryTextures } from "./materials";

export type LayerId =
  | "skin" | "bone" | "liver" | "segments" | "tumor" | "portal" | "hepatic" | "artery" | "organs";

export const LAYERS: { id: LayerId; label: string; defaultOpacity: number }[] = [
  { id: "skin", label: "Skin", defaultOpacity: 0.5 },
  { id: "bone", label: "Bones", defaultOpacity: 0.8 },
  { id: "organs", label: "Nearby organs", defaultOpacity: 0.25 },
  { id: "liver", label: "Liver", defaultOpacity: 1 },
  { id: "segments", label: "Segments", defaultOpacity: 0.6 },
  { id: "tumor", label: "Tumor", defaultOpacity: 1 },
  { id: "portal", label: "Portal vein", defaultOpacity: 1 },
  { id: "hepatic", label: "Hepatic veins + IVC", defaultOpacity: 1 },
  { id: "artery", label: "Arteries", defaultOpacity: 1 },
];

export function layerOf(s: Structure): LayerId {
  switch (s.group) {
    case "skin": return "skin";
    case "bone": return "bone";
    case "organ": return "liver";
    case "liver_segment": return "segments";
    case "tumor": return "tumor";
    case "artery": return "artery";
    case "context_organ": return "organs";
    case "vein": return s.id.includes("portal") ? "portal" : "hepatic";
  }
}

interface Item {
  s: Structure;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  layer: LayerId;
  glass: boolean;
  baseOpaque: boolean;
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private items: Item[] = [];
  private layerState = new Map<LayerId, { opacity: number; visible: boolean }>();
  private root = new THREE.Group();
  private t0 = performance.now();
  private anims: ((now: number) => boolean)[] = [];
  private raycaster = new THREE.Raycaster();
  private hovered: Item | null = null;
  private lastPick = 0;
  private pointer = new THREE.Vector2();
  private pointerDirty = false;
  private bounds = new THREE.Box3();
  readonly cut: CutWidget;
  private ghost?: THREE.Mesh;
  private terr?: TerritoryTextures;
  private committed: THREE.Object3D[] = [];
  private spin = { az: 0, el: 0 }; // rad/s inertia from hand rotation
  private lastFrame = performance.now();
  private fpsFrames = 0;
  private fpsT0 = performance.now();
  fps = 0;

  onHover: (s: Structure | null) => void = () => {};
  onSelect: (s: Structure | null) => void = () => {};

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x05070a, 1);
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    this.camera.up.set(0, 0, 1); // RAS: superior is up
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.scene.add(this.root);

    this.cut = new CutWidget(this.scene, this.camera, this.renderer.domElement, this.controls);

    for (const l of LAYERS) this.layerState.set(l.id, { opacity: l.defaultOpacity, visible: true });

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", (e) => this.setPointer(e));
    let down = { x: 0, y: 0 };
    el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener("pointerup", (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || this.cut.dragging) return;
      this.setPointer(e);
      const hit = this.pick();
      this.onSelect(hit?.s ?? null);
    });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  private setPointer(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.pointerDirty = true;
  }

  private resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  clear() {
    for (const it of this.items) {
      it.mesh.geometry.dispose();
      it.mat.dispose();
    }
    this.items = [];
    this.root.clear();
    this.ghost = undefined;
    this.committed = [];
  }

  build(structures: Structure[], meshes: Map<string, MeshData>, terr?: TerritoryTextures) {
    this.clear();
    this.terr = terr;
    this.bounds.makeEmpty();
    for (const s of structures) {
      const md = meshes.get(s.id);
      if (!md) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(md.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(md.indices, 1));
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const layer = layerOf(s);
      const color = s.color ?? "#9CA3AF";
      let mat: THREE.ShaderMaterial;
      let glass = false;
      if (s.group === "skin") {
        mat = glassMaterial({ color: "#64748B", intensity: 0.45, power: 2.5, scan: true });
        glass = true;
      } else if (s.group === "bone") {
        mat = glassMaterial({ color: "#22D3EE", intensity: 0.7, power: 1.8, scan: true });
        glass = true;
      } else if (s.role === "target") {
        mat = liverMaterial(color, terr);
        glass = true;
      } else if (s.group === "context_organ") {
        mat = solidMaterial({ color, opacity: 0.25 });
      } else {
        mat = solidMaterial({
          color,
          pulse: s.group === "tumor",
          clipByPlane: s.group === "tumor" || s.id === "portal_vein" || s.id === "hepatic_veins",
        });
      }
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = glass ? 3 : s.group === "context_organ" ? 1 : 0;
      mesh.userData.structure = s.id;
      this.root.add(mesh);
      this.items.push({ s, mesh, mat, layer, glass, baseOpaque: !mat.transparent });
      if (s.group !== "skin") this.bounds.union(geo.boundingBox!);
    }
    for (const l of LAYERS) this.applyLayer(l.id);
  }

  setGhost(md: MeshData | undefined) {
    if (!md) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(md.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(md.indices, 1));
    geo.computeVertexNormals();
    this.ghost = new THREE.Mesh(geo, glassMaterial({ color: "#5EEAD4", intensity: 1.0, power: 1.6 }));
    this.ghost.renderOrder = 4;
    this.ghost.visible = false;
    this.root.add(this.ghost);
  }

  showGhost(on: boolean) {
    if (this.ghost) this.ghost.visible = on;
  }

  get hasGhost() {
    return !!this.ghost;
  }

  layer(id: LayerId) {
    return this.layerState.get(id)!;
  }

  hasLayer(id: LayerId) {
    return this.items.some((i) => i.layer === id);
  }

  setLayerOpacity(id: LayerId, v: number) {
    this.layerState.get(id)!.opacity = v;
    this.applyLayer(id);
  }

  setLayerVisible(id: LayerId, on: boolean) {
    this.layerState.get(id)!.visible = on;
    this.applyLayer(id);
  }

  private applyLayer(id: LayerId) {
    const st = this.layerState.get(id)!;
    for (const it of this.items) {
      if (it.layer !== id) continue;
      it.mesh.visible = st.visible && st.opacity > 0.01;
      it.mat.uniforms.uOpacity.value = st.opacity;
      if (!it.glass && it.baseOpaque) {
        const transparent = st.opacity < 0.999;
        if (it.mat.transparent !== transparent) {
          it.mat.transparent = transparent;
          it.mat.depthWrite = !transparent;
          it.mat.needsUpdate = true;
        }
      }
    }
  }

  /** Box of the given structures (or everything but the skin). */
  boxOf(ids?: string[]): THREE.Box3 {
    if (!ids) return this.bounds.clone();
    const b = new THREE.Box3();
    for (const it of this.items) if (ids.includes(it.s.id)) b.union(it.mesh.geometry.boundingBox!);
    return b.isEmpty() ? this.bounds.clone() : b;
  }

  /** Fly the camera to frame a box. dir = view direction from target to camera. */
  flyTo(box: THREE.Box3, dir = new THREE.Vector3(0, 1, 0.15), ms = 550) {
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 0.85;
    const toPos = center.clone().add(dir.clone().normalize().multiplyScalar(dist));
    const fromPos = this.camera.position.clone();
    const fromTgt = this.controls.target.clone();
    const t0 = performance.now();
    this.anims.push((now) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = ease(t);
      this.camera.position.lerpVectors(fromPos, toPos, e);
      this.controls.target.lerpVectors(fromTgt, center, e);
      return t < 1;
    });
  }

  focus(ids: string[]) {
    const view = this.camera.position.clone().sub(this.controls.target);
    this.flyTo(this.boxOf(ids), view);
  }

  resetCamera(ms = 550) {
    this.flyTo(this.bounds, new THREE.Vector3(0, 1, 0.15), ms);
  }

  /** Scene 1: sweep the model into view from feet to head. */
  reveal(ms = 4000) {
    const box = this.boxOf();
    const z0 = box.min.z - 10, z1 = box.max.z + 40;
    const t0 = performance.now();
    shared.uRevealZ.value = z0;
    this.anims.push((now) => {
      const t = Math.min(1, (now - t0) / ms);
      shared.uRevealZ.value = THREE.MathUtils.lerp(z0, z1, ease(t));
      if (t >= 1) shared.uRevealZ.value = 1e6;
      return t < 1;
    });
  }

  // ---- committed cut (F3 "Hoạt cảnh chốt") ------------------------------------
  private geometry(md: MeshData) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(md.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(md.indices, 1));
    const nv = md.positions.length / 3;
    geo.setAttribute("aCutFace", new THREE.BufferAttribute(md.cutFace ?? new Float32Array(nv), 1));
    geo.setAttribute("aRim", new THREE.BufferAttribute(md.rim ?? new Float32Array(nv), 1));
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    return geo;
  }

  /**
   * Replace the liver by the boolean result: the remnant stays, the removed
   * piece (with the tumors inside it) lifts out along `lift` and turns slowly.
   */
  showCommitted(remnant: MeshData, resected: MeshData, lift: THREE.Vector3, carry: string[]) {
    this.clearCommitted();
    const liver = this.items.find((i) => i.s.role === "target");
    if (!liver) return;
    liver.mesh.visible = false;
    const color = liver.s.color ?? "#B45309";
    const remMat = liverMaterial(color, this.terr, true);
    remMat.uniforms.uClipByPlane.value = 0;
    remMat.uniforms.uForceSide.value = -1;
    const remMesh = new THREE.Mesh(this.geometry(remnant), remMat);
    remMesh.renderOrder = 3;

    const piece = new THREE.Group();
    const pieceGeo = this.geometry(resected);
    const pivot = pieceGeo.boundingBox!.getCenter(new THREE.Vector3());
    const pieceMat = liverMaterial(color, undefined, true);
    pieceMat.uniforms.uClipByPlane.value = 0;
    pieceMat.uniforms.uForceSide.value = 1;
    const pieceMesh = new THREE.Mesh(pieceGeo, pieceMat);
    pieceMesh.renderOrder = 3;
    pieceMesh.position.copy(pivot).negate();
    piece.add(pieceMesh);
    for (const id of carry) {
      const it = this.items.find((i) => i.s.id === id);
      if (!it) continue;
      const m = new THREE.Mesh(it.mesh.geometry, solidMaterial({ color: it.s.color ?? "#FACC15", pulse: true }));
      m.position.copy(pivot).negate();
      piece.add(m);
    }
    piece.position.copy(pivot);
    this.root.add(remMesh, piece);
    this.committed = [remMesh, piece];
    // removed structures on the cut side disappear from the remnant scene
    shared.uHideResected.value = 1;

    const t0 = performance.now();
    const dir = lift.clone().normalize();
    const axis = new THREE.Vector3(0, 0, 1);
    this.anims.push((now) => {
      if (!piece.parent) return false;
      const t = (now - t0) / 1000;
      const k = ease(Math.min(1, t / 1.0));
      piece.position.copy(pivot).addScaledVector(dir, 70 * k);
      piece.setRotationFromAxisAngle(axis, Math.max(0, t - 0.6) * 0.25);
      return true;
    });
  }

  clearCommitted() {
    for (const o of this.committed) {
      o.removeFromParent();
      o.traverse((x) => {
        if (x instanceof THREE.Mesh) (x.material as THREE.Material).dispose();
      });
    }
    this.committed = [];
    const liver = this.items.find((i) => i.s.role === "target");
    if (liver) this.applyLayer(liver.layer);
  }

  // ---- programmatic camera control (hand gestures) ------------------------------
  /** Orbit the camera around the target: azimuth about world Z, elevation about the view's right axis. */
  orbitBy(dAz: number, dEl: number) {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    off.applyAxisAngle(new THREE.Vector3(0, 0, 1), dAz);
    const right = new THREE.Vector3().crossVectors(off, this.camera.up).normalize();
    const el = Math.asin(THREE.MathUtils.clamp(off.z / off.length(), -1, 1));
    const next = THREE.MathUtils.clamp(el + dEl, -1.45, 1.45);
    off.applyAxisAngle(right, next - el);
    this.camera.position.copy(t).add(off);
    this.camera.lookAt(t);
  }

  /** factor > 1 moves closer. */
  zoomBy(factor: number) {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const len = THREE.MathUtils.clamp(off.length() / factor, 80, 3000);
    this.camera.position.copy(t).add(off.setLength(len));
  }

  setSpin(az: number, el: number) {
    this.spin.az = az;
    this.spin.el = el;
  }

  // ---- picking ---------------------------------------------------------------
  private pick(): Item | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const candidates = this.items.filter((i) => i.mesh.visible && i.s.group !== "skin" && i.mat.uniforms.uOpacity.value > 0.05);
    const hits = this.raycaster.intersectObjects(candidates.map((c) => c.mesh), false);
    if (!hits.length) return null;
    const byMesh = (m: THREE.Object3D) => candidates.find((c) => c.mesh === m)!;
    // glass shells are see-through: prefer the first solid structure behind them
    const solid = hits.find((h) => !byMesh(h.object).glass);
    return byMesh((solid ?? hits[0]).object);
  }

  highlight(id: string | null) {
    for (const it of this.items) it.mat.uniforms.uHighlight.value = it.s.id === id ? 1 : 0;
  }

  private frame() {
    const now = performance.now();
    shared.uTime.value = (now - this.t0) / 1000;
    this.anims = this.anims.filter((a) => a(now));
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    if (Math.abs(this.spin.az) + Math.abs(this.spin.el) > 0.01) {
      this.orbitBy(this.spin.az * dt, this.spin.el * dt);
      const k = Math.exp(-dt * 3);
      this.spin.az *= k;
      this.spin.el *= k;
    }
    this.controls.update();
    if (this.pointerDirty && now - this.lastPick > 90 && !this.cut.dragging) {
      this.pointerDirty = false;
      this.lastPick = now;
      const hit = this.pick();
      if (hit !== this.hovered) {
        this.hovered = hit;
        this.highlight(hit?.s.id ?? null);
        this.onHover(hit?.s ?? null);
      }
    }
    this.renderer.render(this.scene, this.camera);
    this.fpsFrames++;
    if (now - this.fpsT0 > 1000) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsT0);
      this.fpsFrames = 0;
      this.fpsT0 = now;
    }
  }
}
