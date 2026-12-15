// meshy-3d text: Text to 3D from the command line, with the same habits as the image run: the plan (credits,
// balance) prints first, nothing is sent without --yes, each model lands in --out with a <name>.meta.json, and the run
// leaves a meshy-<stamp>.json record for the Spend pages. Several prompts run one after another.

import { mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createMeshyClient, type MeshyClient } from "../client.js";
import { isMeshyError } from "../errors.js";
import { DEFAULT_APP, DEFAULT_CREDENTIAL, KEY_ENV, loadMeshyKey } from "../key.js";
import { formatUsd, usdOf, usdPerCreditOf } from "../pricing.js";
import { TEXT_AI_MODELS, TEXT_TO_3D_PRICES_READ_ON, textTo3dBody, textTo3dCredits, type TextAiModel, type TextTo3dRequest } from "../text-to-3d.js";
import { newRecord, runRecordName, settle, writeRunRecord, type RunJob } from "./record.js";
import type { MeshyCliIo } from "./run.js";

export const TEXT_USAGE = `meshy-3d text: a model from a prompt (Text to 3D, one call).

  meshy-3d text --prompt "<text>" --name <name> [--prompt ... --name ...]... --out <folder> [options] [--yes]

  --model <id>         ${TEXT_AI_MODELS.join(", ")} (default latest; meshy-t2.5 for a clean low-poly asset, 15 credits textured)
  --polycount <n>      faces to aim for (Smart Topology: 100–30000; a standard model remeshes to it)
  --texture-prompt <t> guides the texture (same for every prompt)
  --no-texture         mesh only
  --pbr                metallic, roughness and normal maps
  --pose a-pose|t-pose for a character
  --usd-per-credit     a number or a plan (pro, premium, studio, ultra)
  --yes                spend; without it the plan prints and nothing is sent (exit 2)

Writes <name>.glb (+ <name>-base_color.png and the other maps), <name>.meta.json, and meshy-<stamp>.json.`;

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      prompt: { type: "string", multiple: true },
      name: { type: "string", multiple: true },
      out: { type: "string" },
      model: { type: "string" },
      polycount: { type: "string" },
      "texture-prompt": { type: "string" },
      "no-texture": { type: "boolean" },
      pbr: { type: "boolean" },
      pose: { type: "string" },
      "usd-per-credit": { type: "string" },
      credential: { type: "string" },
      app: { type: "string" },
      yes: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  }).values;
}

