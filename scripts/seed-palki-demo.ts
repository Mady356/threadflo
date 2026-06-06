import { readFileSync } from "node:fs";

const sql = readFileSync("supabase/seed_palki_demo.sql", "utf8");
console.log("Optional Satvaseekr demo seed: Palki Group");
console.log("Run this SQL after migrations in Supabase:");
console.log("supabase/seed_palki_demo.sql");
console.log(JSON.stringify({ bytes: sql.length, business: "Palki Group", mode: "palki-demo" }, null, 2));
