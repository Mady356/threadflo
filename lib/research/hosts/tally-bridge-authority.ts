import { createHash, randomBytes } from "node:crypto";
import { AuthorizationRequired } from "../contract";
import type { Db } from "../db";
import { liveStatus } from "../gate";
import type { JsonValue } from "../json";

export interface TallyResearchBinding {
  actorId: string;
  tenantId: string;
  businessId: string;
  provider: "tally.bridge";
  intentId: string;
  intentKind: "collection" | "connection_operation";
  connectionId: string;
  credentialEpoch: number;
  approvalId: string;
  erpConnectionId: string;
  deviceId: string;
  companyGuid: string;
}

export interface TallyBridgeAuthority {
  verifyInvocation(proof: string, requestSha256: string, request: JsonValue): Promise<TallyResearchBinding | null>;
  isCurrent(binding: TallyResearchBinding): Promise<boolean>;
}

export interface TallyInvocationIntent {
  kind: TallyResearchBinding["intentKind"];
  id: string;
  lease: string;
}

const digest = (proof: string) => createHash("sha256").update(proof).digest("hex");

/** The collector can ask the independent database authority to authorize a leased intent. */
export async function issueTallyInvocation(db: Db, intent: TallyInvocationIntent, origin: string, request: JsonValue) {
  const proof = randomBytes(32).toString("base64url");
  const { reference, live } = liveStatus();
  if (!live || !reference) throw new AuthorizationRequired("Bridge research is unavailable");
  const result = await db.query("select research.issue_tally_invocation($1,$2,$3,$4,$5,$6::jsonb,$7) as allowed",
    [intent.kind, intent.id, intent.lease, reference, origin, JSON.stringify(request), digest(proof)]);
  if (!result.rows[0]?.allowed) throw new AuthorizationRequired("The independent authority refused the Bridge invocation");
  return proof;
}

/** Use a separate, function-only login with no access to the web, worker or operational roles. */
export function createDatabaseTallyVerifier(db: Db) {
  return {
    async ready(reference: string) {
      return (await db.query("select research.tally_verifier_ready($1) as ok", [reference])).rows[0]?.ok === true;
    },
    async verifyInvocation(proof: string, _requestSha256: string, request: JsonValue) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(proof)) return null;
      // Pool.query autocommits consumption before any protected queue call.
      return (await db.query("select research.consume_tally_invocation($1,$2::jsonb) as binding",
        [digest(proof), JSON.stringify(request)])).rows[0]?.binding as TallyResearchBinding | null;
    },
    async isCurrent(binding: TallyResearchBinding) {
      if (!binding?.approvalId) return false;
      return (await db.query("select research.tally_invocation_current($1::jsonb) as ok", [JSON.stringify(binding)])).rows[0]?.ok === true;
    },
  } satisfies TallyBridgeAuthority & { ready(reference: string): Promise<boolean> };
}
