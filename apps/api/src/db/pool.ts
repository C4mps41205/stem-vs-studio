import { Pool } from "pg";
import { loadEnv } from "../config.js";

const env = loadEnv();

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
});

export async function closePool(): Promise<void> {
  await pool.end();
}
