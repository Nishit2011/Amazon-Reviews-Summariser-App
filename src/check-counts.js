// Step 7, check 2: are the numbers honest? Free: no API calls.
//
//   node src/check-counts.js [--product B01N3ASPNV ...] [--all]
//
// For every summary it checks that:
//   - the mention counts on each pro/con are exactly what the code counted
//     (saved summary vs the Step 4 job file vs the summary's own aspect table)
//   - a pro has more positive than negative mentions, and a con the reverse
//   - words like "most", "many" and "a few" fit those counts
//   - the text doesn't state numbers of its own
//   - the overview's tone fits the real star ratings
//   - cited reviews exist, belong to the product, were in the sample, and
//     their stars don't flatly contradict the point
// Writes everything to data/checks/counts.json and prints the highlights.

import fs from "node:fs";
import { parseArgs } from "node:util";
import { pool } from "./db.js";
import { loadSummaries, pointsOf, runCountChecks } from "./checks.js";

const { values: opts } = parseArgs({
  options: { product: { type: "string", multiple: true }, all: { type: "boolean" } },
});

try {
  const rows = await loadSummaries(opts.product?.length ? opts.product : null);
  const results = await runCountChecks(rows);
  fs.mkdirSync("data/checks", { recursive: true });
  fs.writeFileSync("data/checks/counts.json", JSON.stringify({ checked_at: new Date().toISOString(), results }, null, 2));

  const flags = results.flatMap((r) => r.flags.map((f) => ({ ...r, ...f })));
  const points = rows.reduce((n, r) => n + pointsOf(r.summary).length, 0);
  const errors = flags.filter((f) => f.level === "error");
  const warns = flags.filter((f) => f.level === "warn");

  console.log(`\nChecked ${rows.length} summaries, ${points} pros/cons.`);
  console.log(`  ${errors.length} errors (the summary shows something the data doesn't back)`);
  console.log(`  ${warns.length} warnings (worth a look)\n`);

  const byCode = {};
  for (const f of flags) (byCode[f.code] ??= { error: 0, warn: 0 })[f.level]++;
  console.table(Object.fromEntries(Object.entries(byCode).sort((a, b) => b[1].error + b[1].warn - a[1].error - a[1].warn)));

  const clean = results.filter((r) => !r.flags.length).length;
  console.log(`${clean} of ${rows.length} summaries have no flags at all.\n`);

  const show = (list, label) => {
    if (!list.length) return;
    const limit = opts.all ? list.length : 25;
    console.log(`${label}${list.length > limit ? ` (first ${limit} of ${list.length}; add --all for every one)` : ""}:`);
    for (const f of list.slice(0, limit)) {
      console.log(`  ${f.product_id} ${f.point_id ?? "  "}  ${f.code.padEnd(15)} ${f.message}`);
    }
    console.log();
  };
  show(errors, "Errors");
  show(warns, "Warnings");
  console.log("Full list: data/checks/counts.json");
} finally {
  await pool.end();
}
