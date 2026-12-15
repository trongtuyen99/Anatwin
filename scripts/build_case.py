"""Build an Anatwin Case Package (docs/case-package.md) from one CRLM case.

Inputs
  --ct      CT portal-venous NIfTI (HU)
  --vista   VISTA3D "everything" label map on the same grid as --ct
  --seg     DICOM SEG from the TCIA Colorectal-Liver-Metastases dataset
            (segments: Liver, Liver Remnant, Hepatic, Portal, Tumor_n)

Source priority: the dataset SEG is used for liver, remnant, hepatic veins,
portal vein and tumors (expert labels). VISTA3D provides everything else
(IVC, aorta, bones, neighbouring organs) and extends the portal vein outside
the liver (portal + splenic vein).

All outputs are on one grid, reoriented to RAS+ and cropped to the body.
Mesh vertices are RAS world coordinates in mm.

Usage
  uv run python scripts/build_case.py \
      --ct data/CRLM-CT-1001/images/1001.nii.gz \
      --vista data/CRLM-CT-1001/segmentations/1001.nii.gz \
      --seg data/CRLM-CT-1001/segmentations/1001.dcm \
      --out cases/crlm-ct-1001
"""

from __future__ import annotations

import argparse
import gzip
import json
import shutil
import struct
import time
from dataclasses import dataclass, field
from pathlib import Path

import fast_simplification
import nibabel as nib
import numpy as np
import pydicom
import trimesh
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from skimage.measure import marching_cubes
from skimage.morphology import skeletonize

# --------------------------------------------------------------------------
# VISTA3D label ids (MONAI model-zoo vista3d metadata.json)
# --------------------------------------------------------------------------
V = {
    "liver": 1, "spleen": 3, "pancreas": 4, "kidney_r": 5, "aorta": 6, "ivc": 7,
    "adrenal_r": 8, "adrenal_l": 9, "gallbladder": 10, "esophagus": 11,
    "stomach": 12, "duodenum": 13, "kidney_l": 14, "portal_splenic_vein": 17,
    "small_bowel": 19, "lung_upper_l": 28, "lung_lower_l": 29,
    "lung_upper_r": 30, "lung_middle_r": 31, "lung_lower_r": 32,
    "colon": 62, "costal_cartilages": 114, "heart": 115, "sternum": 122,
}
VISTA_VERTEBRAE = {33: "l5", 34: "l4", 35: "l3", 36: "l2", 37: "l1", 38: "t12",
                   39: "t11", 40: "t10", 41: "t9", 42: "t8", 43: "t7", 44: "t6"}
VISTA_RIB_L0, VISTA_RIB_R0 = 63, 75  # left rib 1 = 63 ... right rib 12 = 86

MIN_VOXELS = 500  # skip partial / spurious structures smaller than this

COLORS = {
    "liver": "#B45309", "portal_vein": "#7C3AED", "hepatic_veins": "#2563EB",
    "ivc": "#2563EB", "aorta": "#B91C1C", "tumor": "#FACC15", "bone": "#E7E5E4",
    "body": "#94A3B8", "remnant": "#5EEAD4",
    "gallbladder": "#4D7C0F", "stomach": "#F9A8D4", "kidney_r": "#A855F7",
    "kidney_l": "#A855F7", "spleen": "#9F1239", "pancreas": "#FDE68A",
    "duodenum": "#FBCFE8", "colon": "#D6B48C", "small_bowel": "#F5D0C5",
    "esophagus": "#FCA5A5", "adrenal_r": "#FDBA74", "adrenal_l": "#FDBA74",
    "heart": "#DC2626", "lung": "#BAE6FD",
}

