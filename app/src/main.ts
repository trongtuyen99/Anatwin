import * as THREE from "three";
import "./style.css";
import { dropSource, loadCase, urlSource, type LoadedCase, type PackageSource } from "./pkg/load";
import type { Structure } from "./pkg/types";
import { preloadBoolean, splitLiver } from "./resection/boolean";
import { ResectionModel, territoryTexture, type ResectionState } from "./resection/resection";
import { cloneCut, evaluator, normalOf, type CutSurface } from "./resection/surface";
import { HandControl } from "./gesture/handControl";
import { shared, type TerritoryTextures } from "./scene/materials";
import { LAYERS, Viewer, type LayerId } from "./scene/viewer";
import { countUp, fmt, h } from "./ui/dom";

const DEMO_CASE = "cases/crlm-ct-1001/";

const app = document.getElementById("app")!;
const stage = h("div.stage");
const topbar = h("header.topbar",
  {},
  h("div.brand", {}, "ANATWIN"),
  h("div.case-title", { id: "case-title" }),
  h("div.badge", {}, "Technology demo. Not for diagnosis or surgical planning."),
  h("div.fps.mono", { id: "fps" }),
);
const left = h("aside.panel.left.glass");
const right = h("aside.panel.right.glass");
const info = h("div.info.glass", { hidden: true });
const toast = h("div.toast", { hidden: true });
app.append(stage, topbar, left, right, info, toast);

const viewer = new Viewer(stage);
const handControl = new HandControl(viewer, app);
let current: { c: LoadedCase; resection?: ResectionModel } | null = null;
let selected: Structure | null = null;

setInterval(() => (document.getElementById("fps")!.textContent = `${viewer.fps.toFixed(0)} FPS`), 500);

// ---------------------------------------------------------------------------
// Scene 1: black screen, drop a case folder
// ---------------------------------------------------------------------------
const progressBar = h("div.bar");
const progressText = h("div.progress-text.mono");
const dropScreen = h("div.drop",
  {},
  h("div.drop-inner", {},
    h("div.drop-title", {}, "Drop a Case Package folder"),
    h("div.drop-sub", {}, "manifest.json, volumes/, labels/, meshes/ …"),
    h("button.primary", { onclick: () => open(urlSource(DEMO_CASE)) }, "Open demo case"),
    h("div.progress", {}, progressBar),
    progressText,
  ),
);
app.append(dropScreen);

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropScreen.classList.add("hover");
});
window.addEventListener("dragleave", () => dropScreen.classList.remove("hover"));
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropScreen.classList.remove("hover");
  if (!e.dataTransfer) return;
  try {
    open(await dropSource(e.dataTransfer.items));
  } catch (err) {
    showToast(String((err as Error).message), true);
  }
});

function showToast(msg: string, error = false, ms = 6000) {
  toast.textContent = msg;
  toast.classList.toggle("error", error);
  toast.hidden = false;
  clearTimeout((showToast as unknown as { t?: number }).t);
  (showToast as unknown as { t?: number }).t = window.setTimeout(() => (toast.hidden = true), ms);
}

async function open(src: PackageSource) {
  dropScreen.classList.add("loading");
  const t0 = performance.now();
  try {
    const c = await loadCase(src, (done, total, what) => {
      progressBar.style.width = `${(100 * done) / Math.max(total, 1)}%`;
      progressText.textContent = `${done}/${total}  ${what}`;
    });
    current?.resection?.dispose();
    setup(c);
    console.info(`case loaded in ${(performance.now() - t0).toFixed(0)} ms`);
    if (c.warnings.length) showToast(`Optional files missing:\n${c.warnings.join("\n")}`);
    dropScreen.classList.add("gone");
  } catch (err) {
    dropScreen.classList.remove("loading");
    showToast(`Could not load the package:\n${(err as Error).message}`, true, 12000);
  }
}

