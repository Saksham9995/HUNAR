import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";
import { seedIfEmpty } from "./seed";
import { syncAllSqliteToSupabase } from "./supabase-sync";

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

async function pushSeedToSupabase() {
  loadLocalEnv();
  getDb();
  seedIfEmpty(false);
  await syncAllSqliteToSupabase();
  console.log("✅ Successfully synced all Hunar tables & worker_documents to Supabase Postgres!");
}

pushSeedToSupabase().catch((err) => {
  console.error("❌ Supabase seed error:", err.message);
  process.exit(1);
});
