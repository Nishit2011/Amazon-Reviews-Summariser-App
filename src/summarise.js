// Step 4: summarise product reviews with Claude, as Message Batches.
//
//   node src/summarise.js start [--category Video_Games] [--limit 20] [--per-category 25]
//                               [--min-reviews 10] [--max-reviews 50]
//                               [--product B00YQ6X8EO ...] [--wait]
//   node src/summarise.js continue <job-id> [--wait]
//   node src/summarise.js show [product-id]
//
// A job remembers its batches in data/jobs/<job-id>.json, so you can close the
// terminal and run `continue` later. Batches usually finish within an hour.
//
// Flow per product:
//   <= 50 reviews : one reduce request with every review          ("direct")
//   >  50 reviews : map (Haiku pulls aspects from a 200-review sample)
//                   -> count aspects in code -> reduce (Opus writes) ("map_reduce")

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pool } from "./db.js";
import { pickProducts, ratingHistogram, sampleReviews, reviewsById, saveSummary } from "./select.js";
import { mapRequest, directRequest, aggregatedRequest } from "./prompts.js";
import { aggregate, finaliseSummary } from "./aggregate.js";
import { submit, status, results, parseResult, estimateCost } from "./batches.js";
import { DIRECT_MAX_REVIEWS, REVIEWS_PER_MAP_REQUEST, MIN_REVIEWS, MAP_MODEL, REDUCE_MODEL } from "./config.js";

