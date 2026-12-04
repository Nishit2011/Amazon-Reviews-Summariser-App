// Step 7, check 3: spot-check by hand. Builds one HTML page that puts summaries
// next to their reviews so you can read them side by side and mark each point.
//
//   node src/spot-check.js [--count 25] [--mixed 18] [--judge-model claude-haiku-5-5]
//
// Which summaries: the ones with the most mixed star ratings first (where
// summaries go wrong most easily), then the ones the automatic checks flagged
// most, then a few others for comparison.
// Output: data/reports/spot-check.html (open it in a browser; your marks are
// saved in the browser, and "Copy results" gives you a short text to paste).

import fs from "node:fs";
import { parseArgs } from "node:util";
import { pool } from "./db.js";
import { formatReview } from "./select.js";
import {
  loadSummaries, pointsOf, reviewsByIds, currentHistograms, runCountChecks, loadJudgeResults, mixedScore, total,
} from "./checks.js";

const { values: opts } = parseArgs({
  options: {
    count: { type: "string", default: "25" },
    mixed: { type: "string", default: "18" },
    "judge-model": { type: "string", default: "claude-haiku-5-5" },
  },
});
const COUNT = Number(opts.count);
const MIXED = Math.min(Number(opts.mixed), COUNT);
const OUT = "data/reports/spot-check.html";

// Same picks every run, so a re-run doesn't lose your marks.
const stableHash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// Reviews the summary didn't cite: the most helpful low-star and high-star
// ones, to see whether the summary missed something.
async function uncitedReviews(productId, citedIds) {
  const { rows } = await pool.query(
    `(SELECT review_id, rating, title, text, helpful_vote FROM reviews
       WHERE product_id = $1 AND rating <= 2 AND NOT (review_id = ANY($2))
       ORDER BY helpful_vote DESC, review_id LIMIT 3)
     UNION ALL
     (SELECT review_id, rating, title, text, helpful_vote FROM reviews
       WHERE product_id = $1 AND rating = 3 AND NOT (review_id = ANY($2))
       ORDER BY helpful_vote DESC, review_id LIMIT 1)
     UNION ALL
     (SELECT review_id, rating, title, text, helpful_vote FROM reviews
       WHERE product_id = $1 AND rating >= 4 AND NOT (review_id = ANY($2))
       ORDER BY helpful_vote DESC, review_id LIMIT 2)`,
    [productId, citedIds],
  );
  return rows.map(formatReview);
}

// ---------------------------------------------------------------- pick
async function pick() {
  const rows = await loadSummaries();
  const hists = await currentHistograms(rows.map((r) => r.product_id));
  const counts = new Map((await runCountChecks(rows)).map((c) => [c.product_id, c.flags]));
  const judged = await loadJudgeResults(opts["judge-model"]);

  const enriched = rows.map((r) => {
    const flags = counts.get(r.product_id);
    const j = judged.get(r.product_id);
    const problems =
      flags.filter((f) => f.level === "error").length * 3 +
      flags.filter((f) => f.level === "warn").length +
      (j ? j.counts.not_supported * 3 + j.counts.partly_supported : 0);
    return { ...r, hist: hists.get(r.product_id), flags, judge: j, problems, mixed: mixedScore(hists.get(r.product_id)) };
  });

  const chosen = [];
  const take = (list, n, why) => {
    for (const r of list) {
      if (chosen.length >= n) break;
      if (!chosen.includes(r)) chosen.push(Object.assign(r, { why }));
    }
  };
  take([...enriched].sort((a, b) => b.mixed - a.mixed), MIXED, "mixed ratings");
  take([...enriched].filter((r) => r.problems > 0).sort((a, b) => b.problems - a.problems), Math.max(MIXED, COUNT - 3), "flagged by the checks");
  take([...enriched].sort((a, b) => stableHash(a.product_id) - stableHash(b.product_id)), COUNT, "for comparison");
  return { chosen, judgedAny: judged.size > 0 };
}

// ---------------------------------------------------------------- html
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);
const SUPPORT_LABEL = { supports: "backs it", partly: "partly", does_not_support: "doesn't back it", unjudged: "not judged" };
const VERDICT_LABEL = { supported: "Judge: supported", partly_supported: "Judge: partly supported", not_supported: "Judge: not supported", missing: "Judge: skipped" };

