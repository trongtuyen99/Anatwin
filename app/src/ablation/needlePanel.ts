import * as THREE from "three";
import { maybeGunzip, parseNifti } from "../pkg/formats";
import type { LoadedCase } from "../pkg/load";
import type { Volume } from "../pkg/types";
import type { Viewer } from "../scene/viewer";
import { fmt, h } from "../ui/dom";
import { AblationModel, HEAT_SINK_NEAR_MM, levelOf, type Needle, type NeedleReport } from "./ablation";

const ZONES: { id: string; label: string; zone: [number, number, number] }[] = [
  { id: "s", label: "30 × 20 mm", zone: [30, 20, 20] },
  { id: "m", label: "40 × 30 mm", zone: [40, 30, 30] },
  { id: "l", label: "50 × 40 mm", zone: [50, 40, 40] },
  { id: "custom", label: "Custom", zone: [40, 30, 30] },
];
const TUMOR_DISTANCE_MAP = "distance/tumors.nii.gz"; // PRD 5.1

export interface NeedleState {
  active: boolean;
  stop: () => void;
  start: () => Promise<void>;
  /** compact numbers for the assistant, or null without a needle */
  report: () => Record<string, unknown> | null;
}

export interface NeedleHooks {
  viewer: Viewer;
  toast: (msg: string, error?: boolean) => void;
  /** may we start? (false while exploded); stops a running resection */
  beforeStart: () => boolean;
  setLayers: (layers: Record<string, number>) => void;
  /** needle meshes for the 2D slices, or null to clear */
  syncSlices: (m: { shaft: { positions: Float32Array; indices: Uint32Array }; zone: { positions: Float32Array; indices: Uint32Array } } | null) => void;
}

