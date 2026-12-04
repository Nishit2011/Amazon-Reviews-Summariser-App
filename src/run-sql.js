// Run a .sql file against the review_summariser database (no psql needed).
//   node src/run-sql.js sql/05_product_stats.sql
import fs from "node:fs";
import { pool } from "./db.js";

const file = process.argv[2];
if (!file) {
  console.log("Usage: node src/run-sql.js <file.sql>");
  process.exit(1);
}
console.log(`Running ${file} ...`);
const started = Date.now();
try {
  await pool.query(fs.readFileSync(file, "utf8"));
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
} finally {
  await pool.end();
}
