import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { heightAt } from "../resection/cutmath";
import { flatHeights, type CutSurface } from "../resection/surface";
import { shared } from "./materials";

const SIZE = 220; // visual extent of the surface (mm)
const SEG = 44;
const CYAN = 0x22d3ee;

/**
 * Resection surface widget (F3): a cyan sheet that follows the cut surface,
 * a TransformControls gizmo for the whole frame, and in curved mode a 3x3
 * grid of handles that are dragged along the surface normal.
 */
export class CutWidget {
  readonly frame = new THREE.Object3D();
  private sheet: THREE.Mesh;
  private wire: THREE.LineSegments;
  private handles: THREE.Mesh[] = [];
  private gizmo: TransformControls;
  private S = 60;
  private h = flatHeights();
  private curved = false;
  private enabled = false;
  private locked = false;
  private drag: { k: number; startH: number; startT: number } | null = null;
  private raycaster = new THREE.Raycaster();
  onChange: (c: CutSurface) => void = () => {};

  constructor(
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private dom: HTMLElement,
    private controls: OrbitControls,
  ) {
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    this.sheet = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: CYAN, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false,
    }));
    this.wire = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.PlaneGeometry(SIZE, SIZE, 11, 11)),
      new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.18, depthWrite: false }));
    this.sheet.renderOrder = this.wire.renderOrder = 5;
    this.frame.add(this.sheet, this.wire);
    const hg = new THREE.SphereGeometry(3.2, 16, 12);
    for (let k = 0; k < 9; k++) {
      const m = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: CYAN, depthTest: false, transparent: true }));
      m.renderOrder = 10;
      m.userData.k = k;
      m.visible = false;
      this.handles.push(m);
      this.frame.add(m);
    }
    this.frame.visible = false;
    scene.add(this.frame);

    this.gizmo = new TransformControls(camera, dom);
    this.gizmo.setSize(1.2);
    this.gizmo.addEventListener("dragging-changed", (e) => (this.controls.enabled = !e.value));
    this.gizmo.addEventListener("objectChange", () => this.emit());
    const helper = this.gizmo.getHelper();
    helper.visible = false;
    scene.add(helper);

    // capture phase runs before OrbitControls' own pointerdown on the same element
    dom.addEventListener("pointerdown", (e) => this.onDown(e), { capture: true });
    dom.addEventListener("pointermove", (e) => this.onMove(e));
    window.addEventListener("pointerup", () => this.onUp());
  }

  get dragging() {
    return this.gizmo.dragging || !!this.drag;
  }

  get isCurved() {
    return this.curved;
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    this.frame.visible = on && !this.locked;
    this.gizmo.getHelper().visible = on && !this.locked;
    if (on && !this.locked) this.gizmo.attach(this.frame);
    else this.gizmo.detach();
    shared.uResectOn.value = on ? 1 : 0;
    this.updateHandles();
  }

  /** Locked after a committed cut: the surface stays but cannot be edited. */
  setLocked(on: boolean) {
    this.locked = on;
    this.setEnabled(this.enabled);
  }

  setCurved(on: boolean) {
    this.curved = on;
    if (!on) this.h = flatHeights();
    this.updateHandles();
    this.emit();
  }

  setMode(mode: "translate" | "rotate") {
    this.gizmo.setMode(mode);
    this.gizmo.setSpace("local");
    // translate along the normal only; rotate freely
    this.gizmo.showX = this.gizmo.showY = mode === "rotate";
    this.gizmo.showZ = true;
  }

  nudge(mm: number) {
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.frame.quaternion);
    this.frame.position.addScaledVector(n, mm);
    this.emit();
  }

  set(c: CutSurface) {
    this.frame.position.copy(c.origin);
    this.frame.quaternion.copy(c.quat);
    this.S = c.S;
    this.h = [...c.h];
    if (this.h.some((x) => x !== 0)) this.curved = true;
    this.updateHandles();
    this.emit();
  }

  get(): CutSurface {
    return { origin: this.frame.position.clone(), quat: this.frame.quaternion.clone(), S: this.S, h: [...this.h] };
  }

  /** The visible cut sheet as a world-space triangle mesh (for the 2D slices). */
  sheetWorld(): { positions: Float32Array; indices: Uint32Array } {
    this.frame.updateMatrixWorld();
    const geo = this.sheet.geometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const out = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(this.frame.matrixWorld);
      out.set([v.x, v.y, v.z], 3 * i);
    }
    return { positions: out, indices: new Uint32Array(geo.index!.array) };
  }

  get visible() {
    return this.frame.visible;
  }

  private emit() {
    this.frame.updateMatrixWorld();
    this.deformSheet();
    shared.uCutW2L.value.copy(this.frame.matrixWorld).invert();
    shared.uCutS.value = this.S;
    shared.uCutH.value = [...this.h];
    this.onChange(this.get());
  }

  private deformSheet() {
    for (const obj of [this.sheet, this.wire]) {
      const pos = obj.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, heightAt(this.S, this.h, pos.getX(i), pos.getY(i)).z);
      pos.needsUpdate = true;
      obj.geometry.computeBoundingSphere();
    }
  }

  private updateHandles() {
    for (const m of this.handles) {
      const k = m.userData.k as number;
      m.position.set((k % 3 - 1) * this.S, (Math.floor(k / 3) - 1) * this.S, this.h[k]);
      m.visible = this.enabled && this.curved && !this.locked;
    }
  }

  // ---- handle dragging along the local Z axis ---------------------------------
  private ray(e: PointerEvent) {
    const r = this.dom.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    return this.raycaster.ray;
  }

  /** Local Z of the point on the handle's vertical line closest to the mouse ray. */
  private lineParam(ray: THREE.Ray, k: number): number {
    const inv = this.frame.matrixWorld.clone().invert();
    const o = ray.origin.clone().applyMatrix4(inv);
    const d = ray.direction.clone().transformDirection(inv);
    const p = new THREE.Vector3((k % 3 - 1) * this.S, (Math.floor(k / 3) - 1) * this.S, 0);
    const w = o.clone().sub(p);
    const ez = new THREE.Vector3(0, 0, 1);
    const b = d.dot(ez), dd = d.dot(w), e2 = ez.dot(w);
    const denom = 1 - b * b;
    if (denom < 1e-4) return this.h[k];
    return (e2 - b * dd) / denom;
  }

  private onDown(e: PointerEvent) {
    if (!this.enabled || !this.curved || this.locked || e.button !== 0) return;
    const ray = this.ray(e);
    const hit = this.raycaster.intersectObjects(this.handles.filter((h) => h.visible), false)[0];
    if (!hit) return;
    const k = hit.object.userData.k as number;
    this.drag = { k, startH: this.h[k], startT: this.lineParam(ray, k) };
    this.controls.enabled = false;
    this.gizmo.enabled = false;
    (this.handles[k].material as THREE.MeshBasicMaterial).color.set(0xffffff);
    e.stopImmediatePropagation();
  }

  private onMove(e: PointerEvent) {
    if (!this.drag) return;
    const { k, startH, startT } = this.drag;
    const t = this.lineParam(this.ray(e), k);
    this.h[k] = Math.max(-120, Math.min(120, startH + (t - startT)));
    this.updateHandles();
    this.emit();
  }

  private onUp() {
    if (!this.drag) return;
    (this.handles[this.drag.k].material as THREE.MeshBasicMaterial).color.set(CYAN);
    this.drag = null;
    this.controls.enabled = true;
    this.gizmo.enabled = true;
  }
}
