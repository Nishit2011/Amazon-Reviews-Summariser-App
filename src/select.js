import { pool } from "./db.js";
import { DIRECT_MAX_REVIEWS, MAP_SAMPLE_SIZE, MAX_REVIEW_CHARS } from "./config.js";

// Products that have no summary yet, most-reviewed first.
// perCategory: take only the top N of each category.
export async function pickProducts({ category, limit, minReviews, maxReviews, productIds, perCategory }) {
  const { rows } = await pool.query(
    `WITH counted AS (
       SELECT p.product_id, p.title, p.category, count(*)::int AS review_count
         FROM products p
         JOIN reviews r USING (product_id)
         LEFT JOIN summaries s USING (product_id)
        WHERE ($1::text[] IS NULL OR p.product_id = ANY($1))
          AND ($1::text[] IS NOT NULL OR s.product_id IS NULL)
          AND ($2::text IS NULL OR p.category = $2)
        GROUP BY p.product_id
       HAVING count(*) >= $3 AND ($4::int IS NULL OR count(*) <= $4)
     ), ranked AS (
       SELECT *, row_number() OVER (PARTITION BY category ORDER BY review_count DESC) AS rank_in_category
         FROM counted
     )
     SELECT product_id, title, category, review_count
       FROM ranked
      WHERE $6::int IS NULL OR rank_in_category <= $6
      ORDER BY category, review_count DESC
      LIMIT $5`,
    [productIds ?? null, category ?? null, minReviews, maxReviews ?? null, limit, perCategory ?? null],
  );
  return rows;
}

// Star histogram, counted by the database, never by the model.
export async function ratingHistogram(productId) {
  const { rows } = await pool.query(
    `SELECT rating, count(*)::int AS n FROM reviews WHERE product_id = $1 GROUP BY rating`,
    [productId],
  );
  const hist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of rows) hist[r.rating] = r.n;
  return hist;
}

// The text the model sees for one review. Used again later to check quotes,
// so it must stay identical between the two.
export function formatReview(row) {
  let text = row.title ? `${row.title}. ${row.text}` : row.text;
  if (text.length > MAX_REVIEW_CHARS) text = text.slice(0, MAX_REVIEW_CHARS) + "…";
  return { review_id: Number(row.review_id), rating: row.rating, helpful_vote: row.helpful_vote, text };
}

// Small products: every review. Big products: a sample spread across star
// ratings (in proportion, but at least 5 of each rating that exists), most
// helpful first within each rating.
export async function sampleReviews(productId, hist) {
  const total = Object.values(hist).reduce((a, b) => a + b, 0);
  if (total <= DIRECT_MAX_REVIEWS) {
    const { rows } = await pool.query(
      `SELECT review_id, rating, title, text, helpful_vote FROM reviews
        WHERE product_id = $1 ORDER BY review_id`,
      [productId],
    );
    return rows.map(formatReview);
  }

  const quota = {};
  for (const r of [1, 2, 3, 4, 5]) {
    quota[r] = Math.min(hist[r], Math.max(5, Math.round((MAP_SAMPLE_SIZE * hist[r]) / total)));
  }
  // The minimum-of-5 rule can push us over the cap: trim the biggest bucket.
  let sum = Object.values(quota).reduce((a, b) => a + b, 0);
  while (sum > MAP_SAMPLE_SIZE) {
    const biggest = [1, 2, 3, 4, 5].reduce((a, b) => (quota[b] > quota[a] ? b : a));
    quota[biggest]--;
    sum--;
  }

  const out = [];
  for (const r of [1, 2, 3, 4, 5]) {
    if (!quota[r]) continue;
    const { rows } = await pool.query(
      `SELECT review_id, rating, title, text, helpful_vote FROM reviews
        WHERE product_id = $1 AND rating = $2
        ORDER BY helpful_vote DESC, reviewed_at DESC NULLS LAST
        LIMIT $3`,
      [productId, r, quota[r]],
    );
    out.push(...rows.map(formatReview));
  }
  return out;
}

// Re-read reviews by id (used when the map results come back).
export async function reviewsById(ids) {
  const { rows } = await pool.query(
    `SELECT review_id, rating, title, text, helpful_vote FROM reviews WHERE review_id = ANY($1)`,
    [ids],
  );
  return new Map(rows.map((row) => [Number(row.review_id), formatReview(row)]));
}

export async function saveSummary(productId, summary, reviewCount, model) {
  await pool.query(
    `INSERT INTO summaries (product_id, summary, review_count, model)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (product_id) DO UPDATE
        SET summary = EXCLUDED.summary, review_count = EXCLUDED.review_count,
            model = EXCLUDED.model, generated_at = now()`,
    [productId, summary, reviewCount, model],
  );
}
