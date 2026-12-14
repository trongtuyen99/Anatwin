import type { MeshData, Volume } from "./types";

export async function maybeGunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/** MZ3 (Surf Ice / NiiVue). Only faces + vertices are read. */
export function parseMZ3(buf: ArrayBuffer): MeshData {
  const dv = new DataView(buf);
  if (dv.getUint16(0, true) !== 0x4d5a) throw new Error("not an MZ3 file");
  const attr = dv.getUint16(2, true);
  if ((attr & 3) !== 3) throw new Error("MZ3 without faces/vertices");
  const nFace = dv.getUint32(4, true);
  const nVert = dv.getUint32(8, true);
  const skip = dv.getUint32(12, true);
  const fOff = 16 + skip;
  const vOff = fOff + nFace * 12;
  // copies keep alignment independent of the skip length
  const indices = new Uint32Array(buf.slice(fOff, fOff + nFace * 12));
  const positions = new Float32Array(buf.slice(vOff, vOff + nVert * 12));
  return { positions, indices };
}

/** Minimal NIfTI-1 reader: little-endian, sform affine, single 3D volume. */
export function parseNifti(buf: ArrayBuffer): Volume {
  const dv = new DataView(buf);
  if (dv.getInt32(0, true) !== 348) throw new Error("not a little-endian NIfTI-1 file");
  const dims: [number, number, number] = [dv.getInt16(42, true), dv.getInt16(44, true), dv.getInt16(46, true)];
  const datatype = dv.getInt16(70, true);
  const voxOffset = dv.getFloat32(108, true);
  const sformCode = dv.getInt16(254, true);
  let affine: number[];
  if (sformCode > 0) {
    affine = [];
    for (const off of [280, 296, 312]) for (let c = 0; c < 4; c++) affine.push(dv.getFloat32(off + 4 * c, true));
    affine.push(0, 0, 0, 1);
  } else {
    // pixdim fallback (no rotation)
    const px = [dv.getFloat32(80, true), dv.getFloat32(84, true), dv.getFloat32(88, true)];
    affine = [px[0], 0, 0, 0, 0, px[1], 0, 0, 0, 0, px[2], 0, 0, 0, 0, 1];
  }
  const n = dims[0] * dims[1] * dims[2];
  const body = buf.slice(voxOffset);
  let data: Volume["data"];
  switch (datatype) {
    case 2: data = new Uint8Array(body, 0, n); break;
    case 4: data = new Int16Array(body, 0, n); break;
    case 512: data = new Uint16Array(body, 0, n); break;
    case 8: data = new Int32Array(body, 0, n); break;
    case 16: data = new Float32Array(body, 0, n); break;
    default: throw new Error(`unsupported NIfTI datatype ${datatype}`);
  }
  return { dims, affine, data };
}
