-- Step 3a: create the three tables in Postgres.
-- Run with:  psql -h localhost -U review_app -d review_summariser -f sql/03_schema.sql
-- Safe to run more than once: it only creates tables that don't exist yet.

-- One row per product family (Amazon's parent_asin).
CREATE TABLE IF NOT EXISTS products (
    product_id      TEXT PRIMARY KEY,              -- parent_asin
    title           TEXT NOT NULL,
    category        TEXT NOT NULL,                 -- the dataset category, e.g. 'Video_Games'
    main_category   TEXT,                          -- Amazon's own top-level category label
    price           NUMERIC(10, 2),                -- NULL when the product has no price
    average_rating  NUMERIC(3, 2),
    rating_number   INTEGER,                       -- how many ratings Amazon shows
    images          TEXT[] NOT NULL DEFAULT '{}'   -- image URLs, largest available size
);

-- One row per review.
CREATE TABLE IF NOT EXISTS reviews (
    review_id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id         TEXT NOT NULL,              -- foreign key added after loading (03_indexes.sql)
    user_id            TEXT,
    rating             SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    title              TEXT,
    text               TEXT NOT NULL,
    helpful_vote       INTEGER NOT NULL DEFAULT 0,
    verified_purchase  BOOLEAN,
    reviewed_at        TIMESTAMPTZ
);

-- One row per product: the latest AI summary of its reviews.
CREATE TABLE IF NOT EXISTS summaries (
    product_id    TEXT PRIMARY KEY REFERENCES products (product_id) ON DELETE CASCADE,
    summary       JSONB NOT NULL,                  -- the summary itself (pros, cons, etc.)
    review_count  INTEGER NOT NULL,                -- how many reviews it was based on
    model         TEXT NOT NULL,                   -- which model wrote it
    generated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
