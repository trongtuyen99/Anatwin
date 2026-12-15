import type { Structure } from "../pkg/types";

/**
 * Voice / text command layer (PRD F12). One set of functions, used by the
 * fixed patterns, by Gemini function calling (text) and by the Live API (voice).
 */

export type LayerKey = "skin" | "bone" | "organs" | "liver" | "segments" | "tumor" | "portal" | "hepatic" | "artery";
export const LAYER_KEYS: LayerKey[] = ["skin", "bone", "organs", "liver", "segments", "tumor", "portal", "hepatic", "artery"];
export const LAYER_LABEL: Record<LayerKey, string> = {
  skin: "Skin", bone: "Bones", organs: "Nearby organs", liver: "Liver", segments: "Segments", tumor: "Tumor",
  portal: "Portal vein", hepatic: "Hepatic veins", artery: "Arteries",
};
export const VIEWS = ["overview", "liver_and_vessels", "tumor_and_hepatic_veins", "front", "back", "left", "right", "top", "bottom"] as const;
export type ViewName = (typeof VIEWS)[number];
export const EXPLODE_GROUPS = ["all", "bone", "context_organ", "vessels"] as const;

export interface Call {
  name: string;
  args: Record<string, unknown>;
}

export interface CallResult {
  ok: boolean;
  /** short line for the on-screen action log, e.g. "Bones → hidden" */
  label: string;
  /** data returned to the model (report functions) */
  data?: Record<string, unknown>;
  error?: string;
}

/** What the app exposes to commands. Implemented in main.ts. */
export interface AppActions {
  structures: Structure[];
  hasLayer(l: LayerKey): boolean;
  /** showing a layer whose opacity is ~0 also restores a visible opacity */
  setLayerVisible(l: LayerKey, on: boolean): void;
  setLayerOpacity(l: LayerKey, v: number): void;
  focus(id: string): void;
  highlight(id: string | null): void;
  isolate(id: string | null): void;
  setView(v: ViewName): void;
  setLayout(four: boolean): Promise<void> | void;
  explode(level: number, group: (typeof EXPLODE_GROUPS)[number]): string | null; // error message or null
  startResection(actualPlan: boolean): Promise<string | null>;
  stopResection(): void;
  remnantReport(): Record<string, unknown>;
  placeNeedle(): Promise<string | null>;
  removeNeedle(): void;
  needleReport(): Record<string, unknown> | null;
  distance(a: string, b: string): number | null;
  resetCamera(): void;
  showPlannedRemnant(on: boolean): void;
}

type Schema = Record<string, unknown>;
interface Decl {
  name: string;
  description: string;
  parameters?: Schema;
}

/** Gemini function declarations. Structure arguments are enums of the case's ids. */
export function declarations(structures: Structure[]): Decl[] {
  const ids = structures.map((s) => s.id);
  const str = (desc: string, extra: string[] = []) => ({ type: "string", enum: [...ids, ...extra], description: desc });
  const layer = { type: "string", enum: LAYER_KEYS, description: "Layer: skin, bone (ribs, spine, sternum), organs (nearby organs), liver, segments, tumor, portal (portal vein), hepatic (hepatic veins and IVC), artery (aorta)" };
  const obj = (props: Record<string, unknown>, required: string[]) => ({ type: "object", properties: props, required });
  return [
    { name: "toggle_layer", description: "Show or hide a group of structures.", parameters: obj({ layer, visible: { type: "boolean" } }, ["layer", "visible"]) },
    { name: "set_layer_opacity", description: "Set the opacity of a layer, 0 = invisible, 1 = opaque. '30% transparent' means opacity 0.7.", parameters: obj({ layer, opacity: { type: "number" } }, ["layer", "opacity"]) },
    { name: "focus_structure", description: "Fly the camera to one structure.", parameters: obj({ structure: str("structure id") }, ["structure"]) },
    { name: "highlight_structure", description: "Outline one structure so it stands out; 'none' clears.", parameters: obj({ structure: str("structure id", ["none"]) }, ["structure"]) },
    { name: "isolate_structure", description: "Dim everything except one structure; 'none' brings everything back.", parameters: obj({ structure: str("structure id", ["none"]) }, ["structure"]) },
    { name: "set_view", description: "Camera preset. front/back/left/right/top/bottom are from the patient's point of view.", parameters: obj({ view: { type: "string", enum: VIEWS } }, ["view"]) },
    { name: "set_layout", description: "Switch between the 3D view only and four views (CT slices plus 3D).", parameters: obj({ layout: { type: "string", enum: ["3d", "four_views"] } }, ["layout"]) },
    { name: "explode", description: "Exploded view: separate the model into pieces. level 0..1 (0.5 = halfway).", parameters: obj({ level: { type: "number" }, group: { type: "string", enum: EXPLODE_GROUPS } }, ["level"]) },
    { name: "assemble", description: "Put the exploded model back together." },
    { name: "start_resection", description: "Start the virtual liver resection with a suggested cut, or show the actual surgical plan.", parameters: obj({ plan: { type: "string", enum: ["suggested", "actual_plan"] } }, []) },
    { name: "stop_resection", description: "Stop the virtual resection." },
    { name: "report_remnant", description: "Liver volume and how much liver remains: the actual surgical plan, and the current virtual cut if one is active. Call this before answering questions about remaining liver." },
    { name: "place_needle", description: "Place the virtual ablation needle in the tumor with a suggested skin entry." },
    { name: "remove_needle", description: "Remove the ablation needle." },
    { name: "report_ablation", description: "Current ablation needle check: path, distances to vessels, tumor coverage, heat sink. Call before answering questions about the needle or ablation." },
    { name: "report_distance", description: "Shortest distance in mm between the surfaces of two structures.", parameters: obj({ from: str("structure id"), to: str("structure id") }, ["from", "to"]) },
    { name: "reset_camera", description: "Reset the camera to the default view." },
  ];
}