function reviewHtml(r, label) {
  const long = r.text.length > 700;
  return `<div class="review">
    <div class="rmeta"><span class="stars s${r.rating}">${stars(r.rating)}</span> review ${r.review_id}
      · ${r.helpful_vote} helpful${label ? ` · <span class="lab ${label}">${SUPPORT_LABEL[label]}</span>` : ""}</div>
    ${long ? `<details><summary>${esc(r.text.slice(0, 700))}… <i>more</i></summary>${esc(r.text.slice(700))}</details>` : `<div>${esc(r.text)}</div>`}
  </div>`;
}

function histHtml(hist) {
  const n = total(hist) || 1;
  return [5, 4, 3, 2, 1]
    .map((s) => `<div class="hrow"><span>${s}★</span><span class="bar"><span style="width:${(100 * hist[s]) / n}%"></span></span><span>${Math.round((100 * hist[s]) / n)}% (${hist[s]})</span></div>`)
    .join("");
}

function productHtml(p, i, reviews, uncited) {
  const s = p.summary;
  const judgeById = new Map((p.judge?.points ?? []).map((x) => [x.id, x]));
  const summaryFlags = p.flags.filter((f) => !f.point_id);
  const label =
    s.method === "map_reduce"
      ? `AI summary from a sample of ${s.reviews_used} of ${p.review_count} reviews`
      : `AI summary from all ${p.review_count} reviews`;

  const points = pointsOf(s).map((pt) => {
    const j = judgeById.get(pt.id);
    const labels = new Map((j?.reviews ?? []).map((r) => [r.review_id, r.support]));
    const flags = p.flags.filter((f) => f.point_id === pt.id);
    const key = `${p.product_id}:${pt.id}`;
    const m = pt.mentions;
    return `<li class="point ${pt.side}">
      <div class="ptop">
        <span class="side">${pt.side === "pro" ? "PRO" : "CON"} ${pt.id}</span>
        <b>${esc(pt.point)}</b>
        ${m ? `<span class="muted">mentions: ${m.positive} positive · ${m.negative} negative · ${m.mixed} mixed (aspect “${esc(pt.aspect)}”)</span>` : `<span class="muted">no counts (${s.method === "direct" ? "direct summary" : "not linked to an aspect"})</span>`}
      </div>
      ${j ? `<div class="verdict ${j.verdict}">${VERDICT_LABEL[j.verdict]}${j.problem ? ` — ${esc(j.problem)}` : ""}</div>` : ""}
      ${flags.map((f) => `<div class="flag ${f.level}">${f.level === "error" ? "Count error" : "Count check"}: ${esc(f.message)}</div>`).join("")}
      <details class="cited"><summary>${pt.review_ids.length} cited review${pt.review_ids.length === 1 ? "" : "s"}</summary>
        ${pt.review_ids.map((id) => (reviews.get(id) ? reviewHtml(reviews.get(id), labels.get(id) ?? (j ? "unjudged" : null)) : `<div class="review">review ${id} not found</div>`)).join("")}
      </details>
      <div class="mark" data-key="${esc(key)}" data-text="${esc(pt.point)}">
        Your call:
        ${["ok:Accurate", "overstated:Overstated", "wrong:Wrong"].map((o) => { const [v, t] = o.split(":"); return `<label><input type="radio" name="${esc(key)}" value="${v}"> ${t}</label>`; }).join("")}
      </div>
    </li>`;
  });

  return `<section class="product" id="p${i + 1}" data-product="${esc(p.product_id)}">
    <h2>${i + 1}. ${esc(p.title)}</h2>
    <div class="muted">${esc(p.category)} · ${esc(p.product_id)} · picked for: <b>${p.why}</b> ·
      <a href="http://localhost:3001/p/${esc(p.product_id)}" target="_blank">open on the site</a></div>
    <div class="cols">
      <div class="hist">${histHtml(p.hist)}</div>
      <div>
        <div class="label">✦ ${label}</div>
        <p class="overview">${esc(s.overview)}</p>
        ${s.best_for?.length ? `<div class="muted">Best for: ${s.best_for.map(esc).join(" · ")}</div>` : ""}
        ${summaryFlags.map((f) => `<div class="flag ${f.level}">Count check: ${esc(f.message)}</div>`).join("")}
      </div>
    </div>
    <ol class="points">${points.join("")}</ol>
    <details class="uncited"><summary>Reviews the summary didn't cite (most helpful low and high ratings): did it miss anything?</summary>
      ${uncited.map((r) => reviewHtml(r)).join("") || "<p class='muted'>None.</p>"}
    </details>
    <div class="mark product-mark" data-key="${esc(p.product_id)}:overall">
      Overall:
      <label><input type="checkbox" class="missed"> Misses an important point</label>
      <label><input type="checkbox" class="tone"> Overview tone is off</label>
      <input type="text" class="note" placeholder="Notes (optional)">
    </div>
  </section>`;
}

