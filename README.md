# Anatwin

Anatwin turns one contrast-enhanced abdominal CT into an interactive 3D digital twin of the liver, its tumors and vessels. In the browser you can explore the model, try a virtual liver resection, place a virtual ablation needle, and control the view with hand gestures.

> **Technology demo. Not for diagnosis or surgical planning.**


## How it works

```
CT + labels ──► scripts/build_case.py ──► Case Package ──► app/ (web viewer)
   (offline, Python)                     (folder of files)    (Vite + Three.js + NiiVue)
```

- **Offline pipeline** (`scripts/build_case.py`): merges the dataset's expert labels with VISTA3D segmentations. It writes a Case Package: the CT, label maps, distance maps, vessel centreline trees, supply/drainage territories, meshes and `manifest.json`. All files share one RAS (mm) frame. The format is specified in PRD section 5.
- **Web app** (`app/`): loads a Case Package from a dropped folder or the bundled demo case. Segmentation runs offline only; the app itself contains no segmentation model.

## Features

| PRD | Feature |
|---|---|
| F1 | Glass liver, hologram bones and skin, reveal sweep, per-layer opacity, view presets |
| F2 | 4-view layout: axial, coronal and sagittal CT slices (NiiVue) next to the 3D view. Label overlay, shared cursor, measuring, window presets |
| F3 | Virtual resection with a flat or curved (3 × 3 handle) surface. Live remnant %, functional remnant % (supply/drainage territories), margin, cut branches. Cut suggestion, comparison with the real surgical plan, committed cut with a mesh boolean |
| F4 | Ablation needle: entry on the skin, tip in the tumor. Path check against bones, organs and vessels; distance to risk vessels; clear skin windows and entry suggestion; ellipsoid zone with coverage of tumor + margin; heat-sink warnings |
| F6 | Case metrics card |
| F7 | Exploded view in staged waves, per-group explode, isolate a piece |
| F9, F12 | Assistant: hold Space to talk (Gemini Live, spoken answers) or type. Fixed command patterns and prepared answers work offline; other requests go to Gemini with function calling on the same 17 app commands |
| F11 | Hand-control spike (MediaPipe): two fists to lock/unlock, pinch to rotate, two-hand pinch to zoom |

Not built yet: Couinaud segments (F5), Patient Mode (F8, F10).

## Requirements

