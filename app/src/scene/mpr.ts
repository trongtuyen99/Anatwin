import { DRAG_MODE, NVImage, NVMesh, Niivue, SLICE_TYPE } from "@niivue/niivue";
import type { LoadedCase } from "../pkg/load";
import type { MeshData, Structure } from "../pkg/types";

export const WINDOWS: { id: string; label: string; range: [number, number] }[] = [
  { id: "liver", label: "Liver", range: [-160, 240] },
  { id: "soft", label: "Soft tissue", range: [-160, 290] },
  { id: "bone", label: "Bone", range: [-500, 1300] },
];

const hexRGB = (hex: string): [number, number, number] => {
  const v = parseInt(hex.replace("#", ""), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

/**
 * F2 multi-planar reconstruction with NiiVue: axial, coronal and sagittal
 * tiles of the reference CT in one canvas, label overlay, tumor and cut
 * surface outlines, shared cursor with the 3D view.
 */
export class MprView {
  readonly canvas = document.createElement("canvas");
  private nv: Niivue;
  private loadedFor: LoadedCase | null = null;
  private loading: Promise<void> | null = null;
  private overlays = new Map<string, NVMesh>();
  private pending = new Map<string, { md: MeshData | null; rgba: [number, number, number, number] }>();
  private overlayTimer = 0;
  private attached = false; // nv.gl throws until attached
  onLocation: (mm: [number, number, number], values: string) => void = () => {};

  constructor(host: HTMLElement) {
    this.canvas.className = "mpr-canvas";
    host.appendChild(this.canvas);
    this.nv = new Niivue({
      backColor: [0.02, 0.027, 0.04, 1],
      crosshairColor: [0.13, 0.83, 0.93, 0.9],
      crosshairWidth: 1,
      isRadiologicalConvention: true, // patient's right on the viewer's left, as radiologists read CT
      isOrientationTextVisible: true,
      show3Dcrosshair: false,
      isColorbar: false,
      tileMargin: 2,
      meshThicknessOn2D: 1.5,
      dragAndDropEnabled: false,
    });
    new ResizeObserver(() => {
      if (this.loadedFor) this.nv.resizeListener();
    }).observe(host);
  }

  get ready() {
    return !!this.loadedFor;
  }

  /** Load the CT and the label map of a case (once per case). */
  load(c: LoadedCase): Promise<void> {
    if (this.loadedFor === c) return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = this.doLoad(c).finally(() => (this.loading = null));
    return this.loading;
  }

  private async doLoad(c: LoadedCase) {
    const m = c.manifest;
    if (!this.attached) {
      await this.nv.attachToCanvas(this.canvas);
      this.attached = true;
    }
    this.nv.volumes.slice().forEach((v) => this.nv.removeVolume(v));
    this.nv.meshes.slice().forEach((x) => this.nv.removeMesh(x));
    this.overlays.clear();
    const ref = m.volumes.find((v) => v.file === m.reference) ?? m.volumes[0];
    const win = ref?.window ?? WINDOWS[0].range;
    // Build the images from the package bytes: loadVolumes() would fetch `url`
    // itself, which fails for dropped folders (and returned index.html in dev).
    const image = async (path: string, opts: Record<string, unknown>) =>
      NVImage.loadFromUrl({ url: path.split("/").pop()!, buffer: await c.source.read(path), ...opts });
    this.nv.addVolume(await image(m.reference, { colormap: "gray", cal_min: win[0], cal_max: win[1] }));
    const anat = m.labels?.anatomy;
    if (anat) {
      const img = await image(anat.file, { opacity: 0.4 });
      img.setColormapLabel(this.labelColormap(m.structures, anat.values));
      this.nv.addVolume(img);
    }

    for (const s of m.structures.filter((x) => x.group === "tumor")) {
      const md = c.meshes.get(s.id);
      if (md) this.nv.addMesh(this.mesh(md, s.id, [250, 204, 21, 255]));
    }
    this.nv.setCustomLayout([
      { sliceType: SLICE_TYPE.AXIAL, position: [0, 0, 0.5, 0.5] },
      { sliceType: SLICE_TYPE.CORONAL, position: [0, 0.5, 0.5, 0.5] },
      { sliceType: SLICE_TYPE.SAGITTAL, position: [0.5, 0.5, 0.5, 0.5] },
    ]);
    // left: move cursor, shift+left: measure, right: window/level, middle: pan
    this.nv.setMouseEventConfig({
      leftButton: { primary: DRAG_MODE.crosshair, withShift: DRAG_MODE.measurement },
      rightButton: DRAG_MODE.windowing,
      centerButton: DRAG_MODE.pan,
    });
    this.nv.onLocationChange = (loc: unknown) => {
      const l = loc as { mm?: number[]; string?: string };
      if (!l.mm) return;
      this.onLocation([l.mm[0], l.mm[1], l.mm[2]], l.string ?? "");
    };
    this.loadedFor = c;
    const liver = m.structures.find((s) => s.role === "target");
    if (liver?.centroid) this.goTo(liver.centroid);
  }

  private labelColormap(structures: Structure[], values: Record<string, string>) {
    const byId = new Map(structures.map((s) => [s.id, s]));
    const R = [0], G = [0], B = [0], A = [0], I = [0];
    const labels = [""];
    for (const [v, id] of Object.entries(values)) {
      const s = byId.get(id);
      const [r, g, b] = hexRGB(s?.group === "bone" ? "#22D3EE" : (s?.color ?? "#9CA3AF"));
      R.push(r); G.push(g); B.push(b); A.push(255); I.push(Number(v));
      labels.push(s?.name.en ?? id);
    }
    return { R, G, B, A, I, labels };
  }

  private mesh(md: MeshData, name: string, rgba: [number, number, number, number]) {
    return new NVMesh(md.positions, md.indices, name, new Uint8Array(rgba), 1, true, this.nv.gl);
  }

  /** Move the cursor (all three slices) to a world position; onLocation reports it. */
  goTo(mm: ArrayLike<number>) {
    if (!this.loadedFor) return;
    this.nv.scene.crosshairPos = this.nv.mm2frac([mm[0], mm[1], mm[2]]);
    this.nv.drawScene();
    this.nv.createOnLocationChange();
  }

  setWindow(range: [number, number]) {
    const v = this.nv.volumes[0];
    if (!v) return;
    v.cal_min = range[0];
    v.cal_max = range[1];
    this.nv.updateGLVolume();
  }

  setLabelOpacity(a: number) {
    if (this.nv.volumes[1]) this.nv.setOpacity(1, a);
  }

  /** Resection surface shown as a cyan line on the slices. */
  setCut(md: MeshData | null) {
    this.setOverlay("cut", md, [34, 211, 238, 255]);
  }

  /** Extra world-space meshes drawn on the slices (cut, needle, zone); updates are throttled. */
  setOverlay(key: string, md: MeshData | null, rgba: [number, number, number, number]) {
    this.pending.set(key, { md, rgba });
    if (this.overlayTimer) return;
    this.overlayTimer = window.setTimeout(() => {
      this.overlayTimer = 0;
      if (!this.loadedFor) return;
      for (const [k, { md: m, rgba: c }] of this.pending) {
        const old = this.overlays.get(k);
        if (old) this.nv.removeMesh(old);
        this.overlays.delete(k);
        if (m) {
          const mesh = this.mesh(m, k, c);
          this.overlays.set(k, mesh);
          this.nv.addMesh(mesh);
        }
      }
      this.pending.clear();
      this.nv.drawScene();
    }, 120);
  }
}
