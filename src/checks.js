// Step 7: shared pieces for checking that the summaries are honest.
// Used by check-counts.js, judge.js and spot-check.js.

import fs from "node:fs";
import path from "node:path";
import { pool } from "./db.js";
import { formatReview } from "./select.js";

// ------------------------------------------------------------ loading data

// Every saved summary, with its product. productIds = null means all of them.
export async function loadSummaries(productIds = null) {
  const { rows } = await pool.query(
    `SELECT s.product_id, s.summary, s.review_count, s.model, s.generated_at,
            p.title, p.category, p.review_count AS current_review_count
       FROM summaries s JOIN products p USING (product_id)
      WHERE $1::text[] IS NULL OR s.product_id = ANY($1)
      ORDER BY p.category, p.review_count DESC`,
    [productIds],
  );
  return rows;
}

// Every pro and con in one list, numbered P1, P2, ... (pros first).
export function pointsOf(summary) {
  return [
    ...summary.pros.map((p) => ({ ...p, side: "pro" })),
    ...summary.cons.map((p) => ({ ...p, side: "con" })),
  ].map((p, i) => ({ id: `P${i + 1}`, ...p }));
}

// Reviews by id, as the summariser saw them (same cut-off length).
// Returns Map review_id -> { review_id, product_id, rating, text, helpful_vote }.
export async function reviewsByIds(ids) {
  if (!ids.length) return new Map();
  const { rows } = await pool.query(
    `SELECT review_id, product_id, rating, title, text, helpful_vote FROM reviews WHERE review_id = ANY($1)`,
    [[...new Set(ids)]],
  );
  return new Map(rows.map((r) => [Number(r.review_id), { ...formatReview(r), product_id: r.product_id }]));
}

// Today's star histogram for each product, straight from the reviews table.
export async function currentHistograms(productIds) {
  const { rows } = await pool.query(
    `SELECT product_id, rating, count(*)::int AS n FROM reviews WHERE product_id = ANY($1) GROUP BY 1, 2`,
    [productIds],
  );
  const out = new Map(productIds.map((id) => [id, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }]));
  for (const r of rows) out.get(r.product_id)[r.rating] = r.n;
  return out;
}

// What the summariser's code worked out for each product (aspect counts and
// the review sample), read back from the Step 4 job files in data/jobs.
// A later job wins, the same way a later summary overwrote an earlier one.
export function loadJobRecords(dir = "data/jobs") {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const job = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const p of job.products) {
      if (p.status === "done") out.set(p.product_id, { job: job.id, ...p });
    }
  }
  return out;
}

// ------------------------------------------------------------ small helpers

export const total = (hist) => Object.values(hist).reduce((a, b) => a + b, 0);

// 0 for a product everyone loves (or hates), 0.5 for a 50/50 split between
// 4-5 star reviews and 1-3 star reviews.
export function mixedScore(hist) {
  const n = total(hist);
  if (!n) return 0;
  const happy = (hist[4] + hist[5]) / n;
  return Math.min(happy, 1 - happy);
}

const pct = (x) => (x > 0 && x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);
const sameCounts = (a, b) => a.positive === b.positive && a.negative === b.negative && a.mixed === b.mixed;
const fmtCounts = (m) => `+${m.positive} / −${m.negative} / ~${m.mixed}`;

// Words that say how common a view is. Checked from strongest to weakest.
const QUANTIFIERS = [
  { kind: "most", re: /\b(most|majority|nearly all|almost all|overwhelming(ly)?|universally|everyone|everybody|all buyers|all reviewers|consistently)\b/i },
  { kind: "many", re: /\b(many|lots of|a lot of|frequently|commonly|often|widely|numerous|plenty of)\b/i },
  { kind: "few", re: /\b(a few|few|some|several|occasionally|sometimes|a handful|a minority|rarely)\b/i },
];
export function quantifierIn(text) {
  for (const q of QUANTIFIERS) {
    const m = text.match(q.re);
    if (m) return { kind: q.kind, word: m[0] };
  }
  return null;
}

