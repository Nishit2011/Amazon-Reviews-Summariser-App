-- Step 3b: copy the cleaned Parquet files from Step 2 into Postgres.
-- Run from the project folder:  duckdb -light-mode -c ".read sql/03_load.sql"
-- DuckDB connects to Postgres with its postgres extension and streams the rows in
-- using Postgres's fast COPY protocol. The password comes from ~/.pgpass.
--
-- Re-running is safe: it empties products and reviews first and loads them again.
-- That also empties summaries, because every summary belongs to a product.

INSTALL postgres;
LOAD postgres;

-- Postgres text can't contain the invisible NUL character (\0). Two reviews have one,
-- so remove it while copying.
SET pg_null_byte_replacement = '';

ATTACH 'host=localhost port=5432 dbname=review_summariser user=review_app' AS pg (TYPE postgres);

CALL postgres_execute('pg', 'TRUNCATE summaries, reviews, products RESTART IDENTITY');

-- Products: rename parent_asin to product_id, source_category to category.
INSERT INTO pg.public.products
    (product_id, title, category, main_category, price, average_rating, rating_number, images)
SELECT parent_asin, title, source_category, main_category,
       round(price, 2), round(average_rating, 2), rating_number,
       coalesce(images, []::VARCHAR[])
FROM 'data/processed/products.parquet';

-- Reviews: only the review's own columns. Product details live in products,
-- and are joined back on product_id when needed.
INSERT INTO pg.public.reviews
    (product_id, user_id, rating, title, text, helpful_vote, verified_purchase, reviewed_at)
SELECT parent_asin, user_id, CAST(rating AS SMALLINT), review_title, review_text,
       helpful_vote, verified_purchase, reviewed_at
FROM 'data/processed/reviews.parquet';

-- Report what landed in Postgres.
SELECT 'products' AS table_name, COUNT(*) AS rows FROM pg.public.products
UNION ALL
SELECT 'reviews', COUNT(*) FROM pg.public.reviews;
