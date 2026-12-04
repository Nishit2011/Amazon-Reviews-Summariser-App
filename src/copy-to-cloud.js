// Step 8: copy the part of the database the website needs to the cloud (Neon).
//
//   node --env-file=.env src/copy-to-cloud.js [--product B01N3ASPNV ...]
//
// .env holds CLOUD_DATABASE_URL (the Neon connection string).
//
// The full local database is ~5.7 GB, and Neon's free plan allows 1 GB. The
// site only needs the products that have an AI summary, so this copies those
// products, all of their reviews (so star counts and filters stay exact) and
// their summaries. It leaves out reviewer ids, which the site never shows.
//
// Safe to run again: after summarising more products locally (Step 4), run it
// once more and it adds only what's missing and refreshes the summaries.

import { parseArgs } from "node:util";
import pg from "pg";
import { pool as local } from "./db.js";

const CHUNK = 2000; // reviews per INSERT

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
    product_id      TEXT PRIMARY KEY,
    title           TEXT NOT NULL,
    category        TEXT NOT NULL,
    main_category   TEXT,
    price           NUMERIC(10, 2),
    average_rating  NUMERIC(3, 2),
    rating_number   INTEGER,
    images          TEXT[] NOT NULL DEFAULT '{}',
    review_count    INTEGER NOT NULL DEFAULT 0,
    avg_rating      NUMERIC(3, 2)
);
CREATE TABLE IF NOT EXISTS reviews (
    review_id          BIGINT PRIMARY KEY,
    product_id         TEXT NOT NULL REFERENCES products (product_id) ON DELETE CASCADE,
    rating             SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    title              TEXT,
    text               TEXT NOT NULL,
    helpful_vote       INTEGER NOT NULL DEFAULT 0,
    verified_purchase  BOOLEAN,
    reviewed_at        TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS summaries (
    product_id    TEXT PRIMARY KEY REFERENCES products (product_id) ON DELETE CASCADE,
    summary       JSONB NOT NULL,
    review_count  INTEGER NOT NULL,
    model         TEXT NOT NULL,
    generated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The same sort orders the local database has indexes for (sql/05_product_stats.sql).
CREATE INDEX IF NOT EXISTS products_popular_idx ON products (category, review_count DESC, product_id);
CREATE INDEX IF NOT EXISTS reviews_product_helpful_idx ON reviews (product_id, helpful_vote DESC, review_id);
CREATE INDEX IF NOT EXISTS reviews_product_recent_idx ON reviews (product_id, reviewed_at DESC NULLS LAST, review_id);
CREATE INDEX IF NOT EXISTS reviews_product_rating_idx ON reviews (product_id, rating);
`;

const { values: opts } = parseArgs({ options: { product: { type: "string", multiple: true } } });

if (!process.env.CLOUD_DATABASE_URL) {
  console.error("CLOUD_DATABASE_URL is empty. Paste your Neon connection string into .env, then run:");
  console.error("  node --env-file=.env src/copy-to-cloud.js");
  process.exit(1);
}
const cloud = new pg.Pool({ connectionString: process.env.CLOUD_DATABASE_URL, max: 2 });

const mb = (bytes) => `${Math.round(Number(bytes) / 1e6)} MB`;
const started = Date.now();
const elapsed = () => `${Math.round((Date.now() - started) / 1000)}s`;

try {
  const { rows: [{ version }] } = await cloud.query("SELECT split_part(version(), ' on ', 1) AS version");
  console.log(`Connected to the cloud database (${version}).`);
  await cloud.query(SCHEMA);

  // 1. Products that have a summary locally.
  const { rows: products } = await local.query(
    `SELECT p.product_id, p.title, p.category, p.main_category, p.price, p.average_rating,
            p.rating_number, p.images, p.review_count, p.avg_rating
       FROM products p JOIN summaries s USING (product_id)
      WHERE $1::text[] IS NULL OR p.product_id = ANY($1)
      ORDER BY p.category, p.review_count DESC`,
    [opts.product?.length ? opts.product : null],
  );
  const total = products.reduce((n, p) => n + p.review_count, 0);
  console.log(`${products.length} products with a summary, ${total.toLocaleString()} reviews between them.\n`);

  for (const p of products) {
    await cloud.query(
      `INSERT INTO products (product_id, title, category, main_category, price, average_rating,
                             rating_number, images, review_count, avg_rating)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (product_id) DO UPDATE SET
         title = EXCLUDED.title, category = EXCLUDED.category, main_category = EXCLUDED.main_category,
         price = EXCLUDED.price, average_rating = EXCLUDED.average_rating, rating_number = EXCLUDED.rating_number,
         images = EXCLUDED.images, review_count = EXCLUDED.review_count, avg_rating = EXCLUDED.avg_rating`,
      [p.product_id, p.title, p.category, p.main_category, p.price, p.average_rating,
       p.rating_number, p.images, p.review_count, p.avg_rating],
    );
  }

  // 2. Their reviews, skipping products that are already complete in the cloud.
  const { rows: have } = await cloud.query(
    "SELECT product_id, count(*)::int AS n FROM reviews WHERE product_id = ANY($1) GROUP BY product_id",
    [products.map((p) => p.product_id)],
  );
  const haveCount = new Map(have.map((r) => [r.product_id, r.n]));
  let copied = 0;
  let done = 0;
  for (const p of products) {
    done++;
    if (haveCount.get(p.product_id) === p.review_count) continue;
    let after = 0;
    while (true) {
      const { rows } = await local.query(
        `SELECT review_id, rating, title, text, helpful_vote, verified_purchase, reviewed_at
           FROM reviews WHERE product_id = $1 AND review_id > $2
          ORDER BY review_id LIMIT ${CHUNK}`,
        [p.product_id, after],
      );
      if (!rows.length) break;
      await cloud.query(
        // One INSERT per chunk: each column goes over as one array.
        `INSERT INTO reviews (review_id, product_id, rating, title, text, helpful_vote, verified_purchase, reviewed_at)
         SELECT id, $2, rating, title, text, helpful, verified, at
           FROM unnest($1::bigint[], $3::smallint[], $4::text[], $5::text[], $6::int[], $7::bool[], $8::timestamptz[])
                AS t(id, rating, title, text, helpful, verified, at)
         ON CONFLICT (review_id) DO NOTHING`,
        [
          rows.map((r) => r.review_id),
          p.product_id,
          rows.map((r) => r.rating),
          rows.map((r) => r.title),
          rows.map((r) => r.text),
          rows.map((r) => r.helpful_vote),
          rows.map((r) => r.verified_purchase),
          rows.map((r) => r.reviewed_at),
        ],
      );
      copied += rows.length;
      after = rows.at(-1).review_id;
    }
    console.log(`  [${done}/${products.length}] ${p.product_id}  ${p.review_count.toLocaleString().padStart(7)} reviews  (${copied.toLocaleString()} copied so far, ${elapsed()})`);
  }

  // 3. Summaries: always refreshed, so re-summarised products update.
  for (const p of products) {
    const { rows: [s] } = await local.query(
      "SELECT product_id, summary, review_count, model, generated_at FROM summaries WHERE product_id = $1",
      [p.product_id],
    );
    await cloud.query(
      `INSERT INTO summaries (product_id, summary, review_count, model, generated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (product_id) DO UPDATE SET summary = EXCLUDED.summary, review_count = EXCLUDED.review_count,
         model = EXCLUDED.model, generated_at = EXCLUDED.generated_at`,
      [s.product_id, s.summary, s.review_count, s.model, s.generated_at],
    );
  }

  await cloud.query("ANALYZE products; ANALYZE reviews; ANALYZE summaries;");

  // 4. Check: counts match, and how much of the free 1 GB is used.
  const { rows: [c] } = await cloud.query(
    `SELECT (SELECT count(*) FROM products)::int AS products, (SELECT count(*) FROM reviews)::int AS reviews,
            (SELECT count(*) FROM summaries)::int AS summaries, pg_database_size(current_database()) AS bytes`,
  );
  const { rows: off } = await cloud.query(
    `SELECT p.product_id FROM products p LEFT JOIN reviews r USING (product_id)
      GROUP BY p.product_id, p.review_count HAVING count(r.review_id) <> p.review_count`,
  );
  console.log(`\nDone in ${elapsed()}: copied ${copied.toLocaleString()} reviews.`);
  console.log(`Cloud database: ${c.products} products, ${c.reviews.toLocaleString()} reviews, ${c.summaries} summaries, ${mb(c.bytes)} of the free 1,000 MB.`);
  console.log(off.length ? `WARNING: review counts don't match for ${off.map((r) => r.product_id).join(", ")}` : "Every product's review count matches.");
} finally {
  await cloud.end();
  await local.end();
}
