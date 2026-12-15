# Anatwin: a browser-based 3D liver digital twin from one CT scan

Anatwin turns one contrast-enhanced abdominal CT into an interactive 3D model of the liver, its tumor and its vessels. In the browser you can cut the liver along a curved surface and watch the remaining (and still perfused) liver update live, place a virtual ablation needle that is checked against ribs, organs and vessels, explode the anatomy apart, and drive everything by voice (Gemini Live) or hand gestures (MediaPipe).

> **Technology demo built on public research data. Not a medical device. Not for diagnosis or treatment planning.**

![Anatwin: CT-based 3D liver model, exploded view](docs/assets/hero.gif)

<!-- Demo video: add the YouTube/LinkedIn link here once published -->

## What it does

| | |
|---|---|
| ![Curved virtual resection](docs/assets/resection.jpg) | **Virtual resection.** Drag a flat or curved cut. Remaining liver, *functional* remnant (territories that keep their blood supply and drainage), margin to the tumor and cut vessel branches update in 22–46 ms. Commit the cut with a mesh boolean and compare it with the real operation. [How it works](docs/virtual-resection.md) |
| ![Ablation needle planning](docs/assets/needle.jpg) | **Ablation needle.** Entry snaps to the skin, the path is checked against bones, organs and vessels, the ellipsoid zone shows tumor + margin coverage, and large vessels near the zone raise a heat-sink warning. Clear skin windows and a suggested entry are computed for you. [How it works](docs/ablation-needle.md) |
| ![CT slices synced with the 3D view](docs/assets/slices.jpg) | **CT slices next to the model.** Axial, coronal and sagittal slices (NiiVue) with the label overlay; a click in 3D moves all three slices, a click on a slice marks the point in 3D. |
| ![Voice and text assistant](docs/assets/assistant.jpg) | **Voice and text.** Hold Space and say "Hide the ribs and focus on the hepatic veins" or ask "How much of my liver will be left?". Fixed commands and prepared answers work offline; the rest goes to Gemini with function calling. [How it works](docs/gemini-live-voice-control.md) |
| ![Exploded view](docs/assets/explode.jpg) | **Exploded view.** Ribs fan out, organs slide away, vessel trees lift, a margin shell pulses around the tumor. Click a piece to isolate it. |

Hand gestures (two fists to unlock, pinch to rotate, two-hand pinch to zoom) are an early prototype. [What worked and what did not](docs/hand-gestures.md).

## Results on the demo case

Case CRLM-CT-1001: liver 1,751 ml, one 1.1 ml tumor (16 × 15 × 12 mm) at least 15 mm under the liver surface.

| Cut | Liver removed | Liver remaining |
|---|---|---|
| Best flat plane (10 mm margin) | 770 ml | 56.0 % |
| Best curved surface, suggested automatically | 103 ml | 94.1 % |
| The real operation (dataset label) | 88 ml | 95.1 % |

Performance on an RTX A5000 laptop, Chrome, 1920 × 1080:

| | |
|---|---|
| Load the 42 MB case package | 3.8 s |
| 3D view, all 51 structures (1.29 M triangles) | 60 FPS (vsync); 730–890 FPS uncapped |
| Resection volume update while dragging | 22–46 ms |
| Mesh boolean when committing the cut | ~1.4 s |
| Needle path, coverage and heat-sink check | ~30 ms |
| Voice: tool call after you stop talking | ~0.4 s |

## How it works

```mermaid
flowchart LR
  CT[CT + DICOM SEG + VISTA3D labels] --> P[build_case.py<br/>labels, meshes, vessel trees,<br/>territories, distance maps]
  P --> PKG[(Case Package<br/>NIfTI + MZ3 + JSON)]
  PKG --> APP[Web app<br/>Three.js + NiiVue]
  APP --- W[Web Workers<br/>volume counts, MediaPipe]
  APP --- M[manifold-3d WASM<br/>mesh boolean]
  APP <--> S[local server<br/>Gemini proxy, Live tokens] <--> G[Gemini Live / generateContent]
```

All segmentation happens offline; the browser only renders and computes. Guides, each answering one question:

- [How do I turn a CT scan and its DICOM SEG labels into meshes a browser can render and cut?](docs/ct-to-web-meshes.md)
- [How do you show the remaining liver volume in real time while the user drags a cut?](docs/virtual-resection.md)
- [How do you check a virtual ablation needle against the anatomy in the browser?](docs/ablation-needle.md)
- [How do I add push-to-talk voice control to a web app with Gemini Live, without exposing the API key?](docs/gemini-live-voice-control.md)
- [How do I run MediaPipe hand gestures next to a WebGL scene without hurting the frame rate?](docs/hand-gestures.md)
- [Case Package format](docs/case-package.md)