/** F4 card: place a needle, see path risks, coverage and heat sink. */
export function needleCard(c: LoadedCase, hooks: NeedleHooks) {
  const { viewer } = hooks;
  const m = c.manifest;
  const th = m.thresholds;
  let last: NeedleReport | null = null;
  const state: NeedleState = {
    active: false,
    stop: () => {},
    start: async () => {
      if (!state.active) await toggle();
    },
    report: () => {
      if (!state.active || !last) return null;
      const r = last;
      const n = viewer.needle.get();
      return {
        placed: true,
        needle_length_mm: Math.round(r.length_mm),
        zone_mm: n.zone,
        path_clear: r.blocked.length === 0,
        crosses: r.blocked.map((s) => s.name.en),
        distance_to_risk_vessels_mm: Object.fromEntries(r.risks.map((x) => [x.name, x.capped ? ">= 25.5" : Math.round(x.distance_mm * 10) / 10])),
        tumor_plus_margin_covered_percent: Math.round(r.targetCoverage * 1000) / 10,
        tumor_covered_percent: Math.round(r.tumorCoverage * 1000) / 10,
        heat_sink_vessels: r.heatSink.slice(0, 5).map((x) => `${x.name}${x.radius_mm != null ? ` (r ${x.radius_mm.toFixed(1)} mm)` : ""}, ${x.inside ? "inside" : "near"} the zone`),
        nearest_structures: r.nearest.slice(0, 4).map((x) => `${x.name} ${x.crossed ? "crossed" : `${x.distance_mm.toFixed(1)} mm`}`),
      };
    },
  };
  let model: AblationModel | null = null;
  let windowsFor: THREE.Vector3 | null = null;
  let clear: Uint8Array | null = null;
  let raf = 0;

  const tumor = m.structures.find((s) => s.group === "tumor");
  const tumorCenter = () => new THREE.Vector3(...(tumor?.centroid ?? m.structures.find((s) => s.role === "target")?.centroid ?? [0, 0, 0]));

  const startBtn = h("button.primary", { onclick: () => void toggle() }, "Place ablation needle");
  const zoneSel = h("select", { onchange: () => applyZone() }, ...ZONES.map((z) => h("option", { value: z.id }, z.label)));
  zoneSel.value = "m";
  const num = (v: number) => h("input.num", { type: "number", min: 5, max: 80, step: 1, value: String(v), oninput: () => applyZone() });
  const custom = [num(40), num(30), num(30)];
  const customRow = h("div.buttons", { hidden: true }, h("span.sub", {}, "L × W × W (mm)"), ...custom);
  const windowsCb = h("input", {
    type: "checkbox", checked: true,
    onchange: () => (viewer.needle.showWindows = windowsCb.checked),
  });
  const lengthV = h("span", {}, "–");
  const pathTag = h("span.tag");
  const riskList = h("ul.rows");
  const coverT = h("span", {}, "–");
  const coverTumor = h("span", {}, "–");
  const coverTag = h("span.tag");
  const heatList = h("ul.rows");
  const nearList = h("ul.rows");
  const timing = h("div.sub.mono.dim");
  const status = h("div.sub.mono");

  const body = h("div", { hidden: true },
    h("div.buttons", {},
      h("button", { onclick: () => targetTumor() }, "Target tumor"),
      h("button", { onclick: () => suggest() }, "Suggest entry")),
    h("label.layer", {}, h("span", {}), h("span", {}, "Ablation zone"), zoneSel), customRow,
    h("label.check", {}, windowsCb, "Show clear skin windows"),
    h("div.hint", {}, "Drag the cyan entry (stays on the skin) or the white tip · Shift+click the skin to move the entry"),
    h("div.stat", {}, h("div.stat-label", {}, "Needle length"), h("div.stat-value.mono", {}, lengthV, h("span.unit", {}, " mm"))),
    pathTag,
    h("div.stat-label", {}, "Path to risk vessels"), riskList,
    h("div.stat", {}, h("div.stat-label", {}, `Tumor + ${th.ablationMargin_mm} mm covered`), h("div.stat-value.mono", {}, coverT, h("span.unit", {}, " %"))),
    h("div.stat", {}, h("div.stat-label", {}, "Tumor covered"), h("div.stat-value.mono", {}, coverTumor, h("span.unit", {}, " %"))),
    coverTag,
    h("div.stat-label", {}, `Heat sink (r ≥ ${th.heatSinkVesselRadius_mm} mm, ≤ ${HEAT_SINK_NEAR_MM} mm from zone)`), heatList,
    h("div.stat-label", {}, "Nearest structures"), nearList,
    timing,
  );
  const card = h("div.card", {}, h("h3", {}, "Ablation needle"), startBtn, status, body);

  async function volume(path: string): Promise<Volume | undefined> {
    if (!(await c.source.has(path))) return undefined;
    return parseNifti(await maybeGunzip(await c.source.read(path)));
  }

  async function ensureModel() {
    if (model) return model;
    status.textContent = "Loading distance maps…";
    const maps = new Map<string, Volume>();
    for (const s of m.structures) {
      if (!s.distanceMap) continue;
      const v = await volume(s.distanceMap);
      if (v) maps.set(s.id, v);
    }
    const tumorMap = await volume(TUMOR_DISTANCE_MAP);
    model = new AblationModel(m, c.anatomy, maps, tumorMap, c.meshes, c.graphs);
    status.textContent = model.hasMargin ? "" : `No ${TUMOR_DISTANCE_MAP}: coverage counts the tumor only.`;
    return model;
  }

  function zoneSize(): [number, number, number] {
    if (zoneSel.value === "custom") return custom.map((x) => Math.max(5, Number(x.value) || 5)) as [number, number, number];
    return ZONES.find((z) => z.id === zoneSel.value)!.zone;
  }

  function applyZone() {
    customRow.hidden = zoneSel.value !== "custom";
    viewer.needle.set({ ...viewer.needle.get(), zone: zoneSize() }, true);
  }

  /** Recompute the clear skin windows for a target (skips if unchanged). */
  function windows(target: THREE.Vector3) {
    const geo = viewer.needle.skinGeometry;
    if (!model || !geo) return;
    if (windowsFor && windowsFor.distanceTo(target) < 0.5) return;
    const t0 = performance.now();
    const pos = geo.getAttribute("position").array as Float32Array;
    const nrm = (geo.getAttribute("normal")?.array as Float32Array | undefined) ?? null;
    clear = model.clearWindows(pos, nrm, target);
    viewer.needle.setWindows(clear);
    windowsFor = target.clone();
    console.info(`skin windows in ${(performance.now() - t0).toFixed(0)} ms, ${clear.reduce((s, x) => s + x, 0)} clear vertices`);
  }

  function suggest() {
    const n = viewer.needle.get();
    windows(n.tip);
    const geo = viewer.needle.skinGeometry;
    if (!model || !geo || !clear) return;
    const e = model.suggestEntry(geo.getAttribute("position").array as Float32Array, clear, n.tip);
    if (!e) {
      hooks.toast("No clear straight path from the skin to this target.");
      return;
    }
    viewer.needle.set({ ...n, entry: e });
  }

  function targetTumor() {
    const n = viewer.needle.get();
    viewer.needle.set({ ...n, tip: tumorCenter() }, true);
    windows(tumorCenter());
  }

  function frame(n: Needle) {
    const box = viewer.boxOf(["liver"]).expandByPoint(n.entry);
    const dir = n.entry.clone().sub(n.tip).normalize();
    // look along the needle from slightly to the side, so the shaft is visible
    const side = new THREE.Vector3(0, 0, 1).cross(dir).normalize().multiplyScalar(0.8);
    viewer.flyTo(box, dir.add(side).add(new THREE.Vector3(0, 0, 0.3)), 700);
  }

  async function toggle() {
    if (!state.active && !hooks.beforeStart()) return;
    state.active = !state.active;
    startBtn.textContent = state.active ? "Remove needle" : "Place ablation needle";
    body.hidden = !state.active;
    if (!state.active) {
      viewer.needle.setEnabled(false);
      viewer.needle.setHeat([]);
      hooks.syncSlices(null);
      return;
    }
    startBtn.disabled = true;
    try {
      await ensureModel();
    } finally {
      startBtn.disabled = false;
    }
    hooks.setLayers({ skin: 0.25, bone: 0.6, organs: 0.15, liver: 0.6, tumor: 1, portal: 0.8, hepatic: 0.8, artery: 0.5 });
    const preset = m.presets?.find((p) => p.kind === "needle" && p.entry && p.target);
    const zone = (preset?.zone_mm as [number, number, number] | undefined) ?? zoneSize();
    viewer.needle.setEnabled(true);
    if (preset) {
      viewer.needle.set({ entry: new THREE.Vector3(...preset.entry!), tip: new THREE.Vector3(...preset.target!), zone }, true);
      windows(viewer.needle.get().tip);
    } else {
      const tip = tumorCenter();
      viewer.needle.set({ entry: tip.clone().add(new THREE.Vector3(0, 120, 0)), tip, zone }, true);
      suggest();
    }
    frame(viewer.needle.get());
  }
  state.stop = () => {
    if (state.active) void toggle();
  };

  function render(r: NeedleReport) {
    last = r;
    lengthV.textContent = fmt(r.length_mm, 0);
    pathTag.className = `tag ${r.blocked.length ? "crimson" : "cyan"}`;
    pathTag.textContent = r.blocked.length
      ? `Crosses ${r.blocked.map((s) => s.name.en).join(", ")}`
      : "Path clear of bones, organs and large vessels";
    riskList.replaceChildren(...(r.risks.length ? r.risks.map((x) =>
      h(`li.${x.level}`, {}, x.name, h("span.mono", {}, x.distance_mm === 0 ? " crosses" : x.capped ? " ≥ 25.5 mm" : ` ${fmt(x.distance_mm, 1)} mm`)),
    ) : [h("li.none", {}, "no distance maps in package")]));
    const pct = (v: number) => fmt(100 * v, 1);
    const covLevel = r.targetCoverage >= 0.995 ? "cyan" : r.targetCoverage >= 0.9 ? "amber" : "crimson";
    coverT.textContent = pct(r.targetCoverage);
    coverT.parentElement!.className = `stat-value mono ${covLevel}`;
    coverTumor.textContent = pct(r.tumorCoverage);
    coverTag.className = `tag ${covLevel}`;
    coverTag.textContent = covLevel === "cyan" ? "Tumor and margin covered" : "Uncovered parts blink red";
    heatList.replaceChildren(...(r.heatSink.length ? r.heatSink.slice(0, 6).map((x) =>
      h("li.amber", {}, x.name, h("span.mono", {}, `${x.radius_mm != null ? ` r ${fmt(x.radius_mm, 1)} mm` : ""} · ${x.inside ? "inside zone" : "near zone"}`)),
    ) : [h("li.none", {}, "none")]));
    nearList.replaceChildren(...r.nearest.slice(0, 6).map((x) =>
      h(`li.${levelOf(x.distance_mm)}.link`, { onclick: () => viewer.focus([x.id]), title: "Fly to" },
        x.name, h("span.mono", {}, x.crossed ? " crossed" : ` ${fmt(x.distance_mm, 1)} mm`))));
    timing.textContent = `path check ${r.ms.toFixed(0)} ms`;
    viewer.needle.setLevel(r.level);
    viewer.needle.setHeat(r.heatSink.map((x) => x.point));
  }

  viewer.needle.onChange = () => {
    if (!state.active || !model || raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      render(model!.evaluate(viewer.needle.get()));
      hooks.syncSlices(viewer.needle.overlayMeshes());
    });
  };
  viewer.needle.onDragEnd = (n, which) => {
    if (which === "tip") windows(n.tip);
  };

  return { card, state, sync: () => state.active && hooks.syncSlices(viewer.needle.overlayMeshes()) };
}
