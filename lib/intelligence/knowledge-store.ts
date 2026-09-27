import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveKnowledge, type KnowledgeClaim, type KnowledgeScope, type SourceKind, type VerificationStatus } from "@/lib/intelligence/knowledge";

export type NewClaim = {
  businessId: string;
  productId: string;
  variantId?: string | null;
  scope?: KnowledgeScope;
  scopeKey?: string | null;
  attribute: string;
  value: string | null;
  sourceKind: SourceKind;
  sourceRecordId?: string | null;
  sourceImageId?: string | null;
  modelId?: string | null;
  modelVersion?: string | null;
  preprocessingVersion?: string | null;
  originalPrediction?: string | null;
  modelOutput?: string | null;
  rejectionReason?: string | null;
  verificationStatus?: VerificationStatus;
  verifiedBy?: string | null;
  createdAt?: string;
};

type FileShape = { claims: KnowledgeClaim[]; conversations: ConversationTurn[] };

export type ConversationTurn = {
  id: string;
  businessId: string;
  userId: string | null;
  conversationId: string;
  question: string;
  answer: string;
  productId: string | null;
  createdAt: string;
};

const EMPTY: FileShape = { claims: [], conversations: [] };

export function knowledgeDir() {
  return process.env.THREADFLO_KNOWLEDGE_DIR || path.join(process.cwd(), ".data", "knowledge");
}

async function load(file: string): Promise<FileShape> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as FileShape;
    return { claims: parsed.claims || [], conversations: parsed.conversations || [] };
  } catch {
    return { claims: [], conversations: [] };
  }
}

async function save(file: string, data: FileShape) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data));
  await rename(temporary, file);
}

export function createKnowledgeStore(dir = knowledgeDir()) {
  const file = path.join(dir, "claims.json");
  return {
    file,
    async add(input: NewClaim) {
      const data = await load(file);
      const now = input.createdAt || new Date().toISOString();
      const claim: KnowledgeClaim = {
        id: randomUUID(),
        businessId: input.businessId,
        productId: input.productId,
        variantId: input.variantId || null,
        scope: input.scope || "product",
        scopeKey: input.scopeKey || null,
        attribute: input.attribute,
        value: input.value,
        sourceKind: input.sourceKind,
        sourceRecordId: input.sourceRecordId || null,
        sourceImageId: input.sourceImageId || null,
        modelId: input.modelId || null,
        modelVersion: input.modelVersion || null,
        preprocessingVersion: input.preprocessingVersion || null,
        originalPrediction: input.originalPrediction ?? null,
        modelOutput: input.modelOutput ?? null,
        rejectionReason: input.rejectionReason ?? null,
        verificationStatus: input.verificationStatus || (input.sourceKind === "verified_fact" ? "human_verified" : "unreviewed"),
        createdAt: now,
        verifiedAt: input.verificationStatus === "human_verified" || input.sourceKind === "verified_fact" ? now : null,
        verifiedBy: input.verifiedBy || null,
      };
      if (claim.sourceKind === "verified_fact" && claim.verificationStatus !== "human_verified") {
        throw new Error("A verified fact needs an explicit human verification.");
      }
      data.claims.push(claim);
      await save(file, data);
      return claim;
    },
    async correct(input: { businessId: string; productId: string; attribute: string; value: string; originalPrediction?: string | null; sourceImageId?: string | null; sourceRecordId?: string | null; modelId?: string | null; modelVersion?: string | null; verifiedBy?: string | null; variantId?: string | null; scope?: KnowledgeScope; scopeKey?: string | null }) {
      return this.add({
        ...input,
        sourceKind: "verified_fact",
        verificationStatus: "human_verified",
        originalPrediction: input.originalPrediction ?? null,
      });
    },
    async claims(businessId: string) {
      const data = await load(file);
      return data.claims.filter((claim) => claim.businessId === businessId);
    },
    async resolve(businessId: string, productId: string, variantId: string | null = null) {
      return resolveKnowledge(await this.claims(businessId), businessId, productId, variantId);
    },
    async rebindProduct(businessId: string, fromProductId: string, toProductId: string) {
      if (fromProductId === toProductId) return 0;
      const data = await load(file);
      let moved = 0;
      for (const claim of data.claims) {
        if (claim.businessId !== businessId) continue;
        if (claim.productId === fromProductId) {
          claim.productId = toProductId;
          moved += 1;
        }
      }
      await save(file, data);
      return moved;
    },
    async rememberTurn(turn: Omit<ConversationTurn, "id" | "createdAt"> & { createdAt?: string }) {
      const data = await load(file);
      const saved: ConversationTurn = { ...turn, id: randomUUID(), createdAt: turn.createdAt || new Date().toISOString() };
      data.conversations.push(saved);
      await save(file, data);
      return saved;
    },
    async conversation(businessId: string, conversationId: string) {
      const data = await load(file);
      return data.conversations.filter((turn) => turn.businessId === businessId && turn.conversationId === conversationId);
    },
  };
}

export type KnowledgeStore = ReturnType<typeof createKnowledgeStore>;

void EMPTY;