// ---------------------------------------------------------------------------
// Case setup
// ---------------------------------------------------------------------------
function setup(c: LoadedCase) {
  const m = c.manifest;
  document.getElementById("case-title")!.textContent = m.title.en;
  document.title = `Anatwin · ${m.caseId}`;

  let resection: ResectionModel | undefined;
  let terr: TerritoryTextures | undefined;
  const tumors = m.structures.filter((s) => s.group === "tumor");
  resection = new ResectionModel(
    m, c.territories.portal, c.territories.hepatic, c.anatomy,
    new Map([...c.graphs].filter(([id]) => id === "portal_vein" || id === "hepatic_veins")),
    tumors.map((t) => ({ id: t.id, positions: c.meshes.get(t.id)!.positions })),
  );
  if (c.territories.portal && c.territories.hepatic) {
    const p = territoryTexture(c.territories.portal);
    const hh = territoryTexture(c.territories.hepatic);
    // both territory volumes come from the same liver mask, so one matrix is valid for both
    terr = {
      portal: p.tex, hepatic: hh.tex, worldToTex: p.worldToTex,
      lostPortal: resection.textureFor("portal_vein")!, lostHepatic: resection.textureFor("hepatic_veins")!,
    };
  }
  viewer.build(m.structures, c.meshes, terr);
  viewer.setGhost(c.remnantMesh);
  current = { c, resection };
  buildLayerPanel();
  buildRightPanel(c, resection);
  viewer.resetCamera(0);
  viewer.reveal(4000);
}

// ---------------------------------------------------------------------------
// Left panel: layers + view presets (F1)
// ---------------------------------------------------------------------------
const PRESETS: { id: string; label: string; layers: Partial<Record<LayerId, number>>; focus?: string[] }[] = [
  { id: "overview", label: "Overview", layers: { skin: 0.5, bone: 0.8, organs: 0.25, liver: 1, tumor: 1, portal: 1, hepatic: 1, artery: 1 } },
  { id: "liver", label: "Liver + vessels", layers: { skin: 0, bone: 0.25, organs: 0.08, liver: 1, tumor: 1, portal: 1, hepatic: 1, artery: 0.6 }, focus: ["liver"] },
  { id: "tumor", label: "Tumor + hepatic veins", layers: { skin: 0, bone: 0, organs: 0, liver: 0.5, tumor: 1, portal: 0.25, hepatic: 1, artery: 0 }, focus: ["tumor_01"] },
];

const layerInputs = new Map<LayerId, { cb: HTMLInputElement; slider: HTMLInputElement }>();

function buildLayerPanel() {
  left.replaceChildren(h("h3", {}, "Layers"));
  layerInputs.clear();
  for (const l of LAYERS) {
    if (!viewer.hasLayer(l.id)) continue;
    const st = viewer.layer(l.id);
    const cb = h("input", { type: "checkbox", checked: st.visible, onchange: () => viewer.setLayerVisible(l.id, cb.checked) });
    const slider = h("input", {
      type: "range", min: 0, max: 1, step: 0.01, value: String(st.opacity),
      oninput: () => viewer.setLayerOpacity(l.id, Number(slider.value)),
    });
    layerInputs.set(l.id, { cb, slider });
    left.append(h("label.layer", {}, cb, h("span", {}, l.label), slider));
  }
  left.append(h("h3", {}, "Views"));
  const row = h("div.buttons");
  for (const p of PRESETS) row.append(h("button", { onclick: () => applyPreset(p.id) }, p.label));
  row.append(h("button", { onclick: () => viewer.resetCamera() }, "Reset camera"));
  left.append(row, h("div.hint", {}, "Drag: rotate · Right-drag: pan · Wheel: zoom · Click: select"));
  left.append(handControl.panel);
  const attr = current?.c.manifest.attribution;
  if (attr) left.append(h("div.attrib", {}, `Data: ${attr.dataset ?? ""}${attr.doi ? ` · doi:${attr.doi}` : ""}`));
}

function applyPreset(id: string) {
  const p = PRESETS.find((x) => x.id === id)!;
  for (const [layer, v] of Object.entries(p.layers) as [LayerId, number][]) {
    if (!viewer.hasLayer(layer)) continue;
    viewer.setLayerVisible(layer, true);
    viewer.setLayerOpacity(layer, v);
    const inp = layerInputs.get(layer);
    if (inp) { inp.cb.checked = true; inp.slider.value = String(v); }
  }
  if (p.focus) viewer.focus(p.focus);
  else viewer.resetCamera();
}

