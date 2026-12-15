# How do you show the remaining liver volume in real time while the user drags a cut?

**Short answer:** don't cut meshes while dragging. Keep the liver as voxels in a Web Worker, define the cut as an implicit surface `f(p) = 0`, and on every change count the voxels with `f(p) > 0`. The same `f` runs in the fragment shader to colour the removed side, in the vessel-tree check, and finally in one mesh boolean when the user commits. On 2.2 M liver voxels an update takes 22–46 ms.

Code: [`app/src/resection/`](../app/src/resection/).

![Curved cut around the tumor](assets/resection.jpg)

## One function, four users

The cut surface is a height field over a movable plane: `z = h(u, v)`, biquadratic interpolation through 3 × 3 control heights, flat outside the grid. With all heights at 0 it is a plane. `f(p) = z_local(p) − h(u, v)` is evaluated in four places:

| Where | What it does | Cost |
|---|---|---|
| Fragment shader | tints the removed side red, the remnant teal, draws the cut line | per pixel |
| Volume worker | counts liver voxels on each side → % remaining | 22–46 ms per update |
| Vessel trees | finds branches the surface crosses inside the liver | one pass over ~950 centreline nodes |
| Mesh boolean ([manifold-3d](https://github.com/elalish/manifold), WASM) | commit: a closed cutter solid built from `f`, `liver ∩ cutter` and `liver − cutter` | ~1.4 s, once |

Keeping one definition means the number on screen, the colour on screen and the final cut always agree.

## "Functional" remnant, not just volume

Volume alone hides a real problem: a cut can leave liver behind that has lost its blood supply or drainage. Each liver voxel carries the id of its nearest portal-vein branch and hepatic-vein branch (see [ct-to-web-meshes.md](ct-to-web-meshes.md)). When the surface crosses a branch inside the liver, its downstream branches are marked lost, and remnant voxels in their territories are subtracted. The shader samples the same territory volumes as 3D textures and stripes those regions purple.

## A flat cut is the wrong tool for a deep tumor

The starting cut is found by search: ~400 plane directions, each placed 12 mm beyond the tumor, scored by functional liver kept. For curved mode the 5 best directions are bent into bowls of several depths and widths (150 candidates). On case CRLM-CT-1001:

| Cut | Liver removed | Liver remaining | Functional remnant |
|---|---|---|---|
| Best flat plane | 770 ml | 56.0 % | 53.1 % |
| Best curved surface (3 × 3) | 103 ml | 94.1 % | 81.1 % |
| Real operation (dataset label) | 88 ml | 95.1 % | n/a |

The tumor sits at least 15 mm under the liver surface. Any plane that keeps a 10 mm margin has to slice off a large wedge; a bowl around the tumor comes within 15 ml of what the surgeons actually did.

## Pitfalls

- **Rate-limit the worker, don't queue it.** While one count is running, keep only the latest pending request. Otherwise dragging fast builds a backlog and the number lags behind the hand.
- **Shade in object space.** After the boolean, the removed piece is lifted out of the liver. Colouring by world position would recolour it as it moves; colouring by its own (object-space) position keeps it red.
- **Tag the new faces from the boolean, don't guess them.** manifold-3d keeps the origin of every triangle (`runOriginalID`), so the cut faces and the rim are known exactly. Guessing by "distance to the surface < ε" lit up liver faces that happened to be parallel to the cut.
- **Clip the plane to the organ.** The surface is unbounded; a vessel crossing it outside the liver is not cut. Check the crossing point against the liver mask.

## Limits

Territories are nearest-branch Voronoi cells, not perfusion. A branch that leaves and re-enters the remnant is treated as cut once. Margins on a curved surface use the first-order distance `f / |∇f|`, which is approximate where the surface bends sharply.
