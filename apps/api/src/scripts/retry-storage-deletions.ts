import { closePool, pool } from "../db/pool.js";
import { deleteObjectsByPrefix } from "../lib/s3.js";

async function main() {
  const result = await pool.query<{ id: string; object_prefix: string }>(
    `SELECT id,object_prefix
     FROM pending_storage_deletions
     WHERE completed_at IS NULL
     ORDER BY created_at
     LIMIT 100`
  );
  for (const row of result.rows) {
    try {
      const deleted = await deleteObjectsByPrefix(row.object_prefix);
      await pool.query(`UPDATE pending_storage_deletions SET completed_at=NOW() WHERE id=$1`, [
        row.id,
      ]);
      process.stdout.write(`cleaned ${row.object_prefix}: ${deleted} object(s)\n`);
    } catch (error) {
      process.stderr.write(
        `cleanup failed for ${row.object_prefix}: ${
          error instanceof Error ? error.message : String(error)
        }\n`
      );
    }
  }
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