// ---------------------------------------------------------------------------
// Right panel: metrics (F6) + virtual resection (F3)
// ---------------------------------------------------------------------------
function stat(label: string, value: HTMLElement, unit = "") {
  return h("div.stat", {}, h("div.stat-label", {}, label), h("div.stat-value.mono", {}, value, unit ? h("span.unit", {}, unit) : null));
}

function buildRightPanel(c: LoadedCase, resection: ResectionModel | undefined) {
  const m = c.manifest;
  const met = m.metrics ?? {};
  right.replaceChildren();

  // --- F6 metrics
  const liverMl = h("span");
  const card = h("div.card", {}, h("h3", {}, "Case"), stat("Liver volume", liverMl, " ml"));
  if (met.liver_volume_ml) countUp(liverMl, met.liver_volume_ml);
  for (const t of met.tumors ?? []) {
    const v = h("span");
    countUp(v, t.volume_ml, 1);
    const s = m.structures.find((x) => x.id === t.id);
    card.append(
      stat(s?.name.en ?? t.id, v, " ml"),
      h("div.sub.mono", {}, `${t.maxDiameter_mm.map((d) => fmt(d)).join(" × ")} mm` +
        (t.segments.length ? ` · ${t.segments.join(", ")}` : " · segment n/a")),
    );
  }
  if (met.plannedRemnant) {
    const v = h("span");
    countUp(v, met.plannedRemnant.percent, 1);
    card.append(stat("Planned remnant (actual surgery)", v, " %"),
      h("div.sub.mono", {}, `${fmt(met.plannedRemnant.volume_ml)} ml kept · ${fmt(met.plannedRemnant.resected_ml ?? 0)} ml removed`));
  }
  right.append(card);

  // --- F3 resection
  if (!resection) return;
  const th = m.thresholds;
  const remnant = h("span", {}, "–");
  const functional = h("span", {}, "–");
  const resected = h("span", {}, "–");
  const margin = h("span", {}, "–");
  const marginTag = h("span.tag");
  const remTag = h("span.tag");
  const cutList = h("ul.cuts");
  const planDiff = h("div.sub.mono");
  const timing = h("div.sub.mono.dim");
  const lostRow = h("div.sub.mono");
  const startBtn = h("button.primary", { onclick: () => toggle() }, "Start resection");
  const curvedCb = h("input", { type: "checkbox", onchange: () => viewer.cut.setCurved(curvedCb.checked) });
  const suggestBtn = h("button", { onclick: () => void suggest() }, "Suggest cut");
  const commitBtn = h("button.primary", { onclick: () => void commit() }, "Commit cut");
  const commitInfo = h("div.sub.mono");
  const editBtns = h("div.buttons");
  const moveBtn = h("button", { onclick: () => setMode("translate") }, "Move (T)");
  const rotBtn = h("button", { onclick: () => setMode("rotate") }, "Tilt (E)");
  const hideCb = h("input", {
    type: "checkbox",
    onchange: () => { if (!committed) shared.uHideResected.value = hideCb.checked ? 1 : 0; },
  });
  const planCb = h("input", { type: "checkbox", onchange: () => viewer.showGhost(planCb.checked) });
  const slots: (CutSurface | null)[] = [null, null, null];
  const slotRow = h("div.buttons");
  const body = h("div.resect-body", { hidden: true },
    editBtns,
    h("label.check", { title: "Drag the 9 handles along the surface normal" }, curvedCb, "Curved surface (3 × 3 handles)"),
    stat("Liver remaining", remnant, " %"), remTag,
    stat("Functional remnant", functional, " %"), lostRow,
    stat("Removed", resected, " ml"),
    stat("Margin to tumor", margin, " mm"), marginTag,
    h("div.stat-label", {}, `Cut branches (r ≥ ${th.heatSinkVesselRadius_mm} mm)`), cutList,
    h("label.check", {}, hideCb, "Hide removed part"),
    viewer.hasGhost ? h("label.check", {}, planCb, "Show actual surgical plan") : null,
    planDiff,
    h("div.stat-label", {}, "Saved cuts"), slotRow,
    h("div.buttons", {}, commitBtn), commitInfo,
    timing,
  );
  right.append(h("div.card", {}, h("h3", {}, "Virtual resection"), startBtn, body));

  const drawSlots = () => {
    slotRow.replaceChildren(...slots.map((p, i) => {
      const name = "ABC"[i];
      return h("button", {
        onclick: (e: Event) => {
          if (committed) return;
          if ((e as MouseEvent).shiftKey || !p) slots[i] = viewer.cut.get();
          else setCut(p);
          drawSlots();
        },
        title: p ? "Click: recall · Shift+click: overwrite" : "Click: save current cut",
      }, p ? `Recall ${name}` : `Save ${name}`);
    }));
  };
  drawSlots();

  editBtns.append(moveBtn, rotBtn,
    h("button", { onclick: () => viewer.cut.nudge(-2) }, "−2 mm ["),
    h("button", { onclick: () => viewer.cut.nudge(2) }, "+2 mm ]"),
    suggestBtn);

  const liverS = m.structures.find((s) => s.role === "target");
  const liverC = new THREE.Vector3(...(liverS?.centroid ?? [0, 0, 0]));
  let active = false;
  let committed = false;
  preloadBoolean();

  function setCut(c: CutSurface) {
    viewer.cut.set(c);
    curvedCb.checked = viewer.cut.isCurved;
  }
  async function suggest() {
    if (committed) return;
    suggestBtn.textContent = "Searching…";
    suggestBtn.disabled = true;
    const t0 = performance.now();
    const c = await resection!.suggest(liverC, curvedCb.checked);
    setCut(c);
    suggestBtn.textContent = "Suggest cut";
    suggestBtn.disabled = false;
    console.info(`cut suggestion (${curvedCb.checked ? "curved" : "flat"}) in ${(performance.now() - t0).toFixed(0)} ms`);
  }
  function toggle() {
    if (committed) uncommit();
    active = !active;
    startBtn.textContent = active ? "Stop resection" : "Start resection";
    body.hidden = !active;
    viewer.cut.setEnabled(active);
    if (active) {
      setMode("translate");
      applyPreset("liver");
      void suggest();
    } else {
      shared.uHideResected.value = 0;
      hideCb.checked = false;
    }
  }
  function setMode(mode: "translate" | "rotate") {
    viewer.cut.setMode(mode);
    moveBtn.classList.toggle("on", mode === "translate");
    rotBtn.classList.toggle("on", mode === "rotate");
  }

  /** Mesh boolean with manifold-3d, then lift the removed piece out (F3 commit). */
  async function commit() {
    if (committed) return uncommit();
    const liverMesh = liverS && c.meshes.get(liverS.id);
    if (!liverMesh) return;
    commitBtn.disabled = true;
    commitBtn.textContent = "Cutting…";
    const cut = cloneCut(viewer.cut.get());
    const sign = resection!.resectSign(cut);
    try {
      const r = await splitLiver(liverMesh, cut, sign);
      const ev = evaluator(cut);
      const carry = m.structures
        .filter((t) => t.group === "tumor" && t.centroid && ev.f(t.centroid[0], t.centroid[1], t.centroid[2]) * sign > 0)
        .map((t) => t.id);
      viewer.showCommitted(r.remnant, r.resected, normalOf(cut).multiplyScalar(sign), carry);
      viewer.cut.setLocked(true);
      committed = true;
      commitBtn.textContent = "Edit cut again";
      commitInfo.textContent = `mesh boolean ${r.ms.toFixed(0)} ms · ${fmt(r.remnant.indices.length / 3)} + ${fmt(r.resected.indices.length / 3)} triangles`;
      editBtns.hidden = true;
    } catch (err) {
      showToast(`Cut failed: ${(err as Error).message}`, true);
      commitBtn.textContent = "Commit cut";
    } finally {
      commitBtn.disabled = false;
    }
  }
  function uncommit() {
    viewer.clearCommitted();
    viewer.cut.setLocked(false);
    shared.uHideResected.value = hideCb.checked ? 1 : 0;
    committed = false;
    commitBtn.textContent = "Commit cut";
    commitInfo.textContent = "";
    editBtns.hidden = false;
  }

  viewer.cut.onChange = (cut) => {
    if (!active) return;
    shared.uResectSign.value = resection!.resectSign(cut);
    void resection!.update(cut);
  };

  resection.onResult = (r: ResectionState) => {
    const low = r.remnantPercent < th.minRemnantPercent;
    remnant.textContent = fmt(r.remnantPercent, 1);
    remnant.parentElement!.classList.toggle("crimson", low);
    remTag.textContent = low ? "Low liver remnant" : "";
    remTag.className = low ? "tag crimson" : "tag";
    functional.textContent = r.hasTerritories ? fmt(r.functionalPercent, 1) : "n/a";
    lostRow.textContent = r.hasTerritories
      ? `no inflow ${fmt(r.devascularizedMl)} ml · no outflow ${fmt(r.congestedMl)} ml`
      : "no territories in package";
    resected.textContent = fmt(r.resectedMl);
    margin.textContent = r.cutsTumor ? "0" : fmt(r.margin_mm, 1);
    const lvl = r.cutsTumor ? "crimson" : r.margin_mm < th.resectionMargin_mm ? "amber" : "cyan";
    margin.parentElement!.className = `stat-value mono ${lvl}`;
    marginTag.className = `tag ${lvl}`;
    marginTag.textContent = r.cutsTumor ? "Cut goes through the tumor"
      : r.margin_mm < th.resectionMargin_mm ? `Margin below ${th.resectionMargin_mm} mm` : "Margin OK";
    if (r.tumorsLeftBehind.length) marginTag.textContent += ` · left behind: ${r.tumorsLeftBehind.join(", ")}`;
    const big = r.cutBranches.filter((b) => b.radius_mm >= th.heatSinkVesselRadius_mm);
    cutList.replaceChildren(...(big.length ? big.map((b) => h(`li.${b.vessel === "portal_vein" ? "portal" : "hepatic"}`, {},
      `${b.name?.en ?? `${b.vessel} ${b.branchId}`}`, h("span.mono", {}, ` r ${fmt(b.radius_mm, 1)} mm`))) : [h("li.none", {}, "none")]));
    const plan = met.plannedRemnant;
    planDiff.textContent = plan ? `vs actual plan: ${r.remnantMl - plan.volume_ml >= 0 ? "+" : ""}${fmt(r.remnantMl - plan.volume_ml)} ml remnant (${fmt(plan.percent, 1)} % planned)` : "";
    timing.textContent = `volume update ${r.ms.toFixed(0)} ms`;
  };

  window.onkeydown = (e) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "Escape") select(null);
    if (e.key === "r" && !e.ctrlKey) viewer.resetCamera();
    if (!active || committed) return;
    if (e.key === "t") setMode("translate");
    if (e.key === "e") setMode("rotate");
    if (e.key === "[") viewer.cut.nudge(-2);
    if (e.key === "]") viewer.cut.nudge(2);
  };
}