# name, plainName (vi, en)
NAMES = {
    "liver": (("Gan", "Liver"), ("Lá gan", "Your liver")),
    "portal_vein": (("Tĩnh mạch cửa", "Portal vein"),
                    ("Mạch mang máu từ ruột vào gan", "Vessel bringing blood from the gut into the liver")),
    "hepatic_veins": (("Tĩnh mạch gan", "Hepatic veins"),
                      ("Các mạch đưa máu từ gan về tim", "Vessels draining blood from the liver")),
    "ivc": (("Tĩnh mạch chủ dưới", "Inferior vena cava"),
            ("Tĩnh mạch lớn đưa máu về tim", "Large vein returning blood to the heart")),
    "aorta": (("Động mạch chủ", "Aorta"), ("Động mạch lớn nhất cơ thể", "The body's main artery")),
    "body": (("Da", "Skin"), ("Cơ thể", "Your body")),
    "gallbladder": (("Túi mật", "Gallbladder"), None),
    "stomach": (("Dạ dày", "Stomach"), None),
    "kidney_r": (("Thận phải", "Right kidney"), None),
    "kidney_l": (("Thận trái", "Left kidney"), None),
    "spleen": (("Lách", "Spleen"), None),
    "pancreas": (("Tụy", "Pancreas"), None),
    "duodenum": (("Tá tràng", "Duodenum"), None),
    "colon": (("Đại tràng", "Colon"), None),
    "small_bowel": (("Ruột non", "Small bowel"), None),
    "esophagus": (("Thực quản", "Esophagus"), None),
    "adrenal_r": (("Tuyến thượng thận phải", "Right adrenal gland"), None),
    "adrenal_l": (("Tuyến thượng thận trái", "Left adrenal gland"), None),
    "heart": (("Tim", "Heart"), None),
    "lung_upper_l": (("Thùy trên phổi trái", "Left upper lung lobe"), None),
    "lung_lower_l": (("Thùy dưới phổi trái", "Left lower lung lobe"), None),
    "lung_upper_r": (("Thùy trên phổi phải", "Right upper lung lobe"), None),
    "lung_middle_r": (("Thùy giữa phổi phải", "Right middle lung lobe"), None),
    "lung_lower_r": (("Thùy dưới phổi phải", "Right lower lung lobe"), None),
    "sternum": (("Xương ức", "Sternum"), None),
    "costal_cartilages": (("Sụn sườn", "Costal cartilages"), None),
}

ALIASES = {
    "hepatic_veins": ["hepatic vein", "right hepatic vein", "middle hepatic vein",
                      "left hepatic vein", "tĩnh mạch gan phải"],
    "portal_vein": ["portal", "portal system", "tĩnh mạch cửa"],
    "ivc": ["vena cava", "inferior vena cava", "IVC"],
    "liver": ["the liver", "lá gan"],
}

CONTEXT_ORGANS = ["gallbladder", "stomach", "kidney_r", "kidney_l", "spleen",
                  "pancreas", "duodenum", "colon", "small_bowel", "esophagus",
                  "adrenal_r", "adrenal_l", "heart", "lung_upper_l",
                  "lung_lower_l", "lung_upper_r", "lung_middle_r", "lung_lower_r"]

# Triangle budgets
BUDGET_MAIN = 150_000      # liver, vessels: 50k-200k
BUDGET_SMALL = 20_000      # bones, organs: 5k-30k
BUDGET_BODY = 60_000


# --------------------------------------------------------------------------
# IO helpers
# --------------------------------------------------------------------------
def to_canonical(img: nib.Nifti1Image):
    """Return (array, affine) reoriented to RAS+."""
    can = nib.as_closest_canonical(img)
    return np.asarray(can.dataobj), can.affine


def save_nii(arr, affine, path: Path, dtype):
    path.parent.mkdir(parents=True, exist_ok=True)
    img = nib.Nifti1Image(arr.astype(dtype), affine)
    img.header.set_xyzt_units("mm")
    img.set_qform(affine, code=1)
    img.set_sform(affine, code=1)
    nib.save(img, str(path))


def write_mz3(path: Path, verts: np.ndarray, faces: np.ndarray):
    """MZ3 (Surf Ice / NiiVue), gzip, little-endian, faces + vertices."""
    path.parent.mkdir(parents=True, exist_ok=True)
    f = np.ascontiguousarray(faces, dtype="<i4")
    v = np.ascontiguousarray(verts, dtype="<f4")
    header = struct.pack("<HHIII", 0x4D5A, 3, len(f), len(v), 0)
    with gzip.open(path, "wb", compresslevel=6) as fh:
        fh.write(header + f.tobytes() + v.tobytes())


def read_mz3(path: Path):
    with gzip.open(path, "rb") as fh:
        b = fh.read()
    magic, attr, nf, nv, nskip = struct.unpack("<HHIII", b[:16])
    assert magic == 0x4D5A and attr == 3
    o = 16 + nskip
    f = np.frombuffer(b, "<i4", nf * 3, o).reshape(-1, 3)
    v = np.frombuffer(b, "<f4", nv * 3, o + nf * 12).reshape(-1, 3)
    return v, f


def vox2world(affine, ijk):
    return ijk @ affine[:3, :3].T + affine[:3, 3]


def world2vox(affine, xyz):
    inv = np.linalg.inv(affine)
    return xyz @ inv[:3, :3].T + inv[:3, 3]


