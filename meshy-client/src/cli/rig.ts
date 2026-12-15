// meshy-3d rig / meshy-3d animate: Rigging and Animation from the command line, with the same habits as the
// image-to-3D run: the plan (credits, balance) prints first, nothing is sent without --yes, the files land in --out
// with a <name>.meta.json, and the run leaves a meshy-<stamp>.json record for the Spend pages.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bytesToBase64 } from "../bytes.js";
import { createMeshyClient, type MeshyClient } from "../client.js";
import { isMeshyError } from "../errors.js";
import type { Task } from "../image-to-3d.js";
import { DEFAULT_APP, DEFAULT_CREDENTIAL, KEY_ENV, loadMeshyKey } from "../key.js";
import { ANIMATION_CREDITS_PER_ACTION, animationCredits, formatUsd, RIGGING_CREDITS, RIGGING_PRICES_READ_ON, usdOf, usdPerCreditOf } from "../pricing.js";
import { animationResult, MAX_RIG_DATA_URI_BYTES, rigResult, SKELETON_TEMPLATES, type AnimateRequest, type RigRequest, type SkeletonTemplate } from "../rigging.js";
import { newRecord, runRecordName, settle, writeRunRecord, type RunJob } from "./record.js";
import type { MeshyCliIo } from "./run.js";

export const RIG_USAGE = `meshy-3d rig: put a skeleton in a textured humanoid model (${RIGGING_CREDITS} credits), with a walk and a run.

  meshy-3d rig --model <file.glb | task id> --name <name> --out <folder> [--height 1.7] [--skeleton meshyrig] [--yes]
  meshy-3d animate --rig <rigging task id> --actions 0[,12,...] --name <name> --out <folder> [--fps 30] [--yes]

  --model            a GLB (sent as a data URI, at most 100 MB, face toward +Z, at most 380k triangles) or a finished task's id
  --quadruped        rig a four-legged animal instead of a biped
  --height <m>       metres; the rig is scaled to it (biped default 1.7)
  --skeleton <name>  ${SKELETON_TEMPLATES.join(", ")}
  --fingers          finger bones (biped)
  --actions <ids>    animation library ids (docs.meshy.ai/api/animation-library), up to 10: ${ANIMATION_CREDITS_PER_ACTION} credits each
  --usd-per-credit   a number or a plan (pro, premium, studio, ultra), for dollars in the plan and record
  --yes              spend; without it the plan prints and nothing is sent (exit 2)

Writes <name>-rigged.glb (+ <name>-walking.glb, <name>-running.glb) or <name>-anim.glb, a .meta.json beside each, and meshy-<stamp>.json.`;

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      model: { type: "string" },
      rig: { type: "string" },
      actions: { type: "string" },
      name: { type: "string" },
      out: { type: "string" },
      height: { type: "string" },
      skeleton: { type: "string" },
      fingers: { type: "boolean" },
      quadruped: { type: "boolean" },
      fps: { type: "string" },
      "usd-per-credit": { type: "string" },
      credential: { type: "string" },
      app: { type: "string" },
      yes: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  }).values;
}