/**
 * Tool list for the Live API. All functions are BLOCKING: the model waits for
 * the result and then speaks once (non-blocking calls made it answer twice).
 */
export function liveDeclarations(structures: Structure[]) {
  return declarations(structures).map((d) => ({ ...d, behavior: "BLOCKING" }));
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export async function execute(app: AppActions, call: Call): Promise<CallResult> {
  const a = call.args ?? {};
  const s = (id: unknown) => app.structures.find((x) => x.id === id);
  const name = (id: unknown) => s(id)?.name.en ?? String(id);
  const needStructure = (id: unknown): CallResult | null =>
    s(id) ? null : { ok: false, label: `Unknown structure "${String(id)}"`, error: `unknown structure ${String(id)}` };
  const layerOk = (l: unknown): l is LayerKey => LAYER_KEYS.includes(l as LayerKey) && app.hasLayer(l as LayerKey);
  try {
    switch (call.name) {
      case "toggle_layer": {
        if (!layerOk(a.layer)) return { ok: false, label: `No layer "${String(a.layer)}"`, error: "unknown layer" };
        const on = a.visible !== false;
        app.setLayerVisible(a.layer, on);
        return { ok: true, label: `${LAYER_LABEL[a.layer]} → ${on ? "shown" : "hidden"}` };
      }
      case "set_layer_opacity": {
        if (!layerOk(a.layer)) return { ok: false, label: `No layer "${String(a.layer)}"`, error: "unknown layer" };
        const v = Math.max(0, Math.min(1, Number(a.opacity)));
        app.setLayerVisible(a.layer, true);
        app.setLayerOpacity(a.layer, v);
        return { ok: true, label: `${LAYER_LABEL[a.layer]} → ${Math.round(v * 100)} % opacity` };
      }
      case "focus_structure": {
        const bad = needStructure(a.structure);
        if (bad) return bad;
        app.focus(String(a.structure));
        return { ok: true, label: `Camera → ${name(a.structure)}` };
      }
      case "highlight_structure":
      case "isolate_structure": {
        const none = a.structure === "none";
        if (!none) {
          const bad = needStructure(a.structure);
          if (bad) return bad;
        }
        const id = none ? null : String(a.structure);
        if (call.name === "highlight_structure") app.highlight(id);
        else app.isolate(id);
        const verb = call.name === "highlight_structure" ? "Highlight" : "Isolate";
        return { ok: true, label: none ? `${verb} → off` : `${verb} → ${name(id)}` };
      }
      case "set_view": {
        if (!VIEWS.includes(a.view as ViewName)) return { ok: false, label: "Unknown view", error: "unknown view" };
        app.setView(a.view as ViewName);
        return { ok: true, label: `View → ${String(a.view).replace(/_/g, " ")}` };
      }
      case "set_layout": {
        const four = a.layout === "four_views";
        await app.setLayout(four);
        return { ok: true, label: four ? "Layout → four views" : "Layout → 3D only" };
      }
      case "explode": {
        const level = Math.max(0, Math.min(1, a.level == null ? 1 : Number(a.level)));
        const group = EXPLODE_GROUPS.includes(a.group as never) ? (a.group as (typeof EXPLODE_GROUPS)[number]) : "all";
        const err = app.explode(level, group);
        if (err) return { ok: false, label: err, error: err };
        return { ok: true, label: `Explode → ${Math.round(level * 100)} %${group !== "all" ? ` (${group.replace("context_organ", "organs")})` : ""}` };
      }
      case "assemble":
        app.explode(0, "all");
        return { ok: true, label: "Model → assembled" };
      case "start_resection": {
        const err = await app.startResection(a.plan === "actual_plan");
        if (err) return { ok: false, label: err, error: err };
        return { ok: true, label: a.plan === "actual_plan" ? "Resection → actual plan shown" : "Resection → started" };
      }
      case "stop_resection":
        app.stopResection();
        return { ok: true, label: "Resection → stopped" };
      case "report_remnant":
        return { ok: true, label: "Remnant → reported", data: app.remnantReport() };
      case "place_needle": {
        const err = await app.placeNeedle();
        if (err) return { ok: false, label: err, error: err };
        return { ok: true, label: "Needle → placed" };
      }
      case "remove_needle":
        app.removeNeedle();
        return { ok: true, label: "Needle → removed" };
      case "report_ablation": {
        const d = app.needleReport();
        return { ok: true, label: "Ablation → reported", data: d ?? { placed: false, note: "No needle is placed. Call place_needle first." } };
      }
      case "report_distance": {
        const bad = needStructure(a.from) ?? needStructure(a.to);
        if (bad) return bad;
        const d = app.distance(String(a.from), String(a.to));
        if (d == null) return { ok: false, label: "Distance not available", error: "no geometry for these structures" };
        return {
          ok: true, label: `${name(a.from)} ↔ ${name(a.to)}: ${r1(d)} mm`,
          data: { from: name(a.from), to: name(a.to), distance_mm: r1(d), note: "shortest surface-to-surface distance" },
        };
      }
      case "reset_camera":
        app.resetCamera();
        return { ok: true, label: "Camera → reset" };
      default:
        return { ok: false, label: `Unknown command ${call.name}`, error: "unknown function" };
    }
  } catch (err) {
    return { ok: false, label: `${call.name} failed`, error: (err as Error).message };
  }
}
