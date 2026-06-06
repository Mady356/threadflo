import { readFileSync } from "node:fs";

const sql = readFileSync("supabase/seed_generic_store.sql", "utf8");
console.log("Generic Satvaseekr seed: Ambala Fashion");
console.log("Run this SQL after migrations in Supabase:");
console.log("supabase/seed_generic_store.sql");
console.log(JSON.stringify({ bytes: sql.length, business: "Ambala Fashion", mode: "generic-store" }, null, 2));
