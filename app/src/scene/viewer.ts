import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { MeshData, Structure } from "../pkg/types";
import type { Plane } from "../resection/resection";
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
  private planeObj = new THREE.Object3D();
  private planeVisual: THREE.Group;
  private gizmo: TransformControls;
  private ghost?: THREE.Mesh;
  private fpsFrames = 0;
  private fpsT0 = performance.now();
  fps = 0;

  onHover: (s: Structure | null) => void = () => {};
  onSelect: (s: Structure | null) => void = () => {};
  onPlaneChange: (p: Plane) => void = () => {};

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

    // resection plane: visual + transform gizmo
    this.planeVisual = new THREE.Group();
    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(220, 220),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }),
    );
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(220, 220)),
      new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.6 }),
    );
    const grid = new THREE.GridHelper(220, 11, 0x22d3ee, 0x22d3ee);
    grid.rotation.x = Math.PI / 2;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.12;
    this.planeVisual.add(quad, edge, grid);
    this.planeVisual.renderOrder = 5;
    this.planeObj.add(this.planeVisual);
    this.planeObj.visible = false;
    this.scene.add(this.planeObj);
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(1.2);
    this.gizmo.addEventListener("dragging-changed", (e) => (this.controls.enabled = !e.value));
    this.gizmo.addEventListener("objectChange", () => this.emitPlane());
    const helper = this.gizmo.getHelper();
    helper.visible = false;
    this.scene.add(helper);

    for (const l of LAYERS) this.layerState.set(l.id, { opacity: l.defaultOpacity, visible: true });

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", (e) => this.setPointer(e));
    let down = { x: 0, y: 0 };
    el.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    el.addEventListener("pointerup", (e) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || this.gizmo.dragging) return;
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
  }

  build(structures: Structure[], meshes: Map<string, MeshData>, terr?: TerritoryTextures) {
    this.clear();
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

  // ---- resection plane ----------------------------------------------------
  setPlane(p: Plane) {
    // move the plane origin next to the liver so the gizmo stays on the organ
    const c = this.boxOf(["liver"]).getCenter(new THREE.Vector3());
    const offset = c.clone().sub(p.normal.clone().multiplyScalar(p.normal.dot(c) - p.d));
    this.planeObj.position.copy(offset);
    this.planeObj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), p.normal.clone().normalize());
    this.emitPlane();
  }

  getPlane(): Plane {
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeObj.quaternion).normalize();
    return { normal: n, d: n.dot(this.planeObj.position) };
  }

  private emitPlane() {
    const p = this.getPlane();
    shared.uPlane.value.set(p.normal.x, p.normal.y, p.normal.z, p.d);
    this.onPlaneChange(p);
  }

  enablePlane(on: boolean) {
    this.planeObj.visible = on;
    this.gizmo.getHelper().visible = on;
    if (on) this.gizmo.attach(this.planeObj);
    else this.gizmo.detach();
    shared.uResectOn.value = on ? 1 : 0;
  }

  setGizmoMode(mode: "translate" | "rotate") {
    this.gizmo.setMode(mode);
    // translate along the normal only; rotate freely
    if (mode === "translate") {
      this.gizmo.showX = false;
      this.gizmo.showY = false;
      this.gizmo.showZ = true;
      this.gizmo.setSpace("local");
    } else {
      this.gizmo.showX = this.gizmo.showY = this.gizmo.showZ = true;
      this.gizmo.setSpace("local");
    }
  }

  nudgePlane(mm: number) {
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.planeObj.quaternion);
    this.planeObj.position.addScaledVector(n, mm);
    this.emitPlane();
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
    this.controls.update();
    if (this.pointerDirty && now - this.lastPick > 90 && !this.gizmo.dragging) {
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