const PAGE_CSS = `
body{font:15px/1.5 -apple-system,system-ui,sans-serif;background:#f7f7f5;color:#1c1917;margin:0}
main{max-width:980px;margin:0 auto;padding:24px}
header.top{position:sticky;top:0;background:#fffffff2;border-bottom:1px solid #e7e5e4;padding:10px 24px;z-index:2;display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.product{background:#fff;border:1px solid #e7e5e4;border-radius:16px;padding:20px;margin:20px 0}
.product.done{border-color:#86efac}
h2{margin:0 0 4px;font-size:18px} .muted{color:#78716c;font-size:13px}
.cols{display:grid;grid-template-columns:240px 1fr;gap:20px;margin:14px 0}
.hrow{display:grid;grid-template-columns:28px 1fr 80px;gap:6px;align-items:center;font-size:12px}
.bar{background:#f5f5f4;height:10px;border-radius:5px;overflow:hidden}.bar span{display:block;height:100%;background:#f59e0b}
.label{font-size:12px;color:#7c3aed;font-weight:600}.overview{margin:6px 0}
.points{list-style:none;padding:0;margin:0}
.point{border-left:4px solid #22c55e;padding:8px 12px;margin:10px 0;background:#fafaf9;border-radius:0 8px 8px 0}
.point.con{border-left-color:#ef4444}
.ptop{display:flex;flex-direction:column;gap:2px}.side{font-size:11px;font-weight:700;color:#78716c}
.verdict{font-size:13px;margin-top:4px;padding:2px 8px;border-radius:6px;display:inline-block}
.verdict.supported{background:#dcfce7}.verdict.partly_supported{background:#fef3c7}.verdict.not_supported,.verdict.missing{background:#fee2e2}
.flag{font-size:13px;margin-top:4px}.flag.warn{color:#a16207}.flag.error{color:#b91c1c;font-weight:600}
details{margin-top:6px}summary{cursor:pointer;color:#57534e;font-size:13px}
.review{background:#fff;border:1px solid #e7e5e4;border-radius:8px;padding:8px 10px;margin:6px 0;font-size:14px}
.review details summary{color:inherit;font-size:14px}
.rmeta{font-size:12px;color:#78716c}.stars{color:#f59e0b}.stars.s1,.stars.s2{color:#dc2626}
.lab{font-weight:600}.lab.supports{color:#15803d}.lab.partly{color:#a16207}.lab.does_not_support{color:#b91c1c}
.mark{margin-top:8px;font-size:13px;display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.product-mark{border-top:1px solid #e7e5e4;padding-top:10px;margin-top:14px}.note{flex:1;min-width:200px;padding:4px 8px}
textarea{width:100%;height:160px;font:12px monospace}
button{padding:6px 14px;border-radius:999px;border:0;background:#1c1917;color:#fff;cursor:pointer}
@media(max-width:700px){.cols{grid-template-columns:1fr}}`;

