"""Write the patient summary and prepared Q&A of a Case Package with Gemini (PRD F9).

Run after scripts/build_case.py (which recreates the package from scratch).
Writes narrative/summary.en.md and narrative/qa.json and adds a `narrative`
entry to manifest.json. The texts are AI-generated; the app labels them so.

Usage
  uv run python scripts/build_narrative.py --case cases/crlm-ct-1001
The key is read from GEMINI_API_KEY or from .env in the repository root.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import nibabel as nib
import numpy as np

MODEL = os.environ.get("ANATWIN_TEXT_MODEL", "gemini-4-hydrogen")
API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
ROOT = Path(__file__).resolve().parent.parent


def api_key() -> str:
    if os.environ.get("GEMINI_API_KEY"):
        return os.environ["GEMINI_API_KEY"]
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            m = re.match(r"^\s*(?:export\s+)?GEMINI_API_KEY\s*=\s*(.*?)\s*$", line)
            if m:
                return m.group(1).strip("\"'")
    raise SystemExit("GEMINI_API_KEY not set (environment or .env)")


def tumor_vessel_distances(case: Path, manifest: dict) -> dict[str, dict[str, float]]:
    """Min distance (mm) from each tumor to each distance-mapped vessel, read from the maps."""
    anat_file = manifest.get("labels", {}).get("anatomy", {}).get("file")
    if not anat_file:
        return {}
    anat = np.asarray(nib.load(str(case / anat_file)).dataobj)
    out: dict[str, dict[str, float]] = {}
    maps = {s["name"]["en"]: s["distanceMap"] for s in manifest["structures"] if s.get("distanceMap")}
    loaded = {name: np.asarray(nib.load(str(case / f)).dataobj) for name, f in maps.items()}
    for s in manifest["structures"]:
        if s["group"] != "tumor" or "label" not in s:
            continue
        mask = anat == s["label"]["value"]
        if not mask.any():
            continue
        row = {}
        for name, d in loaded.items():
            v = int(d[mask].min())
            row[name] = 25.5 if v >= 255 else round(v / 10, 1)  # maps are capped at 25.5 mm
        out[s["id"]] = row
    return out


def facts(case: Path, manifest: dict) -> str:
    met = manifest.get("metrics", {})
    lines = [f"Case: {manifest['title']['en']} ({manifest['caseId']})",
             f"Liver volume: {met.get('liver_volume_ml')} ml"]
    for t in met.get("tumors", []):
        seg = ", ".join(t["segments"]) if t.get("segments") else "segment not determined"
        lines.append(f"Tumor {t['id']}: {t['volume_ml']} ml, {' x '.join(str(x) for x in t['maxDiameter_mm'])} mm, {seg}")
    plan = met.get("plannedRemnant")
    if plan:
        lines.append(f"Actual surgical plan: {plan['volume_ml']} ml of liver kept ({plan['percent']} % of the liver without tumors), "
                     f"{plan.get('resected_ml')} ml removed")
    for tid, row in tumor_vessel_distances(case, manifest).items():
        lines.append(f"Distances from {tid} to vessels (mm, 25.5 means 25.5 or more): " + ", ".join(f"{k} {v}" for k, v in row.items()))
    th = manifest["thresholds"]
    lines.append(f"App thresholds: minimum remnant {th['minRemnantPercent']} %, resection margin {th['resectionMargin_mm']} mm, "
                 f"ablation margin {th['ablationMargin_mm']} mm")
    lines.append(f"Data source: {manifest.get('attribution', {}).get('dataset', 'public dataset')}")
    return "\n".join(lines)


def generate(key: str, prompt: str, schema: dict) -> dict:
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": schema,
                             "thinkingConfig": {"thinkingLevel": "medium"}},
    }
    req = urllib.request.Request(API.format(model=MODEL), data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503) and attempt < 3:
                time.sleep(5 * 2 ** attempt)  # model busy: back off and retry
                continue
            raise SystemExit(f"Gemini error {e.code}: {e.read().decode()[:500]}")
    parts = data["candidates"][0]["content"]["parts"]
    return json.loads("".join(p.get("text", "") for p in parts if not p.get("thought")))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--case", required=True, type=Path)
    ap.add_argument("--questions", type=int, default=12)
    args = ap.parse_args()
    case = args.case
    manifest = json.loads((case / "manifest.json").read_text())
    ids = [s["id"] for s in manifest["structures"]]
    schema = {
        "type": "object",
        "properties": {
            "summary": {"type": "string", "description": "Markdown, 150 to 250 words"},
            "qa": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "questions": {"type": "array", "items": {"type": "string"}, "description": "3 to 5 phrasings of the same question"},
                        "answer": {"type": "string"},
                        "focus": {"type": "string", "enum": ids},
                        "highlight": {"type": "array", "items": {"type": "string", "enum": [*ids, "plannedRemnant"]}},
                    },
                    "required": ["questions", "answer", "focus"],
                },
            },
        },
        "required": ["summary", "qa"],
    }
    prompt = f"""You write patient-facing text for Anatwin, a technology demo that shows a patient's liver as a 3D model.
Write in plain, warm English for a patient with no medical training. Use only the facts below; do not invent findings,
segments, staging, prognosis or treatment advice. Where useful, say the care team can explain more.
State clearly that this is a technology demo, not medical advice. Round numbers sensibly.

Facts:
{facts(case, manifest)}

Write:
1. summary: what the model shows (liver, one tumor, the veins around it), the size of the tumor compared with a familiar
   object, and what the planned surgery keeps. Markdown, 150 to 250 words, no headings above level 2.
2. qa: {args.questions} questions a patient would ask while looking at the model (for example how much liver is left,
   whether the liver grows back, how big the tumor is, how close it is to the veins, what the colours mean, what the
   needle option is), each with an answer of one to three sentences. focus is the structure the camera should show;
   highlight lists structures to outline, and may include "plannedRemnant" to show the liver kept by the plan.
"""
    out = generate(api_key(), prompt, schema)
    nar = case / "narrative"
    nar.mkdir(exist_ok=True)
    (nar / "summary.en.md").write_text(out["summary"].strip() + "\n")
    qa = [{"questions": q["questions"], "answer": {"en": q["answer"]}, "focus": q["focus"], "highlight": q.get("highlight", [])}
          for q in out["qa"]]
    (nar / "qa.json").write_text(json.dumps(qa, ensure_ascii=False, indent=2))
    manifest["narrative"] = {"summary": {"en": "narrative/summary.en.md"}, "qa": "narrative/qa.json", "generatedBy": MODEL}
    (case / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(f"wrote {nar}/summary.en.md and {len(qa)} Q&A entries with {MODEL}", file=sys.stderr)


if __name__ == "__main__":
    main()