# --------------------------------------------------------------------------
# DICOM SEG -> masks on the CT grid
# --------------------------------------------------------------------------
def read_dicom_seg(path: Path, shape, affine):
    """Rasterise each segment of a binary DICOM SEG onto a NIfTI grid (RAS affine)."""
    ds = pydicom.dcmread(str(path))
    if ds.get("SegmentationType", "BINARY") != "BINARY":
        raise ValueError("Only BINARY DICOM SEG is supported")
    px = ds.pixel_array
    if px.ndim == 2:
        px = px[None]
    shared = ds.SharedFunctionalGroupsSequence[0]
    iop = np.array(shared.PlaneOrientationSequence[0].ImageOrientationPatient, float)
    ps = np.array(shared.PixelMeasuresSequence[0].PixelSpacing, float)
    row_dir, col_dir = iop[:3], iop[3:]
    rr, cc = np.mgrid[0:ds.Rows, 0:ds.Columns]
    offs = np.outer(cc.ravel() * ps[1], row_dir) + np.outer(rr.ravel() * ps[0], col_dir)
    segs = {s.SegmentNumber: s.SegmentLabel for s in ds.SegmentSequence}
    masks = {n: np.zeros(shape, bool) for n in segs}
    lps2ras = np.array([-1.0, -1.0, 1.0])
    max_err = 0.0
    for fg, frame in zip(ds.PerFrameFunctionalGroupsSequence, px):
        n = fg.SegmentIdentificationSequence[0].ReferencedSegmentNumber
        on = frame.ravel() > 0
        if not on.any():
            continue
        ipp = np.array(fg.PlanePositionSequence[0].ImagePositionPatient, float)
        ijk_f = world2vox(affine, (ipp + offs[on]) * lps2ras)
        ijk = np.rint(ijk_f).astype(int)
        max_err = max(max_err, float(np.abs(ijk_f - ijk).max()))
        ok = np.all((ijk >= 0) & (ijk < np.array(shape)), axis=1)
        masks[n][ijk[ok, 0], ijk[ok, 1], ijk[ok, 2]] = True
    if max_err > 0.25:
        raise ValueError(f"SEG frames are off the CT grid by {max_err:.2f} voxels; resampling needed")
    ref = [r.SeriesInstanceUID for r in ds.get("ReferencedSeriesSequence", [])]
    return {segs[n]: m for n, m in masks.items()}, ref


# --------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------
def largest_components(mask, keep=1, min_voxels=0):
    lab, n = ndimage.label(mask)
    if n == 0:
        return mask
    sizes = ndimage.sum_labels(mask, lab, index=np.arange(1, n + 1))
    order = np.argsort(sizes)[::-1][:keep]
    ids = [i + 1 for i in order if sizes[i] >= min_voxels]
    return np.isin(lab, ids)


def body_mask(ct):
    m = ct > -400
    m = ndimage.binary_opening(m, structure=np.ones((5, 5, 1)), iterations=2)  # detach table
    m = largest_components(m, keep=1)
    for k in range(m.shape[2]):
        m[:, :, k] = ndimage.binary_fill_holes(m[:, :, k])
    return m


def mask_to_mesh(mask, affine, target_faces, sigma_mm=0.6, min_voxels=50,
                 downsample=1, taubin_iter=10):
    """Binary mask -> smoothed, decimated, outward-facing triangle mesh in world mm."""
    if downsample > 1:
        mask = mask[::downsample, ::downsample, ::downsample]
        affine = affine.copy()
        affine[:3, :3] *= downsample
    mask = largest_components(mask, keep=50, min_voxels=min_voxels)
    idx = np.argwhere(mask)
    if len(idx) == 0:
        return None
    lo = np.maximum(idx.min(0) - 3, 0)
    hi = np.minimum(idx.max(0) + 4, mask.shape)
    sub = np.zeros(tuple(hi - lo + 4), np.float32)
    sub[2:-2, 2:-2, 2:-2] = mask[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    if sigma_mm > 0:
        sub = ndimage.gaussian_filter(sub, sigma=sigma_mm / zooms)
    verts, faces, _, _ = marching_cubes(sub, level=0.5)
    verts = verts + lo - 2
    verts = vox2world(affine, verts)
    mesh = trimesh.Trimesh(verts, faces, process=True)
    if mesh.volume < 0:
        mesh.invert()
    if len(mesh.faces) > target_faces:
        v, f = fast_simplification.simplify(
            mesh.vertices.astype(np.float32), mesh.faces.astype(np.int32),
            target_reduction=1 - target_faces / len(mesh.faces))
        mesh = trimesh.Trimesh(v, f, process=True)
    if taubin_iter:
        trimesh.smoothing.filter_taubin(mesh, iterations=taubin_iter)
    mesh.remove_unreferenced_vertices()
    if mesh.volume < 0:
        mesh.invert()
    return mesh


def mask_stats(mask, affine):
    idx = np.argwhere(mask)
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    vol_ml = len(idx) * float(np.prod(zooms)) / 1000.0
    centroid = vox2world(affine, idx.mean(0))
    return vol_ml, centroid


def principal_diameters(mask, affine):
    """Extent along the three principal axes (mm), largest first."""
    pts = vox2world(affine, np.argwhere(mask).astype(float))
    pts -= pts.mean(0)
    _, _, vt = np.linalg.svd(pts, full_matrices=False)
    proj = pts @ vt.T
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    ext = proj.max(0) - proj.min(0) + zooms.mean()
    return sorted([round(float(e), 1) for e in ext], reverse=True)


def distance_map_u8(mask, zooms):
    """Distance outside the structure in 0.1 mm steps, capped at 25.5 mm."""
    d = ndimage.distance_transform_edt(~mask, sampling=zooms)
    return np.clip(np.rint(d * 10), 0, 255).astype(np.uint8)


# --------------------------------------------------------------------------
# Vessel centreline tree
# --------------------------------------------------------------------------
OFFS26 = np.array([(a, b, c) for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1)
                   if (a, b, c) != (0, 0, 0)])