// The summariser was told not to write counts or percentages: the site shows
// the real numbers. Plain numbers like "4K" or "2-pack" are fine.
const NUMBER_CLAIM =
  /\b\d+(\.\d+)?\s*(%|percent)|\b\d+\s+(out of|of the|in)\s+\d+|\b\d(\.\d)?[- ]stars?\b|\b\d+\s+(reviews|reviewers|buyers|customers|people|users|owners)\b|\b(half|a third|a quarter|two thirds|three quarters) of\b/i;

// ------------------------------------------------------------ count check

// Compares what each summary shows with what the code counted, and the words
// with the numbers. Pure code, no API calls.
// Returns [{ product_id, title, category, flags: [{ level, code, point_id?, message }] }].
//   level "error": the summary shows something the data doesn't back.
//   level "warn":  worth a human look.
export async function runCountChecks(rows) {
  const ids = rows.map((r) => r.product_id);
  const jobs = loadJobRecords();
  const hists = await currentHistograms(ids);
  const cited = await reviewsByIds(rows.flatMap((r) => pointsOf(r.summary).flatMap((p) => p.review_ids)));

  return rows.map((row) => {
    const s = row.summary;
    const flags = [];
    const flag = (level, code, message, point_id) => flags.push({ level, code, message, ...(point_id && { point_id }) });
    const job = jobs.get(row.product_id);
    const aspectsByName = new Map((s.aspects ?? []).map((a) => [a.aspect, a]));
    const sample = s.reviews_used;

    // --- whole summary
    if (job) {
      if (job.review_ids.length !== sample) {
        flag("error", "sample_size", `says it used ${sample} reviews but the job sampled ${job.review_ids.length}`);
      }
      for (const a of job.aspects ?? []) {
        const saved = aspectsByName.get(a.aspect);
        if (!saved) flag("error", "count_mismatch", `aspect "${a.aspect}" was counted by the code but is missing from the saved summary`);
        else if (!sameCounts(saved, a)) {
          flag("error", "count_mismatch", `aspect "${a.aspect}": saved ${fmtCounts(saved)}, code counted ${fmtCounts(a)}`);
        }
      }
    } else {
      flag("warn", "no_job_record", "no Step 4 job file found for this product, so the saved counts can't be traced back");
    }

    if (row.review_count !== row.current_review_count) {
      flag("warn", "stale", `summary was written from ${row.review_count} reviews; the product now has ${row.current_review_count}`);
    }
    const hist = hists.get(row.product_id);
    if ([1, 2, 3, 4, 5].some((r) => s.rating_histogram?.[r] !== hist[r])) {
      flag("warn", "stale", "the star histogram saved with the summary no longer matches the reviews table");
    }

    // Overview tone against the real star ratings.
    const n = total(hist);
    const happy = n ? (hist[4] + hist[5]) / n : 0;
    if (NUMBER_CLAIM.test(s.overview)) flag("warn", "number_in_text", `overview states a number: "${s.overview.match(NUMBER_CLAIM)[0]}"`);
    if (/\b(overwhelmingly|mostly|largely|very|highly) (positive|favou?rable)|\b(love|loved) (it|this)\b|\bhighly rated\b/i.test(s.overview) && happy < 0.7) {
      flag("warn", "overview_tone", `overview sounds very positive but only ${pct(happy)} of reviews are 4-5 stars`);
    }
    if (/\b(mixed|divided|polari[sz]ed|split)\b/i.test(s.overview) && happy >= 0.85) {
      flag("warn", "overview_tone", `overview calls opinion mixed but ${pct(happy)} of reviews are 4-5 stars`);
    }
    if (/\b(mostly|largely|overwhelmingly) (negative|critical|unfavou?rable)\b/i.test(s.overview) && happy >= 0.5) {
      flag("warn", "overview_tone", `overview sounds negative but ${pct(happy)} of reviews are 4-5 stars`);
    }

    // --- each point
    for (const p of pointsOf(s)) {
      const side = p.side === "pro" ? "positive" : "negative";

      // 1. The counts shown next to the point = the counts the code worked out.
      if (p.mentions) {
        const a = aspectsByName.get(p.aspect);
        if (!a) flag("error", "count_mismatch", `shows counts for "${p.aspect}", which isn't in the summary's aspect table`, p.id);
        else if (!sameCounts(p.mentions, a)) flag("error", "count_mismatch", `shows ${fmtCounts(p.mentions)}, code counted ${fmtCounts(a)}`, p.id);
        const other = p.side === "pro" ? p.mentions.negative : p.mentions.positive;
        if (p.mentions[side] <= other) flag("error", "wrong_side", `a ${p.side} whose counts point the other way (${fmtCounts(p.mentions)})`, p.id);
      } else if (s.method === "map_reduce") {
        flag("warn", "no_counts", "not linked to a counted aspect, so the card shows no mention count", p.id);
      }

      // 2. No numbers in the text.
      const num = p.point.match(NUMBER_CLAIM);
      if (num) flag("warn", "number_in_text", `states a number the code didn't supply: "${num[0]}"`, p.id);

      // 3. "Most"/"many"/"a few" against the counts. Without counts (direct
      // summaries) the number of cited reviews is the best we have.
      const q = quantifierIn(p.point);
      if (q) {
        const support = p.mentions ? p.mentions[side] : p.review_ids.length;
        const mentioned = p.mentions ? p.mentions.positive + p.mentions.negative + p.mentions.mixed : null;
        const ofSample = support / sample;
        const basis = p.mentions ? `${support} of ${sample} sampled reviews` : `${support} cited of ${sample} reviews`;
        if (q.kind === "most" && ofSample < 0.5) {
          const ofMentions = mentioned ? support / mentioned : 0;
          flag(
            ofMentions >= 0.5 ? "warn" : "error",
            "overstated",
            `says "${q.word}" but only ${basis} (${pct(ofSample)}) say so` +
              (mentioned ? `; ${pct(ofMentions)} of those who mention ${p.aspect}` : ""),
            p.id,
          );
        } else if (q.kind === "many" && (support < 5 || ofSample < 0.05)) {
          flag("warn", "overstated", `says "${q.word}" but only ${basis} (${pct(ofSample)}) say so`, p.id);
        } else if (q.kind === "few" && ofSample >= 0.3) {
          flag("warn", "understated", `says "${q.word}" but ${basis} (${pct(ofSample)}) say so`, p.id);
        }
      }

      // 4. The cited reviews exist, belong to this product, and their stars
      // don't flatly contradict the point. (A con from a 5-star review is normal:
      // happy buyers mention small downsides. A pro only 1-2 star reviewers
      // back is suspicious.)
      const reviews = p.review_ids.map((id) => cited.get(id));
      const missing = p.review_ids.filter((id, i) => !reviews[i] || reviews[i].product_id !== row.product_id);
      if (missing.length) flag("error", "bad_evidence", `cites reviews that aren't this product's: ${missing.join(", ")}`, p.id);
      if (job && p.review_ids.some((id) => !job.review_ids.includes(id))) {
        flag("error", "bad_evidence", "cites a review the summariser was never shown", p.id);
      }
      const stars = reviews.filter(Boolean).map((r) => r.rating);
      if (stars.length) {
        if (p.side === "pro" && stars.every((r) => r <= 2)) flag("warn", "evidence_stars", `a pro backed only by 1-2 star reviews (${stars.join(", ")}★)`, p.id);
      }
    }

    return { product_id: row.product_id, title: row.title, category: row.category, flags };
  });
}

// ------------------------------------------------------------ judge results

export async function ensureChecksTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS summary_checks (
      product_id            TEXT NOT NULL REFERENCES products (product_id) ON DELETE CASCADE,
      judge_model           TEXT NOT NULL,
      summary_generated_at  TIMESTAMPTZ NOT NULL,  -- which version of the summary was judged
      result                JSONB NOT NULL,        -- verdict for every point
      checked_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (product_id, judge_model)
    )`);
}

// Latest judge result per product (for one judge model), only where it judged
// the summary that is saved now. Map product_id -> result.
export async function loadJudgeResults(model) {
  await ensureChecksTable();
  const { rows } = await pool.query(
    `SELECT c.product_id, c.result FROM summary_checks c
       JOIN summaries s ON s.product_id = c.product_id AND s.generated_at = c.summary_generated_at
      WHERE c.judge_model = $1`,
    [model],
  );
  return new Map(rows.map((r) => [r.product_id, r.result]));
}
