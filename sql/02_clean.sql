-- Step 2: filter, clean and join the raw Amazon reviews with DuckDB.
-- Run from the project folder:  duckdb -c ".read sql/02_clean.sql"
-- Reads:  data/raw/reviews/*.jsonl.gz  and  data/raw/meta/*.jsonl.gz
-- Writes: data/processed/products.parquet  and  data/processed/reviews.parquet

-- Let DuckDB spill to disk instead of running out of memory on ~10M reviews.
SET temp_directory = 'data/tmp';
SET preserve_insertion_order = false;

-- Turn messy review text into plain text: <br /> and other tags become spaces,
-- common HTML entities become their characters, extra whitespace is collapsed.
CREATE OR REPLACE MACRO clean_text(s) AS trim(regexp_replace(
    replace(replace(replace(replace(replace(replace(
        regexp_replace(coalesce(s, ''), '<[^>]*>', ' ', 'g'),
        '&quot;', '"'), '&#34;', '"'), '&#39;', ''''), '&lt;', '<'), '&gt;', '>'),
        '&amp;', '&'),
    '\s+', ' ', 'g'));

-- ---------------------------------------------------------------- products
CREATE OR REPLACE TEMP TABLE products AS
WITH raw AS (
    SELECT *,
           regexp_extract(filename, 'meta_([A-Za-z_]+)\.jsonl', 1) AS source_category
    FROM read_json_auto('data/raw/meta/*.jsonl.gz', filename = true, union_by_name = true)
    WHERE parent_asin IS NOT NULL
)
SELECT
    parent_asin,
    clean_text(title)                                                    AS title,
    -- price is a number in some files and text in others (or missing): take the
    -- first number we find, and leave it NULL when there is none.
    TRY_CAST(regexp_extract(CAST(price AS VARCHAR), '[0-9]+(\.[0-9]+)?') AS DOUBLE) AS price,
    list_filter(list_transform(images, lambda x: coalesce(x.hi_res, x.large)),
                lambda u: u IS NOT NULL)                                 AS images,
    average_rating,
    rating_number,
    main_category,
    source_category,                           -- which file it came from, e.g. All_Beauty
    categories
FROM raw
WHERE nullif(clean_text(title), '') IS NOT NULL
-- a product can appear in more than one category file: keep one row per product
QUALIFY row_number() OVER (PARTITION BY parent_asin ORDER BY rating_number DESC NULLS LAST) = 1;

ALTER TABLE products ADD COLUMN has_price BOOLEAN;
UPDATE products SET has_price = price IS NOT NULL;

-- ---------------------------------------------------------------- reviews
CREATE OR REPLACE TEMP TABLE reviews AS
WITH raw AS (
    SELECT parent_asin, user_id, rating, title, text, helpful_vote,
           verified_purchase, timestamp
    FROM read_json_auto('data/raw/reviews/*.jsonl.gz', union_by_name = true)
),
cleaned AS (
    SELECT parent_asin, user_id, rating,
           clean_text(title)            AS review_title,
           clean_text(text)             AS review_text,
           coalesce(helpful_vote, 0)    AS helpful_vote,
           verified_purchase,
           to_timestamp(timestamp / 1000) AS reviewed_at,   -- stored as milliseconds
           timestamp
    FROM raw
)
SELECT * EXCLUDE (timestamp)
FROM cleaned
WHERE review_text <> ''                                      -- drop empty reviews
  AND rating BETWEEN 1 AND 5
-- the same person posting the same text on the same product counts once
QUALIFY row_number() OVER (
    PARTITION BY user_id, parent_asin, review_text ORDER BY timestamp) = 1;

-- ---------------------------------------------------------------- join + save
COPY products TO 'data/processed/products.parquet' (FORMAT parquet, COMPRESSION zstd);

-- Join on parent_asin (the product family, so colour/size variants share reviews).
-- An inner join drops reviews whose product is missing from the meta files.
COPY (
    SELECT r.*,
           p.title          AS product_title,
           p.price,
           p.has_price,
           p.images         AS product_images,
           p.average_rating,
           p.rating_number,
           p.main_category,
           p.source_category
    FROM reviews r
    JOIN products p USING (parent_asin)
) TO 'data/processed/reviews.parquet' (FORMAT parquet, COMPRESSION zstd);

-- ---------------------------------------------------------------- report
SELECT step, rows FROM (
              SELECT 1 AS n, 'products kept' AS step, COUNT(*) AS rows FROM products
    UNION ALL SELECT 2, 'products with a price', COUNT(*) FROM products WHERE has_price
    UNION ALL SELECT 3, 'reviews after cleaning', COUNT(*) FROM reviews
    UNION ALL SELECT 4, 'reviews saved (matched a product)',
              COUNT(*) FROM 'data/processed/reviews.parquet'
) ORDER BY n;
