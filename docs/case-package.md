# Case Package format

**What it is:** a folder that holds everything the viewer needs for one patient case, produced offline and loaded by drag-and-drop. All files share one frame: **RAS, millimetres**, taken from the reference CT. (DICOM uses LPS; convert before writing.) Nothing in the format is liver-specific: each structure declares a `group` and a `role`, and the app keys its behaviour off those.

```
case/
├── manifest.json                 required
├── volumes/ct_pv.nii.gz          int16 HU, reference image
├── labels/
│   ├── anatomy.nii.gz            uint8, one label per voxel (values listed in the manifest)
│   ├── planned_remnant.nii.gz    uint8, optional: liver kept by the real operation
│   └── territories/
│       ├── portal.nii.gz         uint16, portal branch id per liver voxel (0 = outside)
│       └── hepatic.nii.gz        uint16, hepatic branch id per liver voxel
├── distance/*.nii.gz             uint8, distance outside a structure, 0.1 mm steps, 255 = ≥ 25.5 mm
├── meshes/**/*.mz3               gzip MZ3 triangle meshes, RAS mm; the target organ must be watertight
├── vessels/*.graph.json          centreline trees
└── narrative/                    optional: summary.en.md, qa.json
```

Optional files switch features off gracefully: without `territories/` the resection shows volumes but not lost blood supply; without `distance/tumors.nii.gz` the needle coverage counts the tumor only.

## manifest.json (abridged)

```json
{
  "caseId": "crlm-ct-1001",
  "reference": "volumes/ct_pv.nii.gz",
  "labels": { "anatomy": { "file": "labels/anatomy.nii.gz", "values": { "1": "liver", "10": "tumor_01" } } },
  "structures": [
    { "id": "liver", "group": "organ", "role": "target", "name": { "en": "Liver" },
      "mesh": "meshes/liver.mz3", "label": { "file": "labels/anatomy.nii.gz", "value": 1 },
      "color": "#B45309", "centroid": [88.4, 5.9, -167.0], "volume_ml": 1750.8 },
    { "id": "hepatic_veins", "group": "vein", "role": "risk", "name": { "en": "Hepatic veins" },
      "mesh": "meshes/vessels/hepatic_veins.mz3", "graph": "vessels/hepatic_veins.graph.json",
      "distanceMap": "distance/hepatic_veins.nii.gz" }
  ],
  "metrics": { "plannedRemnant": { "label": { "file": "labels/planned_remnant.nii.gz", "value": 1 }, "volume_ml": 1663.2, "percent": 95.1 } },
  "thresholds": { "minRemnantPercent": 30, "resectionMargin_mm": 10, "ablationMargin_mm": 5, "heatSinkVesselRadius_mm": 1.5 }
}
```

- `group`: `organ`, `liver_segment`, `tumor`, `artery`, `vein`, `bone`, `context_organ`, `skin`.
- `role`: `target`, `target_part`, `lesion`, `risk` (distance warnings), `landmark`, `context`.

## Vessel graph

```json
{ "vessel": "portal_vein", "flow": "towards_leaves",
  "nodes": [ { "id": 0, "p": [46.5, 20.8, -182.3], "r": 4.7 } ],
  "branches": [ { "id": 1, "parent": null, "nodes": [0, 1, 2], "meanRadius_mm": 5.3 } ] }
```

`p` is RAS mm, `r` the radius in mm. Branch ids start at 1 and match the values in `territories/*.nii.gz`. `flow` is `towards_leaves` for inflow (portal vein) and `towards_root` for drainage (hepatic veins). A tree may have several roots when the vessel label has gaps.

## Why MZ3 and NIfTI

Both are simple binary formats that load with a few lines of code (see [`app/src/pkg/formats.ts`](../app/src/pkg/formats.ts)) and that NiiVue and Surf Ice read directly. Gzip is enough: the package is opened from disk, so heavier mesh compression would only cost CPU and risk breaking the watertight organ mesh.
