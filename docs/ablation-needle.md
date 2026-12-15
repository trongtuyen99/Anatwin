# How do you check a virtual ablation needle against the anatomy in the browser?

**Short answer:** treat the needle as a segment and sample it every 0.5 mm in two precomputed volumes: a label map (what does it pass through?) and per-vessel distance maps (how close does it get?). Treat the ablation zone as an ellipsoid and test the tumor-plus-margin voxels against it. All checks run on the main thread in ~30 ms, so they update while the needle is dragged.

Code: [`app/src/ablation/ablation.ts`](../app/src/ablation/ablation.ts), tests in [`ablation.test.ts`](../app/src/ablation/ablation.test.ts).

![Needle, ablation zone and checks](assets/needle.jpg)

## The checks

| Question | Data | Method |
|---|---|---|
| Does the path cross bone or another organ? | `anatomy.nii.gz` (uint8 labels) | sample every 0.5 mm, look up the label |
| How close is it to the portal vein, hepatic veins, IVC? | `distance/*.nii.gz` (uint8, 0.1 mm steps) | min of the samples |
| Is the tumor plus a 5 mm margin inside the zone? | `distance/tumors.nii.gz` ≤ 5 mm → target voxels | count voxels with `‖M⁻¹p‖ ≤ 1` (unit-sphere frame of the ellipsoid) |
| Will a large vessel carry heat away? | vessel tree nodes with radius | nodes with r ≥ 1.5 mm inside the zone or within 5 mm of it |
| Where can the needle enter? | skin mesh + label map | for each skin vertex, march to the target; keep it if nothing blocking is crossed |

Distances are colour-coded: ≥ 5 mm safe, 2–5 mm close, < 2 mm or crossing danger.

"Blocking" means any bone, any other organ (lungs, gallbladder, bowel, kidney, spleen, heart…), the aorta and the IVC. Back-facing skin is skipped because the patient lies on their back.

## Suggesting an entry point

Among the clear skin windows, pick the path that stays furthest from the risk vessels (in 0.5 mm steps, capped at 5 mm), then the shortest. On case CRLM-CT-1001 it proposes an 81 mm anterior path, 5.0 mm from the portal vein and 5.5 mm from the hepatic veins. A 40 × 30 mm zone covers 100 % of tumor + margin; a 30 × 20 mm zone covers 84.6 %, and the uncovered shell blinks red.

## Why voxels and not mesh ray casts

- One label lookup answers "what am I inside?" without ray parity tricks on 50 meshes.
- The distance maps already encode the vessel wall, so there is no point-to-mesh search per frame.
- The maps are 1 byte per voxel and load once (~5 MB compressed for four maps).

Mesh vertices are still used for the "nearest structures" list, where a few millimetres of error do not matter.

## Limits

The suggestion ignores how close the path runs to bone; on this case the proposed path passes 1.6 mm from the costal cartilage. The zone is a fixed ellipsoid centred on the tip; heat-sink warnings are qualitative. Labels outside the liver come from an AI model.