## Quick start

Requirements: Node.js ≥ 22 and Chrome or Edge with WebGL2 (a discrete GPU is recommended). For the pipeline, Python ≥ 3.14 with [uv](https://docs.astral.sh/uv/).

### 1. Get a case package

**Prebuilt:** download `crlm-ct-1001.zip` from the [Releases](../../releases) page and unzip it into `cases/` (so that `cases/crlm-ct-1001/manifest.json` exists).

**Or build it yourself** from case `CRLM-CT-1001` of [Colorectal-Liver-Metastases](https://doi.org/10.7937/QXK2-QG03) (TCIA, CC BY 4.0):

```
data/CRLM-CT-1001/
├── images/1001.nii.gz          CT, portal venous phase, as NIfTI
└── segmentations/
    ├── 1001.dcm                the dataset's DICOM SEG
    └── 1001.nii.gz             MONAI VISTA3D "everything" labels on the CT grid
```

```bash
uv sync
uv run python scripts/build_case.py \
  --ct data/CRLM-CT-1001/images/1001.nii.gz \
  --vista data/CRLM-CT-1001/segmentations/1001.nii.gz \
  --seg data/CRLM-CT-1001/segmentations/1001.dcm \
  --out cases/crlm-ct-1001 --overwrite        # ~2.5 min, 42 MB
uv run python scripts/build_narrative.py --case cases/crlm-ct-1001   # optional, needs a Gemini key
```

The VISTA3D labels come from running the [MONAI VISTA3D bundle](https://github.com/Project-MONAI/model-zoo/tree/dev/models/vista3d) on the CT.

### 2. Run the app

```bash
cd app
npm install
npm run fetch-models   # MediaPipe gesture model, 8 MB
npm run dev
```

Open http://localhost:5173 and click **Open demo case**.

For voice and free-form questions, put a Gemini API key in `.env` at the repository root (`GEMINI_API_KEY = …`). Only the local dev/preview server reads it; the browser gets single-use tokens. Without a key, everything else works, including fixed voice commands through Chrome's speech recognition.

## Controls

| Input | Action |
|---|---|
| Drag / right-drag / wheel | Rotate / pan / zoom |
| Click | Select a structure (slices follow in 4-view mode) |
| `M` / `X` / `R` / `Esc` | 4 views / explode / reset camera / clear selection |
| Hold `Space`, or type in the bottom bar | Talk or type to the assistant |
| Resection: `T` / `E`, `[` / `]` | Move / tilt the cut, nudge 2 mm |
| Needle: drag the handles, Shift+click the skin | Move the tip or the entry |
| Slices: click, Shift+drag, right-drag | Cursor, measure, window/level |

## Limitations

- One case, one public dataset. Liver, tumor and liver vessels are expert labels; bones, organs and the IVC are AI labels (VISTA3D) and were not reviewed.
- Supply territories are nearest-branch regions, not a perfusion simulation. The ablation zone is a fixed ellipsoid.
- No Couinaud segments yet. The prepared Q&A was written by Gemini from the case numbers and was not reviewed by a clinician; every answer shows its source.
- The voice assistant needs internet; the case data sent to Gemini is public.

## Development

```bash
cd app && npm run typecheck && npm test && npm run build
uv run --with playwright python tools/capture_media.py   # screenshots, GIF and clips (needs npm run dev)
```

```
scripts/       offline pipeline: build_case.py, build_narrative.py
app/server/    local Gemini proxy and Live token endpoint
app/src/       pkg (formats, loading) · scene (viewer, widgets, MPR, explode) · resection · ablation · gesture · assistant
docs/          guides and the package format
tools/         media capture
```

## Credits

- Imaging and expert labels: Simpson et al., *Preoperative CT and Survival Data for Patients Undergoing Resection of Colorectal Liver Metastases* (Colorectal-Liver-Metastases, Version 2), The Cancer Imaging Archive, https://doi.org/10.7937/QXK2-QG03, CC BY 4.0.
- Automatic segmentation: [MONAI VISTA3D](https://github.com/Project-MONAI/model-zoo/tree/dev/models/vista3d).
- Libraries: [Three.js](https://threejs.org), [NiiVue](https://github.com/niivue/niivue), [manifold-3d](https://github.com/elalish/manifold), [MediaPipe](https://ai.google.dev/edge/mediapipe), [Gemini API](https://ai.google.dev).

## Author

Built by **Tuyen Dam**, AI engineer working on medical imaging, 3D and LLM agents. Questions, ideas or collaboration: [LinkedIn](https://www.linkedin.com/in/tuy%C3%AAn-%C4%91%C3%A0m-tr%E1%BB%8Dng-b8007a183/).

## License

Code: [MIT](LICENSE). Data and models keep their own licences (see Credits).
