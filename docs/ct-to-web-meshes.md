# How do I turn a CT scan and its DICOM SEG labels into meshes a browser can render and cut?

**Short answer:** rasterize the DICOM SEG onto the CT's NIfTI grid yourself (watch the LPS/RAS flip), merge expert and AI labels with a fixed priority, then run smoothed marching cubes per structure, decimate to a triangle budget and fail the build if the organ mesh is not watertight. In Anatwin this takes ~2.5 minutes on a laptop and produces a 42 MB package.

Script: [`scripts/build_case.py`](../scripts/build_case.py). Output format: [case-package.md](case-package.md).

## Inputs

| Input | What it gives | Used for |
|---|---|---|
| CT, portal venous phase (NIfTI) | the image | slices, coordinate frame |
| Dataset DICOM SEG ([Colorectal-Liver-Metastases](https://doi.org/10.7937/QXK2-QG03), TCIA) | expert liver, tumors, hepatic and portal veins, **liver remnant of the real operation** | everything inside the liver |
| [MONAI VISTA3D](https://github.com/Project-MONAI/model-zoo/tree/dev/models/vista3d) labels on the same grid | 100+ classes: ribs, vertebrae, organs, IVC, aorta | context around the liver |

## Steps and the pitfalls in each

1. **DICOM SEG → mask on the CT grid.** Each SEG frame has its own `ImagePositionPatient`. Compute every pixel's patient position, flip LPS → RAS (x and y change sign), and map it into the NIfTI voxel grid with the inverse affine. The script refuses to continue if frames are more than 0.25 voxel off the grid; that would mean you need resampling, not indexing. Sanity check: the SEG liver and the VISTA3D liver agree with Dice 0.97.
2. **Merge label sources.** One voxel gets one label in `anatomy.nii.gz`, painted in priority order: tumor > liver vessels > liver > large vessels > bones > other organs. Overlapping labels that must stay separate (the planned remnant overlaps the liver) go to their own file.
3. **Reorient and crop.** Everything is reoriented to RAS+ and cropped to the body (threshold −400 HU, open, keep the largest component, fill holes per slice). The table is blanked to −1024 HU.
4. **Meshes.** Per structure: largest components, Gaussian blur (σ 0.4–1.5 mm by structure type), marching cubes at 0.5, convert to RAS mm, quadric decimation ([fast-simplification](https://github.com/pyvista/fast-simplification)) to a budget, then Taubin smoothing. Budgets: 150 k triangles for the liver and vessels, 20 k for bones and organs. The result is 51 structures, 1.29 M triangles in total.
5. **Watertight check.** Cutting in the browser needs a closed 2-manifold liver. [manifold3d](https://github.com/elalish/manifold) reports `NoError` and genus 0 for the liver; the script stops if the liver mesh is not watertight. (Six organ meshes are not watertight after decimation. That is fine: they are only drawn.)
6. **Vessel trees.** Resample the vessel mask to 0.7 mm isotropic, skeletonize, build a 26-neighbour graph, pick a root per component (portal vein: the thickest end outside the liver; hepatic veins: the point closest to the IVC), prune end branches shorter than max(4 mm, 1.5 × the local radius), split into branches at junctions. Radius comes from the distance transform. Portal vein: 17 branches; hepatic veins: 84 branches.
7. **Territories.** Each liver voxel gets the id of the nearest centreline branch (a Voronoi partition via `distance_transform_edt(return_indices=True)`). This is what lets the browser show "this part of the remnant loses its blood supply" when a branch is cut. It is a geometric approximation, not a perfusion model.
8. **Distance maps.** Euclidean distance outside each risk structure, stored as uint8 in 0.1 mm steps (capped at 25.5 mm). Small, and enough for margin and needle checks.

## Numbers for case CRLM-CT-1001

| | |
|---|---|
| Build time | ~145 s (CPU) |
| Package size | 42 MB (CT 24 MB, meshes 12 MB, maps and labels 7 MB) |
| Liver | 1,751 ml, one tumor of 1.1 ml (16 × 15 × 12 mm) |
| Real operation | keeps 1,663 ml (95.1 %), removes 88 ml |

## Run it

```bash
uv sync
uv run python scripts/build_case.py --ct <ct.nii.gz> --vista <vista3d.nii.gz> --seg <seg.dcm> --out cases/<name>
```

## What I would do differently

- Clean the vessel trees by hand in 3D Slicer before the skeleton step. Automatic trees break where a vessel label has a gap (the hepatic tree here came out as 2 roots).
- Add Couinaud segments (TotalSegmentator `liver_segments`); the package format already has a slot for them.
