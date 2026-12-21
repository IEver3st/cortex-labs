import { backupStamp } from "./siren-install.js";

const NOTHING_CHANGED = "Nothing was changed.";
const STAGE_FORMATS = new Set(["BC7", "DXT5", "DXT1", "BGRA"]);

function resolvedTargetFormat(texture, fallbackFormat) {
  const raw = texture?.format ?? fallbackFormat;
  if (!raw) return null;
  const upper = String(raw).trim().toUpperCase();
  return STAGE_FORMATS.has(upper) ? upper : null;
}

export function encodeStageBody(token, id, bytes) {
  const json = new TextEncoder().encode(JSON.stringify({ token, id }));
  const body = new Uint8Array(4 + json.length + bytes.length);
  new DataView(body.buffer).setUint32(0, json.length, true);
  body.set(json, 4);
  body.set(bytes, 4 + json.length);
  return body;
}

export function stageId(itemId, { width, height, levels, format }) {
  const normalized = format ? String(format).trim().toUpperCase() : "";
  const formatSuffix = normalized && normalized !== "DXT5" ? `-${normalized.replace(/[^A-Za-z0-9_]/g, "")}` : "";
  const suffix = `-${width}x${height}-${levels || 0}${formatSuffix}`;
  const maxPrefix = Math.max(1, 64 - suffix.length);
  const prefix = String(itemId).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, Math.min(40, maxPrefix));
  return `${prefix}${suffix}`;
}

export function liveryBuildJobs(plan, items, { format } = {}) {
  const jobs = new Map(items.map((item) => [item.id, { item, targets: [] }]));
  for (const file of plan.files) {
    for (const texture of file.textures) {
      if (texture.mode === "delete") continue;
      const job = jobs.get(texture.itemId);
      if (!job) throw new Error(`Livery ${texture.number} has no image.`);
      const targetFormat = resolvedTargetFormat(texture, format);
      const id = stageId(texture.itemId, { ...texture, format: targetFormat });
      if (!job.targets.some((target) => target.id === id)) {
        job.targets.push({
          id,
          width: texture.width,
          height: texture.height,
          levels: texture.levels || 0,
          ...(targetFormat ? { format: targetFormat } : {}),
        });
      }
    }
  }
  return [...jobs.values()].filter((job) => job.targets.length);
}

export function liveryCommitRequest(plan, token, stamp, { format } = {}) {
  return {
    token,
    stamp,
    ytds: plan.files.map((file) => ({
      path: file.path,
      textures: file.textures.map((texture) => {
        if (texture.mode === "delete") return { name: texture.name, mode: "delete" };
        const targetFormat = resolvedTargetFormat(texture, format);
        return {
          name: texture.name,
          mode: texture.mode,
          id: stageId(texture.itemId, { ...texture, format: targetFormat }),
          ...(texture.like ? { like: texture.like } : {}),
        };
      }),
    })),
  };
}

function withNothingChanged(error) {
  const text = String(error?.message || error || "The livery write failed.");
  return new Error(text.includes(NOTHING_CHANGED) ? text : `${text.replace(/\.?$/, ".")} ${NOTHING_CHANGED}`);
}

export async function writeStagedTextures({
  invoke,
  commands,
  beginArgs,
  plan,
  items,
  build,
  commitRequest,
  format,
  onProgress = () => {},
  isCancelled = () => false,
  date = new Date(),
}) {
  const jobs = liveryBuildJobs(plan, items, { format });
  const total = jobs.reduce((sum, job) => sum + job.targets.length, 0);
  const { token } = await invoke(commands.begin, beginArgs);
  let done = 0;
  try {
    for (const [index, job] of jobs.entries()) {
      if (isCancelled()) throw new Error("The write was cancelled.");
      const at = { item: index + 1, items: jobs.length, label: job.item.path };
      onProgress({ done, total, ...at });
      const outputs = await build(job.item, job.targets);
      for (const [targetIndex, target] of job.targets.entries()) {
        if (isCancelled()) throw new Error("The write was cancelled.");
        const bytes = outputs[targetIndex]?.bytes;
        if (!bytes?.length) throw new Error(`${job.item.number != null ? `Livery ${job.item.number}` : job.item.path || "A texture"} was not built.`);
        await invoke(commands.stage, encodeStageBody(token, target.id, bytes));
        done += 1;
        onProgress({ done, total, ...at });
      }
    }
    if (isCancelled()) throw new Error("The write was cancelled.");
    if (!total) onProgress({ done: 0, total: 0, item: 0, items: 0, label: "" });
  } catch (error) {
    await Promise.resolve(invoke(commands.cancel, { token })).catch(() => {});
    throw withNothingChanged(error);
  }
  return invoke(commands.commit, { request: commitRequest(token, backupStamp(date)) });
}

const LIVERY_COMMANDS = { begin: "livery_write_begin", stage: "livery_write_stage", commit: "livery_write_commit", cancel: "livery_write_cancel" };

export function writeLiveries({ invoke, plan, items, modelPath, build, format, onProgress, isCancelled, date }) {
  return writeStagedTextures({
    invoke,
    commands: LIVERY_COMMANDS,
    beginArgs: { modelPath },
    plan,
    items,
    build,
    format,
    onProgress,
    isCancelled,
    date,
    commitRequest: (token, stamp) => liveryCommitRequest(plan, token, stamp, { format }),
  });
}
