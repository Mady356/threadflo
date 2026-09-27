import type { AppRole } from "@/lib/auth-types";
import { canAccessFunction, type FunctionKey } from "@/lib/function-access";
import { factValue, predictionValue, type ResolvedKnowledge } from "@/lib/intelligence/knowledge";

export type LedgerProduct = { id: string; title: string; code: string | null; quantity: number; location: string | null };
export type LedgerPurchase = { id: string; productId: string; invoiceNumber: string | null; quantity: number; rate: number; date: string | null };
export type LedgerSale = { id: string; productId: string; quantity: number; amount: number; date: string | null };
export type LedgerJob = { id: string; productId: string; status: string; quantityWithKarigar: number; partyName: string | null };
export type LedgerMovement = { id: string; productId: string; type: string; quantity: number };
export type BusinessLedger = {
  businessId: string;
  loaded: { stock: boolean; purchases: boolean; sales: boolean; jobs: boolean; movements: boolean };
  products: LedgerProduct[];
  purchases: LedgerPurchase[];
  sales: LedgerSale[];
  jobs: LedgerJob[];
  movements: LedgerMovement[];
};

export type AskReference = { type: string; id: string; label: string };
export type AskReply = {
  text: string;
  references: AskReference[];
  productId: string | null;
  usedKnowledge: boolean;
  usedLedger: boolean;
  followUps: string[];
};

const TOOL_PERMISSION: Record<string, FunctionKey> = {
  product: "view_product_passport",
  stock: "stock_verification",
  purchases: "purchase_entry",
  sales: "sales_entry",
  jobs: "job_issue",
  movements: "view_product_ledger",
};

export function emptyLedger(businessId: string): BusinessLedger {
  return { businessId, loaded: { stock: false, purchases: false, sales: false, jobs: false, movements: false }, products: [], purchases: [], sales: [], jobs: [], movements: [] };
}

function allowed(role: AppRole, tool: keyof typeof TOOL_PERMISSION) {
  return canAccessFunction(role, TOOL_PERMISSION[tool]);
}

function findProduct(ledger: BusinessLedger, question: string, hinted?: string | null) {
  if (hinted) return ledger.products.find((product) => product.id === hinted) || { id: hinted, title: "Selected product", code: null, quantity: 0, location: null };
  const q = question.toLowerCase();
  return ledger.products.find((product) => q.includes(product.title.toLowerCase()) || (product.code && q.includes(product.code.toLowerCase()))) || null;
}

function attributeSentence(resolved: ResolvedKnowledge | null, attribute: string, label: string) {
  if (!resolved) return `${label} is not on file for this product.`;
  const fact = factValue(resolved, attribute);
  if (resolved.facts[attribute]?.status === "conflict") return `${label} has two verified values that disagree. Both are kept until someone chooses one.`;
  if (fact) return `The verified ${label.toLowerCase()} is ${fact}.`;
  const prediction = predictionValue(resolved, attribute);
  if (prediction?.value) return `A model suggested ${label.toLowerCase()} “${prediction.value}”. That has not been verified.`;
  return `${label} is unknown. A photograph does not establish it.`;
}

