// How hard an HQ task is, for routing: a "simple" task may be built by the local
// model, a "hard" one only by the subscription agents. The planner proposes it
// with a "Difficulty: simple|hard" line; this module overrides the proposal
// mechanically, and only ever towards "hard".
//
// Simple: copy or text changes, renames, a small fix in one file, tests for code
// that exists, a first-pass review. Hard: anything else, and always more than
// two files or any path below. Missing or unknown is hard.
export const levels=['simple','hard'];
export const maxSimpleFiles=2;
// Money, stock, tax, sign-in and access, database changes, server routes, build
// and deployment settings. Matched case-insensitively anywhere in the path, so
// some harmless paths count too ("syntax" contains "tax"): that only makes a task
// hard. The repository had no such list; route() in plan.mjs already treated
// lib/server/ and app/api/ as backend work.
export const sensitivePaths=[
 // money and tax
 /pay|invoice|billing|pric(?:e|ing)|ledger|financ|tax|gst|hsn|voucher|refund|wallet|money|tally|account|credit|amount|cost|discount/i,
 // stock and orders
 /inventor|stock|warehouse|purchase|sales|order|reconcil|receipt|return/i,
 // sign-in, access and secrets
 /auth|login|password|session|permission|rbac|token|secret|security|middleware|access|role|enrol|device/i,
 // database, migrations and schema
 /migrat|schema|prisma|supabase|\.sql$|database|(?:^|\/)db(?:\/|\.)/i,
 // server routes and build or deployment settings
 /^lib\/server\/|^app\/api\/|package\.json$|lock\.(?:json|yaml)$|yarn\.lock$|next\.config|vercel\.json|tsconfig|eslint|^scripts\/ci\//i
];
export const sensitive=path=>sensitivePaths.some(p=>p.test(path));
// The difficulty that counts: the proposal, unless the files make it hard.
export function difficulty(proposed,files){
 if(proposed!=='simple')return 'hard';
 if(!Array.isArray(files)||!files.length||files.length>maxSimpleFiles||files.some(sensitive))return 'hard';
 return 'simple';
}