- Python ≥ 3.14 with [uv](https://docs.astral.sh/uv/), for the pipeline
- Node.js ≥ 22, for the web app
- Chrome or Edge with WebGL2. A discrete GPU is recommended. A webcam is needed for hand control, a microphone for voice.
- Optional: a Gemini API key for voice and free-form questions. Put it in `.env` at the repository root:
  ```
  GEMINI_API_KEY = your-key
  ```
  `.env` is git-ignored. Only the local dev/preview server reads it; the browser gets single-use Live tokens and never sees the key. Case data (public) is sent to Google.

## Quick start

### 1. Get the data

The demo case is `CRLM-CT-1001` from the [Colorectal-Liver-Metastases](https://doi.org/10.7937/QXK2-QG03) collection (TCIA, CC BY 4.0). Place the files like this:

```
data/CRLM-CT-1001/
├── images/1001.nii.gz          # CT (portal venous phase), NIfTI
└── segmentations/
    ├── 1001.dcm                # dataset DICOM SEG: liver, remnant, hepatic/portal veins, tumors
    └── 1001.nii.gz             # MONAI VISTA3D "everything" labels on the CT grid
```

`data/` and `cases/` are git-ignored, because they hold patient imaging and can be rebuilt.

### 2. Build the Case Package

```bash
uv sync
uv run python scripts/build_case.py \
  --ct data/CRLM-CT-1001/images/1001.nii.gz \
  --vista data/CRLM-CT-1001/segmentations/1001.nii.gz \
  --seg data/CRLM-CT-1001/segmentations/1001.dcm \
  --out cases/crlm-ct-1001 --overwrite
```

This takes about 2–3 minutes and writes about 42 MB to `cases/crlm-ct-1001/`.

Optionally write the patient summary and prepared Q&A with Gemini (needs the key; run it again after every `build_case.py`, which recreates the folder):

```bash
uv run python scripts/build_narrative.py --case cases/crlm-ct-1001
```

The texts are AI-generated and not reviewed; the app labels every answer with its source.

### 3. Run the app

```bash
cd app
npm install
npm run fetch-models   # MediaPipe gesture model (8 MB) into public/models
npm run dev
```

Open http://localhost:5173 and click **Open demo case**, or drop a Case Package folder onto the page. `?case=<url>` opens a package directly.

`npm run build` writes a static site to `app/dist/`. It includes the demo case, the MediaPipe WASM and the model, so everything except the Gemini assistant runs offline. Serve it with `npm run preview`, which also provides the `/api/*` assistant endpoints; a plain static file server works without the assistant.

## Controls

| Where | Input | Action |
|---|---|---|
| 3D view | Drag / right-drag / wheel | Rotate / pan / zoom |
| | Click | Select a structure. In 4-view mode, the slices jump to the click |
| | `R` | Reset camera |
| | `M` | Toggle the 4-view layout |
| | `X` | Explode / assemble |
| | `Esc` | Clear selection and isolation |
| Resection | `T` / `E` | Move / tilt the cut surface |
| | `[` / `]` | Nudge the surface by 2 mm |
| Needle | Drag the cyan or white handle | Move the entry (snaps to the skin) or the tip |
| | Shift+click the skin | Put the entry there |
| Assistant | Hold `Space` (or the mic button) | Talk; release to send |
| | Type in the bottom bar + `Enter` | Command or question, e.g. "Hide the ribs and focus on the hepatic veins", "How much of my liver will be left?" |
| Slices | Click | Move the cursor |
| | Shift+drag | Measure |
| | Right-drag / middle-drag | Window/level / pan |

Assistant URL options: `?voice=webspeech` uses Chrome's Web Speech API instead of Gemini Live, `?voiceDebug` logs the Live messages. `ANATWIN_TEXT_MODEL` and `ANATWIN_LIVE_MODEL` override the models (defaults `gemini-4-hydrogen`, `gemini-4-live`).

Hand control is enabled from the left panel. Hold two fists for 1 s to start or stop. URL options: `?handDelegate=GPU` tries the GPU delegate (CPU is the default), and `?handRes=1280` captures 720p instead of 960×540.

## Development

```bash
cd app
npm run typecheck
npm test          # vitest: gestures, needle planning, command patterns, Q&A matching, distances
npm run build
```

Layout:

```
scripts/build_case.py      offline pipeline (Python)
scripts/build_narrative.py patient summary and Q&A with Gemini
app/server/gemini.ts       local Gemini proxy and Live token endpoint (dev/preview server)
app/src/pkg/               Case Package types, loaders (MZ3, NIfTI)
app/src/scene/             Three.js viewer, materials, cut and needle widgets, explode, MPR (NiiVue)
app/src/resection/         F3: cut surface math, volume worker, vessel-tree checks, mesh boolean
app/src/ablation/          F4: needle path, coverage, heat sink, entry windows; panel
app/src/gesture/           F11: MediaPipe worker, gesture engine, overlay
app/src/assistant/         F9/F12: command layer, patterns, Q&A, Gemini text and Live voice, voice bar
docs/PRD.md                product requirements
```

## Data and licences

- Imaging and expert labels: Simpson et al., *Colorectal-Liver-Metastases* (Version 2), The Cancer Imaging Archive, https://doi.org/10.7937/QXK2-QG03, CC BY 4.0.
- Automatic segmentation: MONAI VISTA3D.
- Hand tracking: MediaPipe Gesture Recognizer (Apache-2.0).
- Assistant: Google Gemini API (cloud).
- Code: Apache License 2.0, see [LICENSE](LICENSE).