export function answerFromRecords(input: {
  question: string;
  role: AppRole;
  actorBusinessId: string;
  requestedBusinessId?: string | null;
  ledger: BusinessLedger;
  knowledge: ResolvedKnowledge | null;
  previousProductId?: string | null;
}): AskReply {
  if (input.requestedBusinessId && input.requestedBusinessId !== input.actorBusinessId) {
    return { text: "That question is about another business. I can only use your own records.", references: [], productId: null, usedKnowledge: false, usedLedger: false, followUps: [] };
  }
  if (input.ledger.businessId !== input.actorBusinessId) {
    return { text: "Those records are outside this business.", references: [], productId: null, usedKnowledge: false, usedLedger: false, followUps: [] };
  }
  const q = input.question.toLowerCase();
  const followUp = /^(and |what about|how about|its |the same)/i.test(input.question.trim());
  const product = findProduct(input.ledger, input.question, followUp ? input.previousProductId : input.previousProductId && !findProduct(input.ledger, input.question, null) ? input.previousProductId : null);
  const productId = product?.id || input.knowledge?.productId || input.previousProductId || null;
  const references: AskReference[] = product ? [{ type: "product", id: product.id, label: product.title }] : productId && input.knowledge ? [{ type: "product", id: productId, label: "Selected product" }] : [];
  const parts: string[] = [];
  let usedKnowledge = false;
  let usedLedger = false;

  const wantsAttribute = /neckline|collar|color|colour|fabric|sleeve|border|motif|category|type/.test(q);
  if (wantsAttribute || /this product|this garment|the product/.test(q)) {
    if (!allowed(input.role, "product")) return { text: "Your role cannot open product details.", references: [], productId: null, usedKnowledge: false, usedLedger: false, followUps: [] };
    usedKnowledge = true;
    if (/fabric/.test(q)) parts.push(attributeSentence(input.knowledge, "fabric_composition", "Fabric composition"));
    if (/neckline|collar/.test(q)) parts.push(attributeSentence(input.knowledge, "neckline", "Neckline"));
    if (/colou?r/.test(q)) parts.push(attributeSentence(input.knowledge, "dominant_color", "Colour"));
    if (/sleeve/.test(q)) parts.push(attributeSentence(input.knowledge, "sleeve_length", "Sleeve length"));
    if (/border|decorat|embroider|print/.test(q)) parts.push(attributeSentence(input.knowledge, "decorative_style", "Decoration"));
    if (!parts.length) parts.push(attributeSentence(input.knowledge, "category", "Category"));
  }

  if (/stock|on hand|available|quantity/.test(q)) {
    if (!allowed(input.role, "stock")) return { text: "Your role cannot see stock quantities.", references, productId, usedKnowledge, usedLedger: false, followUps: [] };
    if (!input.ledger.loaded.stock) parts.push("Stock records are not loaded on this server, so I will not guess a quantity.");
    else if (product && input.ledger.products.some((row) => row.id === product.id)) {
      usedLedger = true;
      parts.push(`${product.title} has ${product.quantity} on hand${product.location ? ` at ${product.location}` : ""}.`);
      references.push({ type: "stock", id: product.id, label: `${product.title} stock` });
    } else parts.push("No stock row matched that product.");
  }

  if (/purchase|bought|invoice|supplier bill/.test(q)) {
    if (!allowed(input.role, "purchases")) return { text: "Your role cannot see purchase history.", references, productId, usedKnowledge, usedLedger, followUps: [] };
    if (!input.ledger.loaded.purchases) parts.push("Purchase records are not loaded on this server.");
    else {
      const rows = input.ledger.purchases.filter((row) => !productId || row.productId === productId);
      usedLedger = true;
      if (!rows.length) parts.push("No purchase is recorded for that product.");
      else parts.push(rows.slice(0, 5).map((row) => `Purchase ${row.invoiceNumber || row.id}: ${row.quantity} at ${row.rate}${row.date ? ` on ${row.date}` : ""}.`).join(" "));
      rows.slice(0, 3).forEach((row) => references.push({ type: "purchase", id: row.id, label: row.invoiceNumber || row.id }));
    }
  }

  if (/sale|sold/.test(q)) {
    if (!allowed(input.role, "sales")) return { text: "Your role cannot see sales.", references, productId, usedKnowledge, usedLedger, followUps: [] };
    if (!input.ledger.loaded.sales) parts.push("Sales records are not loaded on this server.");
    else {
      const rows = input.ledger.sales.filter((row) => !productId || row.productId === productId);
      usedLedger = true;
      const qty = rows.reduce((sum, row) => sum + row.quantity, 0);
      const amount = rows.reduce((sum, row) => sum + row.amount, 0);
      parts.push(rows.length ? `Recorded sales: ${qty} pieces, amount ${amount}.` : "No sale is recorded for that product.");
      rows.slice(0, 3).forEach((row) => references.push({ type: "sale", id: row.id, label: row.id }));
    }
  }

  if (/job|karigar|production|outstanding/.test(q)) {
    if (!allowed(input.role, "jobs")) return { text: "Your role cannot see production jobs.", references, productId, usedKnowledge, usedLedger, followUps: [] };
    if (!input.ledger.loaded.jobs) parts.push("Production jobs are not loaded on this server.");
    else {
      const rows = input.ledger.jobs.filter((row) => !productId || row.productId === productId);
      usedLedger = true;
      if (!rows.length) parts.push("No open production job is recorded for that product.");
      else parts.push(rows.map((row) => `Job ${row.id} is ${row.status}, with ${row.quantityWithKarigar} still out${row.partyName ? ` at ${row.partyName}` : ""}.`).join(" "));
      rows.forEach((row) => references.push({ type: "job", id: row.id, label: row.id }));
    }
  }

  if (/return|movement|transfer/.test(q)) {
    if (!allowed(input.role, "movements")) return { text: "Your role cannot see stock movements.", references, productId, usedKnowledge, usedLedger, followUps: [] };
    if (!input.ledger.loaded.movements) parts.push("Stock movements are not loaded on this server.");
    else {
      const rows = input.ledger.movements.filter((row) => !productId || row.productId === productId);
      usedLedger = true;
      parts.push(rows.length ? rows.slice(0, 5).map((row) => `${row.type} ${row.quantity} (${row.id}).`).join(" ") : "No matching stock movement is recorded.");
      rows.slice(0, 3).forEach((row) => references.push({ type: "movement", id: row.id, label: row.type }));
    }
  }

  if (!parts.length) {
    return { text: "I can look up a product’s verified details, stock, purchases, sales, jobs, and movements. I can’t post a transaction from a question.", references, productId, usedKnowledge: false, usedLedger: false, followUps: ["What is the verified neckline?", "How many are in stock?"] };
  }
  return { text: parts.join(" "), references, productId, usedKnowledge, usedLedger, followUps: ["What else is verified on this product?"] };
}
