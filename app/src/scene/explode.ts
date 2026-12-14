import * as THREE from "three";
import type { Group, Structure } from "../pkg/types";
import { glassMaterial } from "./materials";

/** What the exploder needs from a viewer item. */
export interface Piece {
  s: Structure;
  mesh: THREE.Mesh;
  /** multiplies the layer opacity (fade out during explode) */
  fade: number;
}

export type ExplodeGroup = "all" | "bone" | "context_organ" | "vessels" | "liver_segment";

interface Plan {
  piece: Piece;
  stage: number; // 1 skin, 2 bones, 3 organs, 4 segments, 5 vessels, 6 tumor
  order: number; // stagger inside the stage
  center: THREE.Vector3;
  offset: THREE.Vector3;
  spin: number; // rad at full explode
  axis: THREE.Vector3;
  fadeTo: number;
  line?: THREE.Line;
}

// default fly-out distance per group (PRD F7)
const DIST: Partial<Record<Group, number>> = { bone: 60, context_organ: 80, liver_segment: 30, vein: 40, artery: 40 };
const STAGE_START = [0, 0, 0.1, 0.22, 0.34, 0.46, 0.58]; // each stage starts while the previous is ~40% done
const STAGE_LEN = 0.42;

/** easeOutBack: a small spring overshoot */
const spring = (t: number) => {
  const c1 = 1.4, c3 = c1 + 1;
  return t <= 0 ? 0 : t >= 1 ? 1 : 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

const inGroup = (s: Structure, g: ExplodeGroup) =>
  g === "all" || (g === "vessels" ? s.group === "vein" || s.group === "artery" : s.group === g);

/**
 * Exploded view (F7): pieces fly out in staged waves like an engine drawing.
 * Positions are applied as a rigid transform about each piece's centre, so
 * shaders that work in object space (cut colouring, territories) still work.
 */
export class Exploder {
  private plans: Plan[] = [];
  private lines = new THREE.Group();
  private shell?: THREE.Mesh;
  level = 0; // shown level 0..1
  private target = 0;
  private group: ExplodeGroup = "all";
  onFadeChange: () => void = () => {};

  constructor(private root: THREE.Object3D) {
    root.add(this.lines);
  }

  build(pieces: Piece[], tumorCenter: THREE.Vector3 | null, liverCenter: THREE.Vector3, margin: number) {
    this.plans = [];
    this.lines.clear();
    this.shell?.removeFromParent();
    this.shell = undefined;
    const box = new THREE.Box3();
    const centerOf = (p: Piece) => {
      p.mesh.geometry.computeBoundingBox();
      return p.mesh.geometry.boundingBox!.getCenter(new THREE.Vector3());
    };
    const vertebrae = pieces.filter((p) => p.s.id.startsWith("vertebrae"));
    const spine = new THREE.Vector3();
    vertebrae.forEach((p) => spine.add(centerOf(p)));
    if (vertebrae.length) spine.divideScalar(vertebrae.length);
    else spine.copy(liverCenter);
    const origin = tumorCenter ?? liverCenter;

    for (const p of pieces) {
      const s = p.s;
      const c = centerOf(p);
      box.expandByPoint(c);
      let stage = 0, dir = new THREE.Vector3(), dist = DIST[s.group] ?? 0, spin = 0, fadeTo = 1;
      const axis = new THREE.Vector3(0, 0, 1);
      if (s.group === "skin") {
        stage = 1;
        fadeTo = 0;
      } else if (s.group === "bone") {
        stage = 2;
        if (s.id.startsWith("vertebrae")) dist = 0; // the spine stays as the axis
        else if (s.id === "sternum" || s.id === "costal_cartilages") dir.set(0, 1, 0.25);
        else {
          // ribs fan out radially from the spine axis, like a fan
          dir.set(c.x - spine.x, c.y - spine.y, 0).normalize().add(new THREE.Vector3(0, 0, 0.15));
          spin = THREE.MathUtils.degToRad(8) * Math.sign(c.x - spine.x);
          axis.set(0, 1, 0);
        }
      } else if (s.group === "context_organ") {
        stage = 3;
        dir.subVectors(c, liverCenter).normalize();
        fadeTo = 0.3;
      } else if (s.group === "liver_segment") {
        stage = 4;
        dir.subVectors(c, liverCenter).normalize();
        // the segment holding the tumor moves least, so the tumor stays centred
        if (tumorCenter && c.distanceTo(tumorCenter) < 30) dist *= 0.3;
      } else if (s.id === "hepatic_veins") {
        stage = 5;
        dir.set(0, 0, 1); // lift toward the IVC / heart
      } else if (s.id === "portal_vein") {
        stage = 5;
        dir.set(0, 0, -1); // lower toward the hilum
      } else {
        continue; // liver, tumor, IVC, aorta stay in place
      }
      if (s.explode?.direction) dir.fromArray(s.explode.direction);
      if (s.explode?.distance_mm != null) dist = s.explode.distance_mm;
      if (s.explode?.spin_deg != null) spin = THREE.MathUtils.degToRad(s.explode.spin_deg);
      if (s.explode?.stage != null) stage = s.explode.stage;
      if (dir.lengthSq() === 0) dir.subVectors(c, origin);
      const offset = dir.lengthSq() ? dir.normalize().multiplyScalar(dist) : new THREE.Vector3();
      const plan: Plan = { piece: p, stage, order: 0, center: c, offset, spin, axis, fadeTo };
      if (offset.lengthSq() > 1) {
        // dotted line from the ghost position to the piece
        const g = new THREE.BufferGeometry().setFromPoints([c, c.clone()]);
        plan.line = new THREE.Line(g, new THREE.LineDashedMaterial({
          color: 0x22d3ee, dashSize: 2, gapSize: 2, transparent: true, opacity: 0.5, depthWrite: false,
        }));
        plan.line.visible = false;
        this.lines.add(plan.line);
      }
      this.plans.push(plan);
    }
    // ribs top to bottom, other pieces in manifest order
    const byStage = new Map<number, Plan[]>();
    for (const pl of this.plans) byStage.set(pl.stage, [...(byStage.get(pl.stage) ?? []), pl]);
    for (const list of byStage.values()) {
      list.sort((a, b) => b.center.z - a.center.z).forEach((pl, i) => (pl.order = i));
    }
    if (tumorCenter) this.tumorShell(pieces, margin);
    this.apply();
  }

  /** Semi-transparent shell around the tumor as thick as the safety margin (stage 6). */
  private tumorShell(pieces: Piece[], margin: number) {
    const t = pieces.find((p) => p.s.group === "tumor");
    if (!t) return;
    const src = t.mesh.geometry;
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
    this.shell = new THREE.Mesh(geo, glassMaterial({ color: "#FACC15", intensity: 0.9, power: 1.5 }));
    this.shell.renderOrder = 4;
    this.shell.visible = false;
    this.root.add(this.shell);
  }

  set(level: number, group: ExplodeGroup = this.group) {
    this.target = THREE.MathUtils.clamp(level, 0, 1);
    this.group = group;
  }

  get exploding() {
    return this.level > 0.001 || this.target > 0;
  }

  get targetLevel() {
    return this.target;
  }

  /** Advance the animation. ~3 s to explode, ~1.5 s to assemble. */
  update(dt: number, time: number): boolean {
    const before = this.level;
    if (this.level !== this.target) {
      const speed = this.target > this.level ? 1 / 3 : 1 / 1.5;
      const step = speed * dt;
      this.level = Math.abs(this.target - this.level) <= step ? this.target : this.level + Math.sign(this.target - this.level) * step;
    }
    const changed = before !== this.level;
    if (changed) this.apply();
    if (this.shell) {
      const k = this.local(6, 0);
      this.shell.visible = k > 0.01;
      const m = this.shell.material as THREE.ShaderMaterial;
      m.uniforms.uOpacity.value = k * (0.55 + 0.45 * Math.sin(time * 2.5));
    }
    return changed;
  }

  /** Progress of one stage, with a 40-80 ms stagger per piece. */
  private local(stage: number, order: number) {
    const start = STAGE_START[stage] + order * 0.012;
    return THREE.MathUtils.clamp((this.level - start) / STAGE_LEN, 0, 1);
  }

  private apply() {
    const m = new THREE.Matrix4(), r = new THREE.Matrix4(), t1 = new THREE.Matrix4(), t2 = new THREE.Matrix4();
    for (const pl of this.plans) {
      const on = inGroup(pl.piece.s, this.group) || pl.stage === 1;
      const k = on ? spring(this.local(pl.stage, pl.order)) : 0;
      const mesh = pl.piece.mesh;
      mesh.matrixAutoUpdate = false;
      // T(center + offset * k) * R(spin * k) * T(-center)
      t1.makeTranslation(pl.center.x + pl.offset.x * k, pl.center.y + pl.offset.y * k, pl.center.z + pl.offset.z * k);
      r.makeRotationAxis(pl.axis, pl.spin * k);
      t2.makeTranslation(-pl.center.x, -pl.center.y, -pl.center.z);
      m.multiplyMatrices(t1, r).multiply(t2);
      mesh.matrix.copy(m);
      mesh.matrixWorldNeedsUpdate = true;
      pl.piece.fade = 1 + (pl.fadeTo - 1) * Math.min(1, Math.max(0, k));
      if (pl.line) {
        pl.line.visible = k > 0.05;
        const a = pl.line.geometry.getAttribute("position") as THREE.BufferAttribute;
        a.setXYZ(1, pl.center.x + pl.offset.x * k, pl.center.y + pl.offset.y * k, pl.center.z + pl.offset.z * k);
        a.needsUpdate = true;
        pl.line.computeLineDistances();
      }
    }
    this.onFadeChange();
  }
}
