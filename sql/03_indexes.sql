-- Step 3c: add the foreign key and indexes, after the data is loaded.
-- Run with:  psql -h localhost -U review_app -d review_summariser -f sql/03_indexes.sql
-- Building these once after a bulk load is much faster than keeping them
-- up to date row by row during the load. Safe to run more than once.

\timing on

-- Every review must belong to a product that exists.
DO $$ BEGIN
    ALTER TABLE reviews ADD CONSTRAINT reviews_product_fk
        FOREIGN KEY (product_id) REFERENCES products (product_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Listing page: "products in category X, most-rated first".
CREATE INDEX IF NOT EXISTS products_category_idx
    ON products (category, rating_number DESC NULLS LAST);

-- Product page review filters: "reviews for product P", "...with 1 star".
CREATE INDEX IF NOT EXISTS reviews_product_rating_idx
    ON reviews (product_id, rating);

-- Refresh the planner's statistics so it uses the new indexes well.
ANALYZE products;
ANALYZE reviews;
ANALYZE summaries;
