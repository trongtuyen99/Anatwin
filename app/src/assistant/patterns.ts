import type { Structure } from "../pkg/types";
import type { Call, LayerKey, ViewName } from "./commands";

/**
 * Tier 1 of F12: fixed English command patterns. Covers the demo script
 * without any network call. Returns null when any part of the sentence is
 * not understood, so the whole sentence goes to the LLM instead.
 */

const LAYER_WORDS: [RegExp, LayerKey][] = [
  [/\b(skin|body surface)\b/, "skin"],
  [/\b(ribs?|bones?|skeleton|rib ?cage|spine|sternum|chest wall)\b/, "bone"],
  [/\b(nearby |other |neighbou?ring )?organs\b/, "organs"],
  [/\bsegments?\b/, "segments"],
  [/\b(tumou?rs?|lesions?)\b/, "tumor"],
  [/\bportal( veins?| system)?\b/, "portal"],
  [/\b(hepatic veins?|ivc|vena cava)\b/, "hepatic"],
  [/\b(arter(y|ies)|aorta)\b/, "artery"],
  [/\bliver\b/, "liver"],
];

export const norm = (t: string) =>
  t.toLowerCase().replace(/[’']/g, "").replace(/\.(?!\d)/g, " ").replace(/[^a-z0-9%.,;\s-]/g, " ").replace(/\s*([,;])\s*/g, "$1 ").replace(/\s+/g, " ").trim();

/** Phrase -> structure id, longest phrases first. */
export function structureIndex(structures: Structure[]): [string, string][] {
  const out: [string, string][] = [];
  const add = (p: string | undefined, id: string) => {
    if (!p) return;
    const n = norm(p);
    if (n.length >= 3) out.push([n, id]);
    if (n.endsWith("s") && n.length > 4) out.push([n.slice(0, -1), id]);
  };
  for (const s of structures) {
    add(s.id.replace(/_/g, " "), s.id);
    add(s.name.en, s.id);
    add(s.plainName?.en, s.id);
    for (const a of s.aliases ?? []) add(a, s.id);
  }
  const tumor = structures.find((s) => s.group === "tumor");
  if (tumor) for (const w of ["tumor", "tumour", "lesion", "the mass"]) add(w, tumor.id);
  const ivc = structures.find((s) => s.id === "ivc");
  if (ivc) add("vena cava", ivc.id);
  // ribs are numbered: "right 9th rib" / "right rib 9"
  for (const s of structures) {
    const m = s.id.match(/^rib_([lr])_(\d+)$/);
    if (!m) continue;
    const side = m[1] === "l" ? "left" : "right";
    const n = Number(m[2]);
    const ord = n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
    add(`${side} ${ord} rib`, s.id);
    add(`${side} rib ${n}`, s.id);
  }
  return out.sort((a, b) => b[0].length - a[0].length);
}

function findStructure(text: string, index: [string, string][]): string | null {
  const t = ` ${text} `;
  for (const [p, id] of index) if (t.includes(` ${p} `)) return id;
  return null;
}

function findLayer(text: string): LayerKey | null {
  for (const [re, l] of LAYER_WORDS) if (re.test(text)) return l;
  return null;
}

const FILLER = /\b(the|all|my|its|of|everything|layer|layers)\b/g;

/** "the ribs and the skin" -> [bone, skin]; null if any part is not purely a layer name. */
function layerList(text: string): LayerKey[] | null {
  const out: LayerKey[] = [];
  for (const part of text.split(/\s*(?:\band\b|,|&)\s*/)) {
    const l = findLayer(part);
    if (!l) return null;
    let rest = part.replace(FILLER, " ");
    for (const [re] of LAYER_WORDS) rest = rest.replace(new RegExp(re.source, "g"), " ");
    if (rest.trim()) return null;
    out.push(l);
  }
  return out.length ? out : null;
}

const VIEW_WORDS: [RegExp, ViewName][] = [
  [/\b(top|above|superior)\b/, "top"],
  [/\b(bottom|below|inferior|feet)\b/, "bottom"],
  [/\b(front|anterior)\b/, "front"],
  [/\b(back|behind|posterior)\b/, "back"],
  [/\bleft\b/, "left"],
  [/\bright\b/, "right"],
];

const LEVEL_WORDS: [RegExp, number][] = [[/\bhalf ?way|\bhalf\b/, 0.5], [/\ba (little|bit)\b|\bslightly\b/, 0.3], [/\bfully|\ball the way\b/, 1]];

function parseOne(seg: string, index: [string, string][]): Call[] | null {
  const t = seg.replace(/^(please|now|ok|okay|and|then|also|can you|could you|would you)\s+/g, "").replace(/\s+please$/, "").trim();
  if (!t) return [];
  let m: RegExpMatchArray | null;

  if (/^(reset|default)( the)? (view|camera)|^reset$/.test(t)) return [{ name: "reset_camera", args: {} }];
  if (/\b(put it back|put (it|everything|the model) back together|assemble|reassemble|close (it|the model))\b/.test(t)) return [{ name: "assemble", args: {} }];
  if (/\b(four|4) views?\b|\bshow( me)? the (ct |)slices\b|\bslice view\b/.test(t)) return [{ name: "set_layout", args: { layout: "four_views" } }];
  if (/\b(3d|three d) (view )?only\b|\bhide the slices\b/.test(t)) return [{ name: "set_layout", args: { layout: "3d" } }];

  if (/\b(explode|separate|pull apart|take apart)\b/.test(t)) {
    let level = 1;
    for (const [re, v] of LEVEL_WORDS) if (re.test(t)) level = v;
    const group = /\bbones?|ribs?\b/.test(t) ? "bone" : /\borgans?\b/.test(t) ? "context_organ" : /\b(vessels?|veins?)\b/.test(t) ? "vessels" : "all";
    return [{ name: "explode", args: { level, group } }];
  }

  if (/\b(actual|real|surgical) (surgical )?plan\b/.test(t)) return [{ name: "start_resection", args: { plan: "actual_plan" } }];
  if (/^(start|begin)( the| a)?( virtual)? (resection|cut)/.test(t)) return [{ name: "start_resection", args: { plan: "suggested" } }];
  if (/^(stop|end|cancel)( the)?( virtual)? (resection|cut)/.test(t)) return [{ name: "stop_resection", args: {} }];
  if (/\bhow much( of (my|the))? liver\b.*\b(left|remain|kept|stay)/.test(t) || /\bremnant\b/.test(t)) return [{ name: "report_remnant", args: {} }];
  if (/^(place|put|insert)( the| a| an)?( ablation)? needle/.test(t)) return [{ name: "place_needle", args: {} }];
  if (/^(remove|take out|hide)( the)?( ablation)? needle/.test(t)) return [{ name: "remove_needle", args: {} }];

  if ((m = t.match(/^how far (?:is|are) (.+?) from (.+?)\??$/)) || (m = t.match(/^(?:what is |whats )?(?:the )?distance (?:between|from) (.+?) (?:and|to) (.+?)\??$/))) {
    const a = findStructure(m[1], index), b = findStructure(m[2], index);
    return a && b ? [{ name: "report_distance", args: { from: a, to: b } }] : null;
  }

  if ((m = t.match(/^make (.+?) (\d+) ?% (transparent|see through|opaque)$/))) {
    const l = findLayer(m[1]);
    if (!l) return null;
    const p = Number(m[2]) / 100;
    return [{ name: "set_layer_opacity", args: { layer: l, opacity: m[3] === "opaque" ? p : 1 - p } }];
  }
  if ((m = t.match(/^(?:set )?(.+?) (?:opacity )?(?:to )?(\d+) ?%$/))) {
    const l = findLayer(m[1]);
    if (l) return [{ name: "set_layer_opacity", args: { layer: l, opacity: Number(m[2]) / 100 } }];
  }

  if ((m = t.match(/^(hide|remove|turn off|show|display|turn on|bring back)\s+(.+)$/))) {
    const visible = !/^(hide|remove|turn off)$/.test(m[1]);
    const layers = layerList(m[2]);
    if (layers) return layers.map((layer) => ({ name: "toggle_layer", args: { layer, visible } }));
    if (!visible) return null;
  }

  if ((m = t.match(/^(focus|zoom|go|fly|move|take me)( in)?( on| to| onto)?\s+(.+)$/))) {
    const id = findStructure(m[4], index);
    return id ? [{ name: "focus_structure", args: { structure: id } }] : null;
  }
  if ((m = t.match(/^(highlight|outline|mark)\s+(.+)$/))) {
    const id = findStructure(m[2], index);
    return id ? [{ name: "highlight_structure", args: { structure: id } }] : null;
  }
  if ((m = t.match(/^isolate\s+(.+)$/))) {
    const id = findStructure(m[1], index);
    return id ? [{ name: "isolate_structure", args: { structure: id } }] : null;
  }

  // views: the whole segment must be a view phrase
  if (/^(show (me )?)?(the )?(overview|whole model|everything)$|^overview$/.test(t)) return [{ name: "set_view", args: { view: "overview" } }];
  if ((m = t.match(/^(?:show (?:me )?|give me )?(?:the |a )?(\w+) view$|^(?:view|look|see it|look at it|show it|show me) from (?:the )?(\w+)$/))) {
    const word = m[1] ?? m[2];
    for (const [re, v] of VIEW_WORDS) if (re.test(word)) return [{ name: "set_view", args: { view: v } }];
  }
  return null;
}

/** Parse a whole utterance; "and" / "then" / commas split it into commands. */
export function parseCommands(text: string, structures: Structure[], index = structureIndex(structures)): Call[] | null {
  const t = norm(text);
  if (!t) return null;
  // questions other than the handled ones go to Q&A / the LLM
  const parts = t.split(/\s*(?:,|;|\bthen\b|\band then\b|\band\b(?= (?:show|hide|focus|zoom|go|fly|highlight|isolate|make|set|explode|separate|start|stop|place|remove|reset|put|assemble|turn|look|view)\b))\s*/);
  const calls: Call[] = [];
  for (const p of parts) {
    const c = parseOne(p.trim(), index);
    if (c === null) return null;
    calls.push(...c);
  }
  return calls.length ? calls : null;
}
