import { maybeGunzip, parseMZ3, parseNifti } from "./formats";
import type { QaItem } from "../assistant/qa";
import type { Manifest, MeshData, Structure, VesselGraph, Volume } from "./types";

/** Where package files come from: a URL (bundled demo) or a dropped folder. */
export interface PackageSource {
  label: string;
  read(path: string): Promise<ArrayBuffer>;
  has(path: string): Promise<boolean>;
}

export function urlSource(base: string): PackageSource {
  const root = base.endsWith("/") ? base : base + "/";
  return {
    label: root,
    async read(path) {
      const r = await fetch(root + path);
      if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
      return r.arrayBuffer();
    },
    async has(path) {
      const r = await fetch(root + path, { method: "HEAD" });
      return r.ok;
    },
  };
}

/** Folder dropped onto the page. Paths are relative to the folder holding manifest.json. */
export async function dropSource(items: DataTransferItemList): Promise<PackageSource> {
  const files = new Map<string, File>();
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const f = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      files.set(prefix + entry.name, f);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, prefix + entry.name + "/");
      }
    }
  };
  const entries = Array.from(items).map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  for (const e of entries) await walk(e, "");
  const manifestPath = [...files.keys()].filter((p) => p.endsWith("manifest.json")).sort((a, b) => a.length - b.length)[0];
  if (!manifestPath) throw new Error("No manifest.json in the dropped folder. Zip packages are not supported yet.");
  const root = manifestPath.slice(0, -"manifest.json".length);
  return {
    label: root || "(dropped files)",
    async read(path) {
      const f = files.get(root + path);
      if (!f) throw new Error(`${path}: missing`);
      return f.arrayBuffer();
    },
    async has(path) {
      return files.has(root + path);
    },
  };
}

export interface LoadedCase {
  manifest: Manifest;
  /** for files loaded on demand (e.g. the CT for MPR) */
  source: PackageSource;
  meshes: Map<string, MeshData>;
  remnantMesh?: MeshData;
  graphs: Map<string, VesselGraph>;
  anatomy?: Volume;
  territories: { portal?: Volume; hepatic?: Volume };
  narrative: { summary: string | null; qa: QaItem[] };
  warnings: string[];
}

export type Progress = (done: number, total: number, what: string) => void;

const text = new TextDecoder();

/** Check required fields and that every referenced file exists (PRD 5.5). */
export async function validate(src: PackageSource, m: Manifest): Promise<{ errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const k of ["caseId", "reference", "structures", "thresholds"] as const) {
    if (!(k in m)) errors.push(`manifest.json: missing "${k}"`);
  }
  if (errors.length) return { errors, warnings };
  if (!m.structures.some((s) => s.role === "target")) errors.push("manifest.json: no structure with role \"target\"");
  const required = new Set<string>([m.reference]);
  const optional = new Set<string>();
  for (const s of m.structures) {
    required.add(s.mesh);
    if (s.graph) optional.add(s.graph);
    if (s.distanceMap) optional.add(s.distanceMap);
  }
  if (m.labels?.anatomy) optional.add(m.labels.anatomy.file);
  for (const t of Object.values(m.labels?.territories ?? {})) if (t) optional.add(t);
  if (m.metrics?.plannedRemnant?.mesh) optional.add(m.metrics.plannedRemnant.mesh);
  const check = async (p: string, req: boolean) => {
    if (!(await src.has(p))) (req ? errors : warnings).push(`${p}: file not found`);
  };
  await Promise.all([...[...required].map((p) => check(p, true)), ...[...optional].map((p) => check(p, false))]);
  return { errors, warnings };
}

export async function loadCase(src: PackageSource, onProgress: Progress): Promise<LoadedCase> {
  const manifest = JSON.parse(text.decode(await src.read("manifest.json"))) as Manifest;
  const { errors, warnings } = await validate(src, manifest);
  if (errors.length) throw new Error(errors.join("\n"));
  const missing = new Set(warnings.map((w) => w.split(":")[0]));
  const ok = (p?: string) => !!p && !missing.has(p);

  const tasks: { what: string; run: () => Promise<void> }[] = [];
  const out: LoadedCase = { manifest, source: src, meshes: new Map(), graphs: new Map(), territories: {}, narrative: { summary: null, qa: [] }, warnings };

  const mesh = async (p: string) => parseMZ3(await maybeGunzip(await src.read(p)));
  const nifti = async (p: string) => parseNifti(await maybeGunzip(await src.read(p)));

  for (const s of manifest.structures) {
    tasks.push({ what: s.mesh, run: async () => void out.meshes.set(s.id, await mesh(s.mesh)) });
    if (ok(s.graph)) {
      tasks.push({
        what: s.graph!,
        run: async () => void out.graphs.set(s.id, JSON.parse(text.decode(await src.read(s.graph!)))),
      });
    }
  }
  const rem = manifest.metrics?.plannedRemnant?.mesh;
  if (ok(rem)) tasks.push({ what: rem!, run: async () => void (out.remnantMesh = await mesh(rem!)) });
  const anat = manifest.labels?.anatomy?.file;
  if (ok(anat)) tasks.push({ what: anat!, run: async () => void (out.anatomy = await nifti(anat!)) });
  for (const key of ["portal", "hepatic"] as const) {
    const p = manifest.labels?.territories?.[key];
    if (ok(p)) tasks.push({ what: p!, run: async () => void (out.territories[key] = await nifti(p!)) });
  }

  const summary = manifest.narrative?.summary?.en;
  if (summary) tasks.push({ what: summary, run: async () => {
    if (await src.has(summary)) out.narrative.summary = text.decode(await src.read(summary));
  } });
  const qa = manifest.narrative?.qa;
  if (qa) tasks.push({ what: qa, run: async () => {
    if (await src.has(qa)) out.narrative.qa = JSON.parse(text.decode(await src.read(qa)));
  } });

  let done = 0;
  onProgress(0, tasks.length, "manifest.json");
  // limited concurrency keeps memory spikes from parallel gunzips small
  const queue = [...tasks];
  const workers = Array.from({ length: 6 }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      await t.run();
      onProgress(++done, tasks.length, t.what);
    }
  });
  await Promise.all(workers);
  return out;
}

export function structureById(m: Manifest, id: string): Structure | undefined {
  return m.structures.find((s) => s.id === id);
}