/** `rig` or `animate`, from meshy-3d's first word. */
export async function runRigOrAnimate(kind: "rig" | "animate", argv: string[], io: MeshyCliIo): Promise<number> {
  const now = io.now ?? Date.now;
  let v: ReturnType<typeof parse>;
  try {
    v = parse(argv);
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${RIG_USAGE}`);
    return 1;
  }
  if (v.help) {
    io.out(RIG_USAGE);
    return 0;
  }
  const cwd = io.cwd ?? process.cwd();
  if (!v.name || !v.out) {
    io.err(`--name and --out are needed.\n\n${RIG_USAGE}`);
    return 1;
  }
  const out = resolve(cwd, v.out);
  const rate = usdPerCreditOf(v["usd-per-credit"]);
  const money = (c: number) => {
    const usd = usdOf(c, rate);
    return usd === undefined ? `${c} credits` : `${c} credits (${formatUsd(usd)})`;
  };

  // The request, checked before anything is sent.
  let rigReq: RigRequest | undefined;
  let animReq: AnimateRequest | undefined;
  let credits: number;
  let source: string;
  try {
    if (kind === "rig") {
      if (!v.model) throw new Error("--model is needed (a GLB file or a task id).");
      const isFile = /\.glb$/i.test(v.model);
      rigReq = {
        animationType: v.quadruped ? "quadruped" : undefined,
        heightMeters: v.height === undefined ? undefined : Number(v.height),
        skeletonTemplate: v.skeleton as SkeletonTemplate | undefined,
        includeFingers: v.fingers || undefined,
      };
      if (isFile) {
        const file = resolve(cwd, v.model);
        const bytes = new Uint8Array(await readFile(file));
        if (bytes.length * 4 / 3 > MAX_RIG_DATA_URI_BYTES) throw new Error(`${basename(file)} is too big to send as a data URI (100 MB): give a task id instead.`);
        rigReq.modelUrl = "data:model/gltf-binary;base64,"; // the bytes go in at send time; the plan prints the short form
        (rigReq as RigRequest & { _bytes?: Uint8Array })._bytes = bytes;
        source = file;
      } else {
        rigReq.inputTaskId = v.model;
        source = `task ${v.model}`;
      }
      credits = RIGGING_CREDITS;
    } else {
      if (!v.rig) throw new Error("--rig is needed (the rigging task's id).");
      const ids = (v.actions ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(Number);
      animReq = { rigTaskId: v.rig, actionIds: ids, fps: v.fps === undefined ? undefined : (Number(v.fps) as AnimateRequest["fps"]) };
      credits = animationCredits(ids.length);
      source = `rig ${v.rig}`;
    }
  } catch (e) {
    io.err((e as Error).message);
    return 1;
  }

  const credential = v.credential ?? DEFAULT_CREDENTIAL;
  const app = v.app ?? DEFAULT_APP;
  let apiKey: string | undefined;
  try {
    apiKey = io.loadKey ? await io.loadKey(credential, app) : await loadMeshyKey({ credential, app });
  } catch (e) {
    io.err(`Couldn't read the key: ${(e as Error).message}`);
  }
  const client: MeshyClient | undefined = apiKey ? createMeshyClient({ apiKey, fetch: io.fetch, attempts: io.attempts ?? 6, baseDelayMs: io.baseDelayMs ?? 5_000 }) : undefined;
  let balance: number | undefined;
  if (client) balance = (await client.balance().catch(() => undefined))?.balance;

  const what = kind === "rig" ? `rig ${v.name} from ${source}${rigReq?.skeletonTemplate ? `, ${rigReq.skeletonTemplate}` : ""}` : `animate ${v.name}: actions ${animReq!.actionIds!.join(", ")} on ${source}`;
  io.out(`${what}: ${money(credits)} (prices read ${RIGGING_PRICES_READ_ON}).`);
  io.out(balance === undefined ? `Balance: unknown${client ? "" : ` (no key: Benhäus credential ${credential}, or ${KEY_ENV})`}.` : `Balance: ${balance.toLocaleString("en-US")} credits.`);
  try {
    if (rigReq) client?.rigging.request({ ...rigReq, modelUrl: rigReq.modelUrl ? "data:model/gltf-binary;base64,AA" : undefined });
    if (animReq) client?.animations.request(animReq);
  } catch (e) {
    io.err((e as Error).message);
    return 1;
  }
  if (!v.yes) {
    io.out(`\nNothing sent. Run again with --yes to spend ${money(credits)}.`);
    return 2;
  }
  if (!client) {
    io.err(`No Meshy key (Benhäus credential ${credential}, or ${KEY_ENV}).`);
    return 1;
  }
  if (balance !== undefined && balance < credits) {
    io.err(`The balance (${balance}) can't cover ${credits} credits.`);
    return 1;
  }

  await mkdir(out, { recursive: true });
  const start = now();
  const recordFile = join(out, runRecordName(start));
  const record = newRecord(start, rate, balance);
  const job: RunJob = {
    name: v.name,
    base: kind === "rig" ? `${v.name}-rigged` : `${v.name}-anim`,
    task: "",
    image: source,
    aiModel: kind === "rig" ? "rigging" : "animation",
    modelType: "standard",
    textured: true,
    status: "CREATING",
    credits,
    estimated: true,
    files: [],
  };
  record.jobs.push(job);
  const save = () => writeRunRecord(recordFile, settle(record, now()));

  try {
    let id: string;
    if (rigReq) {
      const bytes = (rigReq as RigRequest & { _bytes?: Uint8Array })._bytes;
      const { _bytes, ...req } = rigReq as RigRequest & { _bytes?: Uint8Array };
      void _bytes;
      if (bytes) req.modelUrl = `data:model/gltf-binary;base64,${bytesToBase64(bytes)}`;
      io.out(`[${v.name}] creating the rigging task (${credits} credits)…`);
      id = await client.rigging.create(req, { signal: io.signal });
    } else {
      io.out(`[${v.name}] creating the animation task (${credits} credits)…`);
      id = await client.animations.create(animReq!, { signal: io.signal });
    }
    job.task = id;
    job.status = "PENDING";
    io.out(`[${v.name}] task ${id}`);
    await save();
    const api = rigReq ? client.rigging : client.animations;
    let last = -1;
    const task: Task = await api.wait(id, {
      signal: io.signal,
      intervalMs: io.pollIntervalMs,
      maxIntervalMs: io.pollMaxIntervalMs,
      onPoll: (t) => {
        job.status = t.status;
        if (typeof t.progress === "number" && t.progress !== last && t.progress % 25 === 0) io.out(`[${v.name}] ${t.status} ${t.progress}%`);
        last = t.progress ?? last;
      },
    });
    job.status = task.status;
    if (typeof task.consumed_credits === "number") {
      job.credits = task.consumed_credits;
      job.estimated = false;
    }
    const files: Array<[string, string]> = [];
    if (rigReq) {
      const r = rigResult(task);
      files.push([`${v.name}-rigged.glb`, r.rigged_character_glb_url!]);
      if (r.rigged_character_fbx_url) files.push([`${v.name}-rigged.fbx`, r.rigged_character_fbx_url]);
      const b = r.basic_animations ?? {};
      if (b.walking_glb_url) files.push([`${v.name}-walking.glb`, b.walking_glb_url]);
      if (b.running_glb_url) files.push([`${v.name}-running.glb`, b.running_glb_url]);
    } else {
      const r = animationResult(task);
      files.push([`${v.name}-anim.glb`, r.animation_glb_url!]);
      if (r.animation_fbx_url) files.push([`${v.name}-anim.fbx`, r.animation_fbx_url]);
    }
    for (const [file, url] of files) {
      const bytes = await client.download(url, { signal: io.signal });
      await writeFile(join(out, file), bytes);
      job.files.push(file);
      io.out(`[${v.name}] ${file} (${(bytes.length / 1e6).toFixed(1)} MB)`);
    }
    const meta = {
      tool: "@btkulka/meshy-client meshy-3d",
      kind,
      task: id,
      source,
      request: rigReq ? { ...rigReq, modelUrl: rigReq.modelUrl ? "(data URI)" : undefined, _bytes: undefined } : animReq,
      credits: job.credits,
      usd: usdOf(job.credits, rate) ?? null,
      secs: Math.round((now() - start) / 1000),
      files: job.files,
      result: task.result,
    };
    await writeFile(join(out, `${job.base}.meta.json`), JSON.stringify(meta, null, 1) + "\n");
    job.secs = meta.secs;
  } catch (e) {
    const msg = (e as Error).message;
    job.error = msg;
    if (isMeshyError(e) && e.category === "task_failed") {
      job.status = "FAILED";
      job.credits = 0;
      job.estimated = false;
    }
    record.failures.push({ name: v.name, error: msg });
    io.err(`[${v.name}] ${msg}`);
  }
  record.running = false;
  record.balanceAfter = (await client.balance().catch(() => undefined))?.balance;
  await save();
  io.out(`\n${record.failures.length ? "Failed" : "Done"}: ${money(record.credits)}${record.balanceAfter === undefined ? "" : `; balance now ${record.balanceAfter.toLocaleString("en-US")} credits`}.`);
  io.out(`Run record: ${basename(recordFile)}`);
  return record.failures.length ? 1 : 0;
}
