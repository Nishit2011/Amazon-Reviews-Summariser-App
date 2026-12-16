# Review Summariser

AI-written review summaries for real products, built on the public **Amazon Reviews 2023** dataset (McAuley Lab, UCSD). A listing page shows products by category; each product page shows its reviews with an AI summary of pros and cons above them, where every point links back to the reviews that support it.

```
raw JSONL (~10M reviews)
   │  DuckDB: clean HTML, fix prices, de-duplicate, join      sql/02_clean.sql
   ▼
PostgreSQL (products, reviews, summaries)                    sql/03_*.sql, 05_product_stats.sql
   │
   │  Claude Message Batches                                  src/summarise.js
   │    ≤ 50 reviews : one "direct" summary request
   │    > 50 reviews : map  – a small model pulls aspects from a star-balanced sample
   │                   count – code tallies aspects and picks quotes
   │                   reduce – the model writes the final summary
   ▼
Quality checks                                                src/check-counts.js, judge.js, spot-check.js
   │  counts in code · LLM-as-judge faithfulness · side-by-side human spot check
   ▼
Next.js site  ◄── Neon Postgres (only what the site needs)    web/, src/copy-to-cloud.js
```

## Design decisions

- **Clean data with DuckDB, serve it from Postgres.** DuckDB chews through the compressed raw files on a laptop and spills to disk instead of running out of memory; Postgres with the right indexes serves the listing and product pages. Indexes are built once after the bulk load, and review counts are precomputed so no request counts millions of rows.
- **Map-reduce for big products.** Long products don't fit in one prompt. A cheap model extracts aspects from a sample balanced across star ratings (so the 1-star voices aren't drowned out), code counts them, and only the top aspects and representative quotes go to the writing step.
- **Batches for cost.** All summarisation and judging runs through the Message Batches API at half price. Jobs are saved to disk, so a run can be resumed later, and a dry run prints the cost before anything is sent.
- **Summaries must be backed by reviews.** Each pro and con cites review ids. Code drops ids the model was never given, a second model checks each point against the reviews it cites, and a generated HTML page supports a human spot check of the riskiest summaries.
- **Ship only what the site needs.** The full local database is about 5.7 GB; the cloud copy holds only products with summaries, their reviews and the summaries themselves, with reviewer ids left out.

## Stack

Node.js · Anthropic API (Message Batches) · DuckDB · PostgreSQL / Neon · Next.js · TypeScript

## Run it

```bash
npm install
# 1. Download review and metadata files for your chosen categories into data/raw/
duckdb -c ".read sql/02_clean.sql"                 # clean and join → parquet
psql -f sql/03_schema.sql && psql -f sql/03_load.sql && psql -f sql/03_indexes.sql
node src/run-sql.js sql/05_product_stats.sql

# 2. Summarise (needs ANTHROPIC_API_KEY)
node src/summarise.js start --category Video_Games --limit 20 --wait

# 3. Check the summaries
node src/judge.js start --dry-run
node src/spot-check.js

# 4. Website
cd web && npm install && npm run dev               # http://localhost:3001
```

Model choices and limits live in [`src/config.js`](./src/config.js).