export async function runText(argv: string[], io: MeshyCliIo): Promise<number> {
  const now = io.now ?? Date.now;
  let v: ReturnType<typeof parse>;
  try {
    v = parse(argv);
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${TEXT_USAGE}`);
    return 1;
  }
  if (v.help) {
    io.out(TEXT_USAGE);
    return 0;
  }
  const prompts = v.prompt ?? [];
  const names = v.name ?? [];
  if (!prompts.length || prompts.length !== names.length || !v.out) {
    io.err(`Give each --prompt a --name, and --out.\n\n${TEXT_USAGE}`);
    return 1;
  }
  const out = resolve(io.cwd ?? process.cwd(), v.out);
  const rate = usdPerCreditOf(v["usd-per-credit"]);
  const money = (c: number) => {
    const usd = usdOf(c, rate);
    return usd === undefined ? `${c} credits` : `${c} credits (${formatUsd(usd)})`;
  };

  const jobs: Array<{ name: string; req: TextTo3dRequest; credits: number }> = [];
  try {
    for (let i = 0; i < prompts.length; i++) {
      const req: TextTo3dRequest = {
        prompt: prompts[i]!,
        aiModel: v.model as TextAiModel | undefined,
        texture: !v["no-texture"],
        texturePrompt: v["texture-prompt"],
        pbr: v.pbr || undefined,
        targetPolycount: v.polycount === undefined ? undefined : Number(v.polycount),
        pose: v.pose as TextTo3dRequest["pose"],
      };
      textTo3dBody(req);
      jobs.push({ name: names[i]!, req, credits: textTo3dCredits(req) });
    }
  } catch (e) {
    io.err((e as Error).message);
    return 1;
  }
  const total = jobs.reduce((s, j) => s + j.credits, 0);

  const credential = v.credential ?? DEFAULT_CREDENTIAL;
  const app = v.app ?? DEFAULT_APP;
  let apiKey: string | undefined;
  try {
    apiKey = io.loadKey ? await io.loadKey(credential, app) : await loadMeshyKey({ credential, app });
  } catch (e) {
    io.err(`Couldn't read the key: ${(e as Error).message}`);
  }
  const client: MeshyClient | undefined = apiKey ? createMeshyClient({ apiKey, fetch: io.fetch, attempts: io.attempts ?? 6, baseDelayMs: io.baseDelayMs ?? 5_000 }) : undefined;
  const balance = client ? (await client.balance().catch(() => undefined))?.balance : undefined;

  io.out(`${jobs.length} model${jobs.length === 1 ? "" : "s"}, ${money(total)} (prices read ${TEXT_TO_3D_PRICES_READ_ON}, https://docs.meshy.ai/api/pricing).`);
  for (const j of jobs) io.out(`  ${j.name}: ${j.req.aiModel ?? "latest"}${j.req.texture === false ? ", mesh only" : ", textured"}${j.req.targetPolycount ? `, ~${j.req.targetPolycount} faces` : ""}, ${j.credits} credits  <- "${j.req.prompt.slice(0, 70)}${j.req.prompt.length > 70 ? "…" : ""}"`);
  io.out(balance === undefined ? `Balance: unknown${client ? "" : ` (no key: Benhäus credential ${credential}, or ${KEY_ENV})`}.` : `Balance: ${balance.toLocaleString("en-US")} credits.`);
  if (!v.yes) {
    io.out(`\nNothing sent. Run again with --yes to spend ${money(total)}.`);
    return 2;
  }
  if (!client) {
    io.err(`No Meshy key (Benhäus credential ${credential}, or ${KEY_ENV}).`);
    return 1;
  }
  if (balance !== undefined && balance < total) {
    io.err(`The balance (${balance}) can't cover ${total} credits.`);
    return 1;
  }

  await mkdir(out, { recursive: true });
  const start = now();
  const recordFile = join(out, runRecordName(start));
  const record = newRecord(start, rate, balance);
  const save = () => writeRunRecord(recordFile, settle(record, now()));

  for (const j of jobs) {
    if (io.signal?.aborted) break;
    const job: RunJob = { name: j.name, base: j.name, task: "", image: `prompt: ${j.req.prompt}`, aiModel: j.req.aiModel ?? "latest", modelType: j.req.aiModel?.startsWith("meshy-t") ? "smart-topology" : "standard", textured: j.req.texture !== false, status: "CREATING", credits: j.credits, estimated: true, files: [] };
    record.jobs.push(job);
    const t0 = now();
    try {
      io.out(`[${j.name}] creating (${j.credits} credits)…`);
      const id = await client.textTo3d.create(j.req, { signal: io.signal });
      job.task = id;
      job.status = "PENDING";
      io.out(`[${j.name}] task ${id}`);
      await save();
      let last = -1;
      const task = await client.textTo3d.wait(id, {
        signal: io.signal,
        intervalMs: io.pollIntervalMs,
        maxIntervalMs: io.pollMaxIntervalMs,
        onPoll: (t) => {
          job.status = t.status;
          if (typeof t.progress === "number" && t.progress !== last && t.progress % 25 === 0) io.out(`[${j.name}] ${t.status} ${t.progress}%`);
          last = t.progress ?? last;
        },
      });
      job.status = task.status;
      if (typeof task.consumed_credits === "number") {
        job.credits = task.consumed_credits;
        job.estimated = false;
      }
      const glb = task.model_urls?.glb;
      if (!glb) throw new Error(`task ${id} succeeded without a GLB`);
      const files: Array<[string, string]> = [[`${j.name}.glb`, glb]];
      for (const set of task.texture_urls ?? []) {
        for (const [map, url] of Object.entries(set)) if (url) files.push([`${j.name}-${map}.png`, url]);
        break;
      }
      for (const [file, url] of files) {
        const bytes = await client.download(url, { signal: io.signal });
        await writeFile(join(out, file), bytes);
        job.files.push(file);
      }
      job.secs = Math.round((now() - t0) / 1000);
      const meta = {
        tool: "@btkulka/meshy-client meshy-3d text",
        task: id,
        prompt: j.req.prompt,
        request: textTo3dBody(j.req),
        credits: job.credits,
        usd: usdOf(job.credits, rate) ?? null,
        secs: job.secs,
        faces: (task as { face_count?: number }).face_count ?? null,
        files: job.files,
      };
      await writeFile(join(out, `${j.name}.meta.json`), JSON.stringify(meta, null, 1) + "\n");
      io.out(`[${j.name}] ${job.files.join(", ")} in ${job.secs}s, ${money(job.credits)}${meta.faces ? `, ${meta.faces} faces` : ""}`);
    } catch (e) {
      const msg = (e as Error).message;
      job.error = msg;
      if (isMeshyError(e) && e.category === "task_failed") {
        job.status = "FAILED";
        job.credits = 0;
        job.estimated = false;
      }
      record.failures.push({ name: j.name, error: msg });
      io.err(`[${j.name}] ${msg}`);
      if (isMeshyError(e) && (e.category === "auth" || e.category === "credits" || e.category === "forbidden")) break;
    }
    await save();
  }
  record.running = false;
  record.balanceAfter = (await client.balance().catch(() => undefined))?.balance;
  await save();
  io.out(`\n${record.jobs.length - record.failures.length} made, ${money(record.credits)}${record.balanceAfter === undefined ? "" : `; balance now ${record.balanceAfter.toLocaleString("en-US")} credits`}.`);
  io.out(`Run record: ${basename(recordFile)}`);
  return record.failures.length ? 1 : 0;
}