const JOBS_DIR = "data/jobs";
const jobPath = (id) => path.join(JOBS_DIR, `${id}.json`);
const loadJob = (id) => JSON.parse(fs.readFileSync(jobPath(id), "utf8"));
function saveJob(job) {
  fs.mkdirSync(JOBS_DIR, { recursive: true });
  fs.writeFileSync(jobPath(job.id), JSON.stringify(job, null, 2));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// custom_ids look like "m_<product index>_<chunk>" and "r_<product index>".
const productIndex = (customId) => Number(customId.split("_")[1]);

// ---------------------------------------------------------------- start
async function start(opts) {
  const perCategory = opts["per-category"] ? Number(opts["per-category"]) : null;
  const products = await pickProducts({
    category: opts.category,
    perCategory,
    limit: Number(opts.limit ?? (perCategory ? 100000 : 20)),
    minReviews: Number(opts["min-reviews"] ?? MIN_REVIEWS),
    maxReviews: opts["max-reviews"] ? Number(opts["max-reviews"]) : null,
    productIds: opts.product?.length ? opts.product : null,
  });
  if (!products.length) {
    console.log("No products match (products that already have a summary are skipped).");
    return;
  }

  const job = {
    id: new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-"),
    created_at: new Date().toISOString(),
    status: "running",
    products: [],
    map_batches: [],
    map_done: false,
    reduce_batches: [],
    usage: {},
    warnings: [],
  };

  const mapReqs = [];
  const directReqs = [];
  for (const [i, p] of products.entries()) {
    const hist = await ratingHistogram(p.product_id);
    const reviews = await sampleReviews(p.product_id, hist);
    const mode = p.review_count <= DIRECT_MAX_REVIEWS ? "direct" : "map_reduce";
    job.products.push({
      product_id: p.product_id,
      title: p.title,
      category: p.category,
      review_count: p.review_count,
      histogram: hist,
      mode,
      review_ids: reviews.map((r) => r.review_id),
      status: mode === "direct" ? "reducing" : "mapping",
    });
    if (mode === "direct") {
      directReqs.push(directRequest(`r_${i}`, p, hist, reviews));
    } else {
      for (let c = 0; c * REVIEWS_PER_MAP_REQUEST < reviews.length; c++) {
        const chunk = reviews.slice(c * REVIEWS_PER_MAP_REQUEST, (c + 1) * REVIEWS_PER_MAP_REQUEST);
        mapReqs.push(mapRequest(`m_${i}_${c}`, p, chunk));
      }
    }
    console.log(`  ${p.product_id}  ${String(p.review_count).padStart(6)} reviews  ${mode.padEnd(10)}  ${p.title.slice(0, 60)}`);
  }

  job.map_batches = (await submit(mapReqs)).map((id) => ({ id }));
  job.map_done = mapReqs.length === 0;
  job.reduce_batches = (await submit(directReqs)).map((id) => ({ id, written: false }));
  saveJob(job);

  console.log(`\nJob ${job.id}: ${products.length} products.`);
  console.log(`  ${mapReqs.length} map requests (${MAP_MODEL}), ${directReqs.length} direct summaries (${REDUCE_MODEL}) submitted.`);
  console.log(`Check on it with:  node src/summarise.js continue ${job.id}`);
  if (opts.wait) await advance(job, true);
}

// ---------------------------------------------------------------- continue
async function advance(job, wait) {
  while (true) {
    await step(job);
    saveJob(job);
    if (job.status === "done" || !wait) break;
    console.log("Waiting 60 seconds...");
    await sleep(60_000);
  }
  report(job);
}

async function step(job) {
  if (!job.map_done) {
    const states = await Promise.all(job.map_batches.map((b) => status(b.id)));
    if (!states.every((s) => s.ended)) {
      const done = states.reduce((n, s) => n + s.counts.succeeded + s.counts.errored, 0);
      const all = states.reduce((n, s) => n + s.counts.processing + s.counts.succeeded + s.counts.errored + s.counts.canceled + s.counts.expired, 0);
      console.log(`Map step still running: ${done}/${all} requests done.`);
      return;
    }
    await finishMap(job);
  }

  for (const b of job.reduce_batches) {
    if (b.written) continue;
    const s = await status(b.id);
    if (!s.ended) {
      console.log(`Summary batch ${b.id} still running: ${s.counts.processing} requests left.`);
      continue;
    }
    await finishReduce(job, b.id);
    b.written = true;
  }

  if (job.map_done && job.reduce_batches.every((b) => b.written)) job.status = "done";
}

// Map results are in: count aspects in code, then send the reduce requests.
async function finishMap(job) {
  console.log("Map step finished. Counting aspects...");
  const extractions = new Map(); // product index -> [{ review_id, aspects }]
  for (const b of job.map_batches) {
    for await (const r of results(b.id)) {
      const idx = productIndex(r.custom_id);
      const res = parseResult(r, job.usage);
      if (res.error) {
        job.warnings.push(`${job.products[idx].product_id} (${r.custom_id}): ${res.error}`);
        continue;
      }
      if (!extractions.has(idx)) extractions.set(idx, []);
      extractions.get(idx).push(...res.data.reviews);
    }
  }

  const reduceReqs = [];
  for (const [idx, p] of job.products.entries()) {
    if (p.mode !== "map_reduce") continue;
    const ex = extractions.get(idx) ?? [];
    const reviews = await reviewsById(p.review_ids);
    const { aspects, droppedQuotes } = aggregate(ex, reviews);
    p.dropped_quotes = droppedQuotes;
    if (!aspects.length) {
      p.status = "failed";
      p.error = ex.length ? "no aspect was mentioned by 2 or more reviews" : "every map request failed";
      continue;
    }
    p.aspects = aspects;
    p.allowed_ids = [...new Set(aspects.flatMap((a) => a.quotes.map((q) => q.review_id)))];
    p.status = "reducing";
    reduceReqs.push(aggregatedRequest(`r_${idx}`, p, p.histogram, aspects, p.review_ids.length));
  }

  const ids = await submit(reduceReqs);
  job.reduce_batches.push(...ids.map((id) => ({ id, written: false })));
  job.map_done = true;
  console.log(`Submitted ${reduceReqs.length} summary requests (${REDUCE_MODEL}).`);
}

// Summaries are in: check them and save to Postgres.
async function finishReduce(job, batchId) {
  for await (const r of results(batchId)) {
    const p = job.products[productIndex(r.custom_id)];
    const res = parseResult(r, job.usage);
    if (res.error) {
      p.status = "failed";
      p.error = res.error;
      continue;
    }
    const allowedIds = new Set(p.mode === "direct" ? p.review_ids : p.allowed_ids);
    const summary = {
      ...finaliseSummary(res.data, { allowedIds, aspects: p.aspects }),
      method: p.mode,
      rating_histogram: p.histogram,
      reviews_used: p.review_ids.length,
      aspects: (p.aspects ?? []).map(({ quotes, ...a }) => a),
    };
    const model = p.mode === "direct" ? REDUCE_MODEL : `${MAP_MODEL} + ${REDUCE_MODEL}`;
    await saveSummary(p.product_id, summary, p.review_count, model);
    p.status = "done";
  }
}

function report(job) {
  const by = (s) => job.products.filter((p) => p.status === s).length;
  console.log(`\nJob ${job.id}: ${job.status}`);
  console.log(`  saved ${by("done")}, failed ${by("failed")}, in progress ${by("mapping") + by("reducing")}`);
  for (const p of job.products.filter((p) => p.status === "failed")) console.log(`  FAILED ${p.product_id}: ${p.error}`);
  if (job.warnings.length) console.log(`  ${job.warnings.length} map requests failed (see warnings in ${jobPath(job.id)})`);
  for (const [model, u] of Object.entries(job.usage)) {
    console.log(`  ${model}: ${u.input.toLocaleString()} input + ${u.output.toLocaleString()} output tokens`);
  }
  console.log(`  estimated cost so far: $${estimateCost(job.usage).toFixed(2)}`);
}

// ---------------------------------------------------------------- show
async function show(productId) {
  if (!productId) {
    const { rows } = await pool.query(
      `SELECT s.product_id, s.review_count, s.summary->>'method' AS method, left(p.title, 60) AS title
         FROM summaries s JOIN products p USING (product_id)
        ORDER BY s.generated_at DESC LIMIT 20`,
    );
    console.table(rows);
    return;
  }
  const { rows } = await pool.query(
    `SELECT p.title, s.review_count, s.model, s.generated_at, s.summary
       FROM summaries s JOIN products p USING (product_id) WHERE s.product_id = $1`,
    [productId],
  );
  console.log(rows.length ? JSON.stringify(rows[0], null, 2) : "No summary for that product yet.");
}

// ---------------------------------------------------------------- main
const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    category: { type: "string" },
    limit: { type: "string" },
    "min-reviews": { type: "string" },
    "max-reviews": { type: "string" },
    "per-category": { type: "string" },
    product: { type: "string", multiple: true },
    wait: { type: "boolean" },
  },
});
const [command, arg] = positionals;

try {
  if (command === "start") await start(opts);
  else if (command === "continue" && arg) await advance(loadJob(arg), opts.wait);
  else if (command === "show") await show(arg);
  else console.log("Usage: node src/summarise.js start|continue <job-id>|show [product-id]  (see the top of this file)");
} finally {
  await pool.end();
}