// Saves your marks in this browser (localStorage) and builds the results text.
const PAGE_JS = `
const STORE = "spot-check-v1";
const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
const save = () => localStorage.setItem(STORE, JSON.stringify(saved));
document.querySelectorAll(".point .mark").forEach((el) => {
  const k = el.dataset.key;
  el.querySelectorAll("input").forEach((i) => {
    if (saved[k] === i.value) i.checked = true;
    i.addEventListener("change", () => { saved[k] = i.value; save(); refresh(); });
  });
});
document.querySelectorAll(".product-mark").forEach((el) => {
  const k = el.dataset.key, v = saved[k] || {};
  const m = el.querySelector(".missed"), t = el.querySelector(".tone"), n = el.querySelector(".note");
  m.checked = !!v.missed; t.checked = !!v.tone; n.value = v.note || "";
  const upd = () => { saved[k] = { missed: m.checked, tone: t.checked, note: n.value }; save(); refresh(); };
  m.addEventListener("change", upd); t.addEventListener("change", upd); n.addEventListener("input", upd);
});
function refresh() {
  let points = 0, marked = 0, c = { ok: 0, overstated: 0, wrong: 0 }, done = 0;
  const sections = document.querySelectorAll(".product");
  sections.forEach((s) => {
    const ms = s.querySelectorAll(".point .mark");
    let m = 0;
    ms.forEach((el) => { points++; const v = saved[el.dataset.key]; if (v) { marked++; m++; c[v]++; } });
    s.classList.toggle("done", m === ms.length);
    if (m === ms.length) done++;
  });
  document.getElementById("progress").textContent =
    done + "/" + sections.length + " summaries done · " + marked + "/" + points + " points marked · " +
    c.ok + " accurate, " + c.overstated + " overstated, " + c.wrong + " wrong";
}
function results() {
  const lines = [];
  let c = { ok: 0, overstated: 0, wrong: 0 }, marked = 0, missed = 0, tone = 0;
  document.querySelectorAll(".product").forEach((s) => {
    const pid = s.dataset.product, items = [];
    s.querySelectorAll(".point .mark").forEach((el) => {
      const v = saved[el.dataset.key];
      if (!v) return;
      marked++; c[v]++;
      if (v !== "ok") items.push("  " + el.dataset.key.split(":")[1] + " " + v.toUpperCase() + ": " + el.dataset.text);
    });
    const o = saved[pid + ":overall"] || {};
    if (o.missed) { missed++; items.push("  misses an important point"); }
    if (o.tone) { tone++; items.push("  overview tone is off"); }
    if (o.note) items.push("  note: " + o.note);
    if (items.length) lines.push(pid, ...items);
  });
  return "Spot-check: " + marked + " points marked: " + c.ok + " accurate, " + c.overstated + " overstated, " + c.wrong + " wrong. " +
    missed + " summaries miss something, " + tone + " have the wrong tone.\\n" + lines.join("\\n");
}
document.getElementById("copy").addEventListener("click", async () => {
  const box = document.getElementById("out");
  box.value = results(); box.hidden = false; box.select();
  try { await navigator.clipboard.writeText(box.value); document.getElementById("copy").textContent = "Copied ✓"; } catch {}
});
refresh();`;

// ---------------------------------------------------------------- main
try {
  const { chosen, judgedAny } = await pick();
  const cited = await reviewsByIds(chosen.flatMap((p) => pointsOf(p.summary).flatMap((pt) => pt.review_ids)));
  const sections = [];
  for (const [i, p] of chosen.entries()) {
    const citedIds = pointsOf(p.summary).flatMap((pt) => pt.review_ids);
    sections.push(productHtml(p, i, cited, await uncitedReviews(p.product_id, citedIds)));
  }

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spot-check: ${chosen.length} summaries</title><style>${PAGE_CSS}</style></head><body>
<header class="top"><b>Spot-check</b><span id="progress" class="muted"></span><button id="copy">Copy results</button>
<textarea id="out" hidden></textarea></header>
<main>
<p>Read each summary next to its reviews. For every pro and con, open the cited reviews and mark it
<b>Accurate</b>, <b>Overstated</b> (true but goes further than the reviews) or <b>Wrong</b>. Then skim the uncited reviews
and tick <b>Misses an important point</b> if a common complaint or praise is missing.
${judgedAny ? "The AI judge's verdicts are shown: check whether you agree with them too." : "No AI judge results yet: run <code>node src/judge.js start</code> and rebuild this page to see them."}
Your marks are saved in this browser. When you're done, press <b>Copy results</b>.</p>
${sections.join("\n")}
</main><script>${PAGE_JS}</script></body></html>`;

  fs.mkdirSync("data/reports", { recursive: true });
  fs.writeFileSync(OUT, html);
  const why = (w) => chosen.filter((p) => p.why === w).length;
  console.log(`Wrote ${OUT}: ${chosen.length} summaries (${why("mixed ratings")} mixed ratings, ${why("flagged by the checks")} flagged, ${why("for comparison")} for comparison).`);
  console.log(judgedAny ? `Includes the ${opts["judge-model"]} judge's verdicts.` : "No judge results yet, so the page shows only the count checks.");
} finally {
  await pool.end();
}
