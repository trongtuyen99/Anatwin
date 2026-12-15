import { describe, expect, it } from "vitest";
import type { Structure } from "../pkg/types";
import { parseCommands } from "./patterns";
import { matchQa, type QaItem } from "./qa";

const S = (id: string, group: Structure["group"], en: string, aliases?: string[]): Structure =>
  ({ id, group, role: "context", name: { vi: "", en }, mesh: "", aliases }) as Structure;

const structures: Structure[] = [
  S("liver", "organ", "Liver", ["the liver"]),
  S("tumor_01", "tumor", "Lesion 1"),
  S("portal_vein", "vein", "Portal vein"),
  S("hepatic_veins", "vein", "Hepatic veins", ["right hepatic vein"]),
  S("ivc", "vein", "Inferior vena cava"),
  S("rib_r_09", "bone", "Right rib 9"),
  S("gallbladder", "context_organ", "Gallbladder"),
];
const parse = (t: string) => parseCommands(t, structures);

describe("parseCommands", () => {
  it("handles the demo sentence from the PRD", () => {
    expect(parse("Hide the ribs and focus on the hepatic veins.")).toEqual([
      { name: "toggle_layer", args: { layer: "bone", visible: false } },
      { name: "focus_structure", args: { structure: "hepatic_veins" } },
    ]);
  });

  it("parses opacity, views, explode and layout", () => {
    expect(parse("Make the liver 30% transparent")).toEqual([{ name: "set_layer_opacity", args: { layer: "liver", opacity: 0.7 } }]);
    expect(parse("View from the right")).toEqual([{ name: "set_view", args: { view: "right" } }]);
    expect(parse("Top view")).toEqual([{ name: "set_view", args: { view: "top" } }]);
    expect(parse("Explode halfway")).toEqual([{ name: "explode", args: { level: 0.5, group: "all" } }]);
    expect(parse("Separate the bones")).toEqual([{ name: "explode", args: { level: 1, group: "bone" } }]);
    expect(parse("Put it back together")).toEqual([{ name: "assemble", args: {} }]);
    expect(parse("Four views")).toEqual([{ name: "set_layout", args: { layout: "four_views" } }]);
    expect(parse("Reset view")).toEqual([{ name: "reset_camera", args: {} }]);
    expect(parse("Show the bones, make the liver 50% transparent and look at it from the top")).toEqual([
      { name: "toggle_layer", args: { layer: "bone", visible: true } },
      { name: "set_layer_opacity", args: { layer: "liver", opacity: 0.5 } },
      { name: "set_view", args: { view: "top" } },
    ]);
  });

  it("parses resection, needle and report commands", () => {
    expect(parse("Show the actual surgical plan")).toEqual([{ name: "start_resection", args: { plan: "actual_plan" } }]);
    expect(parse("Start resection")).toEqual([{ name: "start_resection", args: { plan: "suggested" } }]);
    expect(parse("How much liver is left?")).toEqual([{ name: "report_remnant", args: {} }]);
    expect(parse("Place the needle in the tumor")).toEqual([{ name: "place_needle", args: {} }]);
    expect(parse("How far is the tumor from the right hepatic vein?")).toEqual([
      { name: "report_distance", args: { from: "tumor_01", to: "hepatic_veins" } },
    ]);
    expect(parse("Zoom to the right 9th rib")).toEqual([{ name: "focus_structure", args: { structure: "rib_r_09" } }]);
  });

  it("returns null for anything it does not fully understand", () => {
    expect(parse("Is the tumor dangerous?")).toBeNull();
    expect(parse("Hide the ribs and tell me a joke")).toBeNull();
    expect(parse("Focus on the spleen")).toBeNull(); // not in this case
    expect(parse("Make the liver 50% transparent and tell me why from the top")).toBeNull();
  });
});

describe("matchQa", () => {
  const items: QaItem[] = [
    { questions: ["How much of my liver will be left?"], answer: { en: "About 95 %." }, focus: "liver" },
    { questions: ["Will my liver grow back?"], answer: { en: "Yes, it regrows." } },
  ];
  it("matches rephrased questions and rejects unrelated ones", () => {
    expect(matchQa("how much of the liver will be left", items)?.item.focus).toBe("liver");
    expect(matchQa("does the liver grow back", items)?.item.answer).toEqual({ en: "Yes, it regrows." });
    expect(matchQa("what is the weather today", items)).toBeNull();
  });
});
