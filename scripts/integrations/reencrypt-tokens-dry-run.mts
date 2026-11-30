/**
 * Dry-run only. Prints ciphertext version counts. Does not decrypt, write, or connect to a database.
 * Usage: node --import tsx scripts/integrations/reencrypt-tokens-dry-run.mts 'v1:...' 'v2:kid:...'
 */
import { reencryptPlan } from "../../lib/integrations/accounting/crypto";

const plan = reencryptPlan(process.argv.slice(2));
console.log(JSON.stringify(plan));
if (plan.writes !== false) throw new Error("dry-run must not write");