// ---------------------------------------------------------------------------
// Hover / selection info card
// ---------------------------------------------------------------------------
function describe(s: Structure) {
  const parts = [h("div.info-name", {}, s.name.en)];
  if (s.plainName) parts.push(h("div.info-plain", {}, s.plainName.en));
  const meta: string[] = [];
  if (s.volume_ml != null) meta.push(`${fmt(s.volume_ml, s.volume_ml < 10 ? 1 : 0)} ml`);
  if (s.source) meta.push(s.source);
  if (meta.length) parts.push(h("div.info-meta.mono", {}, meta.join(" · ")));
  return parts;
}

function select(s: Structure | null) {
  selected = s;
  viewer.highlight(s?.id ?? null);
  info.hidden = !s;
  if (s) info.replaceChildren(...describe(s), h("div.buttons", {}, h("button", { onclick: () => viewer.focus([s.id]) }, "Focus")));
}

viewer.onSelect = select;
viewer.onHover = (s) => {
  viewer.renderer.domElement.style.cursor = s ? "pointer" : "";
  if (selected) return;
  info.hidden = !s;
  if (s) info.replaceChildren(...describe(s));
};

// ?case=<url> opens a package directly (used by the demo kiosk and tests)
const q = new URLSearchParams(location.search).get("case");
if (q) open(urlSource(q));

// dev-only handle for automated UI checks
if (import.meta.env.DEV) (window as unknown as { anatwin: unknown }).anatwin = { viewer, handControl };
