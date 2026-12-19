import "dotenv/config";
import { readFile } from "node:fs/promises";
import { Client } from "pg";

async function main() {
  const connectionString = process.env.SUPABASE_DB_URL?.trim();
  if (!connectionString) {
    throw new Error("SUPABASE_DB_URL must be set before applying the schema.");
  }

  const schemaPath = new URL("../supabase/schema.sql", import.meta.url);
  const sql = await readFile(schemaPath, "utf8");
  const client = new Client({
    connectionString,
    ssl: connectionString.includes("sslmode=disable") ? false : { rejectUnauthorized: false },
  });

  await client.connect();
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("commit");
    console.log("Supabase schema applied successfully.");
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {}
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Schema apply failed:", error.code || "", error.message || error);
  process.exitCode = 1;
});