@dataclass
class VesselTree:
    vox: np.ndarray                 # (N,3) iso-grid voxel coords of skeleton
    world: np.ndarray               # (N,3) RAS mm
    radius: np.ndarray              # (N,) mm
    branches: list = field(default_factory=list)  # dicts: id, parent, path (indices)


def build_vessel_tree(mask, affine, root_score, iso=0.7, min_comp_mm=20.0,
                      min_branch_mm=4.0):
    """Skeletonise a vessel mask on an isotropic grid and decompose it into a branch tree.

    root_score(world_xyz, radius_mm, degree) -> score; per connected component the
    skeleton voxel with the highest score becomes the root.
    """
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    idx = np.argwhere(mask)
    lo = np.maximum(idx.min(0) - 3, 0)
    hi = np.minimum(idx.max(0) + 4, mask.shape)
    sub = mask[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]].astype(np.float32)
    sub = ndimage.gaussian_filter(sub, sigma=0.5 * iso / zooms)
    out_shape = np.maximum(np.rint(np.array(sub.shape) * zooms / iso).astype(int), 1)
    iso_m = ndimage.zoom(sub, out_shape / np.array(sub.shape), order=1,
                         grid_mode=True, mode="grid-constant") > 0.5
    scale = np.array(sub.shape) / np.array(iso_m.shape)  # input voxels per output voxel

    def iso2world(p):
        return vox2world(affine, lo + (p + 0.5) * scale - 0.5)

    edt = ndimage.distance_transform_edt(iso_m, sampling=scale * zooms)
    skel = skeletonize(iso_m) > 0
    P = np.argwhere(skel)
    n = len(P)
    lut = -np.ones(skel.shape, np.int64)
    lut[tuple(P.T)] = np.arange(n)
    rows, cols, w = [], [], []
    step_mm = scale * zooms
    for o in OFFS26:
        q = P + o
        ok = np.all((q >= 0) & (q < skel.shape), axis=1)
        j = np.full(n, -1)
        j[ok] = lut[tuple(q[ok].T)]
        good = j >= 0
        rows.append(np.nonzero(good)[0])
        cols.append(j[good])
        w.append(np.full(good.sum(), np.linalg.norm(o * step_mm)))
    G = coo_matrix((np.concatenate(w), (np.concatenate(rows), np.concatenate(cols))),
                   shape=(n, n)).tocsr()
    degree = np.diff(G.indptr)
    world = iso2world(P.astype(float))
    radius = edt[tuple(P.T)]

    ncomp, comp = connected_components(G, directed=False)
    roots = []
    for c in range(ncomp):
        members = np.nonzero(comp == c)[0]
        if len(members) * iso < min_comp_mm:  # rough centreline length
            continue
        s = root_score(world[members], radius[members], degree[members])
        roots.append(members[int(np.argmax(s))])
    if not roots:
        return VesselTree(P, world, radius, [])
    _, pred, _ = dijkstra(G, directed=False, indices=roots, min_only=True,
                          return_predecessors=True)
    reached = np.zeros(n, bool)
    reached[roots] = True
    reached[pred >= 0] = True
    removed = ~reached

    def decompose():
        children = [[] for _ in range(n)]
        for i in np.nonzero((pred >= 0) & ~removed)[0]:
            if not removed[pred[i]]:
                children[pred[i]].append(i)
        branches = []
        stack = [(r, None) for r in roots]
        while stack:
            start, parent = stack.pop()
            path = [start] if parent is None else [pred[start], start]
            cur = start
            while len(children[cur]) == 1:
                cur = children[cur][0]
                path.append(cur)
            bid = len(branches)
            branches.append({"id": bid, "parent": parent, "path": path, "children": []})
            if parent is not None:
                branches[parent]["children"].append(bid)
            for ch in children[cur]:
                stack.append((ch, bid))
        return branches

    def length(path):
        return float(np.linalg.norm(np.diff(world[path], axis=0), axis=1).sum())

    for _ in range(20):
        branches = decompose()
        changed = False
        for b in branches:
            if b["children"] or b["parent"] is None:
                continue
            junction = b["path"][0]
            if length(b["path"]) < max(min_branch_mm, 1.5 * radius[junction]):
                removed[b["path"][1:]] = True
                changed = True
        if not changed:
            break
    branches = decompose()
    return VesselTree(P, world, radius, branches)


