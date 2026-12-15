// Case Package contract (docs/case-package.md).

export type Vec3 = [number, number, number];
export type I18n = { vi: string; en: string };

export type Group =
  | "organ" | "liver_segment" | "tumor" | "artery" | "vein" | "bone" | "context_organ" | "skin";
export type Role = "target" | "target_part" | "lesion" | "risk" | "landmark" | "context";

export interface Structure {
  id: string;
  group: Group;
  role: Role;
  name: I18n;
  plainName?: I18n;
  aliases?: string[];
  mesh: string;
  label?: { file: string; value: number };
  color?: string;
  centroid?: Vec3;
  bbox?: [Vec3, Vec3];
  volume_ml?: number;
  graph?: string;
  distanceMap?: string;
  explode?: { stage?: number; direction?: Vec3; distance_mm?: number; spin_deg?: number };
  source?: string;
}

export interface TumorMetrics {
  id: string;
  volume_ml: number;
  maxDiameter_mm: number[];
  segments: string[];
}

export interface Manifest {
  caseId: string;
  procedure: string;
  title: I18n;
  reference: string;
  volumes: { id: string; file: string; label: string; window?: [number, number] }[];
  labels?: {
    anatomy?: { file: string; values: Record<string, string> };
    territories?: { portal?: string; hepatic?: string };
  };
  targetOrgan: string;
  structures: Structure[];
  metrics?: {
    liver_volume_ml?: number;
    liver_volume_without_tumors_ml?: number;
    tumors?: TumorMetrics[];
    plannedRemnant?: {
      label: { file: string; value: number };
      mesh?: string;
      volume_ml: number;
      percent: number;
      resected_ml?: number;
    };
  };
  thresholds: {
    minRemnantPercent: number;
    resectionMargin_mm: number;
    ablationMargin_mm: number;
    heatSinkVesselRadius_mm: number;
  };
  uncertaintyZones?: { structure: string; note: I18n }[];
  presets?: {
    id: string;
    kind: string;
    source?: string;
    /** needle presets: skin entry and target (RAS mm), zone size (mm) */
    entry?: Vec3;
    target?: Vec3;
    zone_mm?: Vec3;
  }[];
  attribution?: { dataset?: string; doi?: string; segmentationModel?: string };
  /** F9: case summary and prepared Q&A (paths inside the package) */
  narrative?: { summary?: { en?: string; vi?: string }; qa?: string; generatedBy?: string };
}

export interface VesselGraph {
  vessel: string;
  flow: "towards_leaves" | "towards_root";
  nodes: { id: number; p: Vec3; r: number }[];
  branches: {
    id: number;
    parent: number | null;
    nodes: number[];
    name?: I18n;
    meanRadius_mm?: number;
    length_mm?: number;
  }[];
}

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
  /** per vertex, set after a mesh boolean: 1 on faces created by the cut */
  cutFace?: Float32Array;
  /** per vertex: 1 on the rim where the cut meets the original surface */
  rim?: Float32Array;
}

export interface Volume {
  dims: [number, number, number];
  /** voxel (i,j,k) -> RAS mm, row-major 4x4 */
  affine: number[];
  data: Uint8Array | Int16Array | Uint16Array | Float32Array | Int32Array;
}
