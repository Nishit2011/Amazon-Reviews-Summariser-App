// One Postgres connection pool for the whole app (server only).
//   On Vercel: DATABASE_URL is the Neon connection string (set in the project).
//   Locally:   no DATABASE_URL → the Step 3 database, password from ~/.pgpass.
import { Pool, types } from "pg";

// Timestamps as ISO strings, the same shape the JSON API sends.
types.setTypeParser(types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());

const globalForPool = globalThis as unknown as { pool?: Pool };

export const pool =
  globalForPool.pool ??
  new Pool(
    process.env.DATABASE_URL
      ? // Serverless functions each hold their own pool: keep it small.
        { connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 10_000 }
      : { host: "localhost", port: 5432, database: "review_summariser", user: "review_app", max: 4 },
  );
// Dev mode reloads modules on every edit: reuse the pool instead of leaking one.
if (process.env.NODE_ENV !== "production") globalForPool.pool = pool;