def tree_to_graph_json(tree: VesselTree, vessel, flow, name_vi, name_en, node_step_mm=2.0):
    """Serialise to the vessel graph format (docs/case-package.md). Branch ids start at 1 (0 = background in territories)."""
    node_id = {}
    nodes = []

    def nid(i):
        if i not in node_id:
            node_id[i] = len(nodes)
            nodes.append({"id": node_id[i],
                          "p": [round(float(x), 2) for x in tree.world[i]],
                          "r": round(float(tree.radius[i]), 2)})
        return node_id[i]

    # median-smooth radii along each branch to suppress skeleton noise
    for b in tree.branches:
        p = b["path"]
        if len(p) >= 5:
            tree.radius[p] = ndimage.median_filter(tree.radius[p], size=5, mode="nearest")

    out = []
    for b in tree.branches:
        p = b["path"]
        seg = np.linalg.norm(np.diff(tree.world[p], axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        keep = [0]
        for k in range(1, len(p) - 1):
            if cum[k] - cum[keep[-1]] >= node_step_mm:
                keep.append(k)
        if len(p) > 1:
            keep.append(len(p) - 1)
        bid = b["id"] + 1
        depth, q = 0, b
        while q["parent"] is not None:
            depth += 1
            q = tree.branches[q["parent"]]
        out.append({
            "id": bid,
            "parent": None if b["parent"] is None else b["parent"] + 1,
            "nodes": [nid(p[k]) for k in keep],
            "generation": depth,
            "length_mm": round(float(cum[-1]), 1),
            "meanRadius_mm": round(float(tree.radius[p].mean()), 2),
            "name": {"vi": f"{name_vi} nhánh {bid}", "en": f"{name_en} branch {bid}"},
        })
    return {"vessel": vessel, "flow": flow, "units": "mm", "space": "RAS",
            "nodes": nodes, "branches": out}


def territories(tree: VesselTree, liver, affine):
    """Assign every liver voxel to the nearest centreline branch (uint16 branch id)."""
    zooms = np.sqrt((affine[:3, :3] ** 2).sum(0))
    idx = np.argwhere(liver)
    lo = np.maximum(idx.min(0) - 2, 0)
    hi = np.minimum(idx.max(0) + 3, liver.shape)
    seed = np.zeros(tuple(hi - lo), np.uint16)
    for b in tree.branches:
        ijk = np.rint(world2vox(affine, tree.world[b["path"]])).astype(int) - lo
        ok = np.all((ijk >= 0) & (ijk < seed.shape), axis=1)
        seed[tuple(ijk[ok].T)] = b["id"] + 1
    out = np.zeros(liver.shape, np.uint16)
    if not seed.any():
        return out
    near = ndimage.distance_transform_edt(seed == 0, sampling=zooms,
                                          return_distances=False, return_indices=True)
    lab = seed[tuple(near)]
    sub_liver = liver[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]]
    out[lo[0]:hi[0], lo[1]:hi[1], lo[2]:hi[2]] = np.where(sub_liver, lab, 0)
    return out


# --------------------------------------------------------------------------
# Main build
# --------------------------------------------------------------------------
def log(msg, t0=[time.time()]):
    print(f"[{time.time() - t0[0]:6.1f}s] {msg}", flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ct", required=True, type=Path)
    ap.add_argument("--vista", required=True, type=Path)
    ap.add_argument("--seg", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--case-id", default=None)
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args()

    out = args.out
    if out.exists():
        if not args.overwrite:
            raise SystemExit(f"{out} exists; pass --overwrite to rebuild")
        shutil.rmtree(out)
    case_id = args.case_id or out.name

    # ---- load + reorient -------------------------------------------------
    ct_img = nib.load(str(args.ct))
    ct, aff = to_canonical(ct_img)
    ct = np.asarray(ct, np.float32)
    vista, vaff = to_canonical(nib.load(str(args.vista)))
    if vista.shape != ct.shape or not np.allclose(vaff, aff, atol=1e-3):
        raise SystemExit("VISTA3D labels are not on the CT grid")
    vista = np.rint(vista).astype(np.int16)
    seg, seg_ref = read_dicom_seg(args.seg, ct.shape, aff)
    log(f"loaded CT {ct.shape}, SEG segments {list(seg)}")

    # ---- crop to body ----------------------------------------------------
    body = body_mask(ct)
    bi = np.argwhere(body)
    lo = np.maximum(bi.min(0) - [8, 8, 0], 0)
    hi = np.minimum(bi.max(0) + [9, 9, 1], ct.shape)
    sl = tuple(slice(a, b) for a, b in zip(lo, hi))
    shift = np.eye(4)
    shift[:3, 3] = lo
    aff = aff @ shift
    ct, vista, body = ct[sl], vista[sl], body[sl]
    seg = {k: v[sl] for k, v in seg.items()}
    zooms = np.sqrt((aff[:3, :3] ** 2).sum(0))
    vox_ml = float(np.prod(zooms)) / 1000
    log(f"cropped to {ct.shape}, spacing {np.round(zooms, 3).tolist()} mm")

    ct_i16 = np.clip(np.rint(ct), -1024, 3071).astype(np.int16)
    ct_i16[~ndimage.binary_dilation(body, iterations=3)] = -1024  # blank table / air
    save_nii(ct_i16, aff, out / "volumes/ct_pv.nii.gz", np.int16)

    # ---- assemble structure masks -----------------------------------------
    liver = seg["Liver"]
    remnant = seg["Liver Remnant"] & liver
    hepatic = seg["Hepatic"]
    portal_seg = seg["Portal"]
    portal = portal_seg | (vista == V["portal_splenic_vein"])
    tumors = [seg[k] for k in sorted(k for k in seg if k.lower().startswith("tumor"))]
    ivc = (vista == V["ivc"]) & ~hepatic
    aorta = vista == V["aorta"]

    # anatomy label table: (value, id, mask). Painted in order, later wins.
    anat = []
    val = 30
    for oid in CONTEXT_ORGANS:
        m = vista == V[oid]
        if m.sum() >= MIN_VOXELS:
            anat.append((val, oid, m, "context_organ"))
        val += 1
    bones = []
    for vid, name in VISTA_VERTEBRAE.items():
        m = vista == vid
        if m.sum() >= MIN_VOXELS:
            bones.append((f"vertebrae_{name}", m, (f"Đốt sống {name.upper()}", f"Vertebra {name.upper()}")))
    for side, base, vi, en in (("l", VISTA_RIB_L0, "trái", "Left"), ("r", VISTA_RIB_R0, "phải", "Right")):
        for k in range(12):
            m = vista == base + k
            if m.sum() >= MIN_VOXELS:
                bones.append((f"rib_{side}_{k + 1:02d}", m, (f"Xương sườn {k + 1} {vi}", f"{en} rib {k + 1}")))
    for oid in ("sternum", "costal_cartilages"):
        m = vista == V[oid]
        if m.sum() >= MIN_VOXELS:
            bones.append((oid, m, NAMES[oid][0]))
    val = 60
    bone_vals = {}
    for bid, m, _ in bones:
        anat.append((val, bid, m, "bone"))
        bone_vals[bid] = val
        val += 1
    anat += [(5, "aorta", aorta, "artery"), (4, "ivc", ivc, "vein"), (1, "liver", liver, "organ"),
             (2, "portal_vein", portal, "vein"), (3, "hepatic_veins", hepatic, "vein")]
    for i, t in enumerate(tumors):
        anat.append((10 + i, f"tumor_{i + 1:02d}", t, "tumor"))
    if max(a[0] for a in anat) > 255:
        raise SystemExit("anatomy label values exceed uint8")

    anatomy = np.zeros(ct.shape, np.uint8)
    for v, _, m, _ in anat:
        anatomy[m] = v
    save_nii(anatomy, aff, out / "labels/anatomy.nii.gz", np.uint8)
    save_nii(remnant, aff, out / "labels/planned_remnant.nii.gz", np.uint8)
    log("labels written")

    # ---- distance maps ------------------------------------------------------
    tumor_all = np.any(tumors, axis=0) if tumors else np.zeros(ct.shape, bool)
    for name, m in (("portal_vein", portal), ("hepatic_veins", hepatic), ("ivc", ivc), ("tumors", tumor_all)):
        save_nii(distance_map_u8(m, zooms), aff, out / f"distance/{name}.nii.gz", np.uint8)
    log("distance maps written")

    # ---- vessel trees + territories ----------------------------------------
    liver_dil = ndimage.binary_dilation(liver, iterations=3)

    def portal_root(xyz, r, deg):
        # thickest end point outside the liver (trunk below the hilum)
        ijk = np.clip(np.rint(world2vox(aff, xyz)).astype(int), 0, np.array(liver.shape) - 1)
        inside = liver_dil[tuple(ijk.T)]
        return r + 100 * (deg == 1) + 50 * (~inside)

    ivc_dist = ndimage.distance_transform_edt(~ivc, sampling=zooms)

    def hepatic_root(xyz, r, deg):
        # point closest to the IVC, thicker preferred
        ijk = np.clip(np.rint(world2vox(aff, xyz)).astype(int), 0, np.array(liver.shape) - 1)
        return -ivc_dist[tuple(ijk.T)] + 0.5 * r

    graphs = {}
    for vid, m, rootf, flow, nv, ne in (
            ("portal_vein", portal_seg, portal_root, "towards_leaves", "Tĩnh mạch cửa", "Portal vein"),
            ("hepatic_veins", hepatic, hepatic_root, "towards_root", "Tĩnh mạch gan", "Hepatic vein")):
        tree = build_vessel_tree(m, aff, rootf)
        g = tree_to_graph_json(tree, vid, flow, nv, ne)
        g["source"] = "dataset SEG (TCIA CRLM)"
        (out / "vessels").mkdir(parents=True, exist_ok=True)
        (out / f"vessels/{vid}.graph.json").write_text(json.dumps(g, separators=(",", ":")))
        terr = territories(tree, liver, aff)
        save_nii(terr, aff, out / f"labels/territories/{'portal' if vid == 'portal_vein' else 'hepatic'}.nii.gz", np.uint16)
        graphs[vid] = g
        roots = [b for b in g["branches"] if b["parent"] is None]
        log(f"{vid}: {len(g['branches'])} branches, {len(g['nodes'])} nodes, {len(roots)} root(s)")

    # ---- meshes + manifest structures --------------------------------------
    structures = []
    mesh_report = []

    def add(sid, group, role, mask, mesh_rel, budget, label_value=None, label_file="labels/anatomy.nii.gz",
            name=None, plain=None, color=None, sigma=0.6, downsample=1, extra=None, source="VISTA3D"):
        mesh = mask_to_mesh(mask, aff, budget, sigma_mm=sigma, downsample=downsample)
        if mesh is None:
            return
        write_mz3(out / mesh_rel, mesh.vertices, mesh.faces)
        vol, cen = mask_stats(mask, aff)
        s = {"id": sid, "group": group, "role": role,
             "name": {"vi": name[0], "en": name[1]}}
        if plain:
            s["plainName"] = {"vi": plain[0], "en": plain[1]}
        if sid in ALIASES:
            s["aliases"] = ALIASES[sid]
        s["mesh"] = mesh_rel
        if label_value is not None:
            s["label"] = {"file": label_file, "value": label_value}
        if color:
            s["color"] = color
        s["centroid"] = [round(float(c), 1) for c in cen]
        s["bbox"] = [[round(float(c), 1) for c in mesh.bounds[0]], [round(float(c), 1) for c in mesh.bounds[1]]]
        s["volume_ml"] = round(vol, 1)
        s["source"] = source
        if extra:
            s.update(extra)
        structures.append(s)
        mesh_report.append({"mesh": mesh_rel, "faces": int(len(mesh.faces)),
                            "watertight": bool(mesh.is_watertight)})

    ds_src = "dataset SEG (TCIA CRLM)"
    add("liver", "organ", "target", liver, "meshes/liver.mz3", BUDGET_MAIN, 1,
        name=NAMES["liver"][0], plain=NAMES["liver"][1], color=COLORS["liver"], sigma=0.8, source=ds_src)
    if not mesh_report[-1]["watertight"]:
        raise SystemExit("liver mesh is not watertight; virtual resection (F3) needs a closed mesh")
    for i, t in enumerate(tumors):
        n = i + 1
        add(f"tumor_{n:02d}", "tumor", "lesion", t, f"meshes/tumors/tumor_{n:02d}.mz3", BUDGET_SMALL, 10 + i,
            name=(f"Khối u {n}", f"Lesion {n}"), plain=("Khối u", "The tumor"),
            color=COLORS["tumor"], sigma=0.5, source=ds_src)
    add("portal_vein", "vein", "risk", portal, "meshes/vessels/portal_vein.mz3", BUDGET_MAIN, 2,
        name=NAMES["portal_vein"][0], plain=NAMES["portal_vein"][1], color=COLORS["portal_vein"], sigma=0.5,
        extra={"graph": "vessels/portal_vein.graph.json", "distanceMap": "distance/portal_vein.nii.gz"},
        source="dataset SEG + VISTA3D (portal and splenic vein outside the liver)")
    add("hepatic_veins", "vein", "risk", hepatic, "meshes/vessels/hepatic_veins.mz3", BUDGET_MAIN, 3,
        name=NAMES["hepatic_veins"][0], plain=NAMES["hepatic_veins"][1], color=COLORS["hepatic_veins"],
        sigma=0.5, extra={"graph": "vessels/hepatic_veins.graph.json",
                          "distanceMap": "distance/hepatic_veins.nii.gz"}, source=ds_src)
    add("ivc", "vein", "risk", ivc, "meshes/vessels/ivc.mz3", BUDGET_MAIN // 3, 4,
        name=NAMES["ivc"][0], plain=NAMES["ivc"][1], color=COLORS["ivc"],
        extra={"distanceMap": "distance/ivc.nii.gz"})
    add("aorta", "artery", "context", aorta, "meshes/vessels/aorta.mz3", BUDGET_MAIN // 3, 5,
        name=NAMES["aorta"][0], plain=NAMES["aorta"][1], color=COLORS["aorta"])
    for v, oid, m, grp in anat:
        if grp == "context_organ":
            col = COLORS["lung"] if oid.startswith("lung") else COLORS[oid]
            add(oid, "context_organ", "context", m, f"meshes/organs/{oid}.mz3", BUDGET_SMALL, v,
                name=NAMES[oid][0], color=col)
    for bid, m, nm in bones:
        add(bid, "bone", "landmark", m, f"meshes/bones/{bid}.mz3", BUDGET_SMALL, bone_vals[bid],
            name=nm, color=COLORS["bone"], sigma=0.4)
    add("body", "skin", "context", body, "meshes/body.mz3", BUDGET_BODY, None,
        name=NAMES["body"][0], plain=NAMES["body"][1], color=COLORS["body"], sigma=1.5, downsample=2,
        source="CT threshold > -400 HU")
    rem_mesh = mask_to_mesh(remnant, aff, BUDGET_MAIN, sigma_mm=0.8)
    write_mz3(out / "meshes/plan/liver_remnant.mz3", rem_mesh.vertices, rem_mesh.faces)
    mesh_report.append({"mesh": "meshes/plan/liver_remnant.mz3", "faces": int(len(rem_mesh.faces)),
                        "watertight": bool(rem_mesh.is_watertight)})
    log(f"{len(mesh_report)} meshes written")

    # ---- metrics + manifest ---------------------------------------------------
    liver_ml = liver.sum() * vox_ml
    tumor_ml = tumor_all.sum() * vox_ml
    rem_ml = remnant.sum() * vox_ml
    metrics = {
        "liver_volume_ml": round(liver_ml, 1),
        "liver_volume_without_tumors_ml": round(liver_ml - tumor_ml, 1),
        "tumors": [{"id": f"tumor_{i + 1:02d}", "volume_ml": round(t.sum() * vox_ml, 2),
                    "maxDiameter_mm": principal_diameters(t, aff), "segments": []}
                   for i, t in enumerate(tumors)],
        "plannedRemnant": {
            "label": {"file": "labels/planned_remnant.nii.gz", "value": 1},
            "mesh": "meshes/plan/liver_remnant.mz3",
            "volume_ml": round(rem_ml, 1),
            "percent": round(100 * rem_ml / (liver_ml - tumor_ml), 1),
            "resected_ml": round((liver & ~remnant).sum() * vox_ml, 1),
        },
    }
    anatomy_lut = {str(v): sid for v, sid, _, _ in sorted(anat)}
    manifest = {
        "caseId": case_id,
        "procedure": "liver_resection",
        "title": {"vi": "Di căn gan từ ung thư đại trực tràng",
                  "en": "Colorectal liver metastasis"},
        "space": "RAS", "units": "mm",
        "reference": "volumes/ct_pv.nii.gz",
        "volumes": [{"id": "ct_pv", "file": "volumes/ct_pv.nii.gz", "label": "CT portal venous",
                     "window": [-160, 240]}],
        "labels": {"anatomy": {"file": "labels/anatomy.nii.gz", "values": anatomy_lut},
                   "territories": {"portal": "labels/territories/portal.nii.gz",
                                   "hepatic": "labels/territories/hepatic.nii.gz"}},
        "targetOrgan": "liver",
        "structures": structures,
        "metrics": metrics,
        "thresholds": {"minRemnantPercent": 30, "resectionMargin_mm": 10, "ablationMargin_mm": 5,
                       "heatSinkVesselRadius_mm": 1.5},
        "uncertaintyZones": [
            {"structure": "ivc", "note": {"vi": "Tĩnh mạch chủ dưới, xương và cơ quan lân cận do AI (VISTA3D) phân vùng",
                                          "en": "IVC, bones and neighbouring organs are AI-segmented (VISTA3D)"}},
        ],
        "presets": [{"id": "plan_actual", "kind": "resection", "source": "plannedRemnant"}],
        "attribution": {
            "dataset": "Colorectal-Liver-Metastases (TCIA), CC BY 4.0",
            "doi": "10.7937/QXK2-QG03",
            "patientId": pydicom.dcmread(str(args.seg), stop_before_pixels=True).PatientID,
            "referencedSeriesUID": seg_ref,
            "segmentationModel": "MONAI VISTA3D",
        },
        "build": {"script": "scripts/build_case.py", "date": time.strftime("%Y-%m-%d"),
                  "gridShape": list(ct.shape), "spacing_mm": [round(float(z), 4) for z in zooms],
                  "meshes": mesh_report},
    }
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    log(f"manifest written: {len(structures)} structures")


if __name__ == "__main__":
    main()
