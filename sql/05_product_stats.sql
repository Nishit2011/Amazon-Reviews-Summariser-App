-- Step 5a: store each product's review count and average star rating, so the
-- API never has to count 10 million reviews while someone waits.
-- Run with:  node src/run-sql.js sql/05_product_stats.sql
-- Safe to run more than once (re-run it if you ever load more reviews).

ALTER TABLE products ADD COLUMN IF NOT EXISTS review_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS avg_rating   NUMERIC(3, 2);   -- from OUR reviews table

UPDATE products p
   SET review_count = s.n, avg_rating = s.avg
  FROM (SELECT product_id, count(*)::int AS n, round(avg(rating), 2) AS avg
          FROM reviews GROUP BY product_id) s
 WHERE p.product_id = s.product_id
   AND (p.review_count IS DISTINCT FROM s.n OR p.avg_rating IS DISTINCT FROM s.avg);

-- One index per sort order on GET /products?category=...&sort=...
-- (product_id at the end keeps the order stable from page to page).
CREATE INDEX IF NOT EXISTS products_popular_idx
    ON products (category, review_count DESC, product_id);
CREATE INDEX IF NOT EXISTS products_rating_idx
    ON products (category, avg_rating DESC NULLS LAST, review_count DESC, product_id);
CREATE INDEX IF NOT EXISTS products_price_low_idx
    ON products (category, price ASC NULLS LAST, product_id);
CREATE INDEX IF NOT EXISTS products_price_high_idx
    ON products (category, price DESC NULLS LAST, product_id);
-- Same "popular" order when no category is given.
CREATE INDEX IF NOT EXISTS products_popular_all_idx
    ON products (review_count DESC, product_id);

-- GET /products/:id/reviews: without these, a product with 15,000+ reviews
-- takes ~2 s to show its first page (sorting every review), with them ~5 ms.
CREATE INDEX IF NOT EXISTS reviews_product_helpful_idx
    ON reviews (product_id, helpful_vote DESC, review_id);
CREATE INDEX IF NOT EXISTS reviews_product_recent_idx
    ON reviews (product_id, reviewed_at DESC NULLS LAST, review_id);

ANALYZE products;
ANALYZE reviews;
