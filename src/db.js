import pg from "pg";

// Same database as Step 3. The password is read from ~/.pgpass, like psql does.
export const pool = new pg.Pool({
  host: process.env.PGHOST ?? "localhost",
  port: Number(process.env.PGPORT ?? 5432),
  database: process.env.PGDATABASE ?? "review_summariser",
  user: process.env.PGUSER ?? "review_app",
  max: 4,
});
