import type { Job } from "@/lib/production/workspace";
import { getQrMatrix } from "@/lib/scannable-codes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { productionLocalDB, productionRows } from "@/lib/server/production-workspace";

/**
 * Job issue slip — the document a karigar used to receive on paper.
 *
 * Built from the recorded Production job (never a draft) with external-facing
 * fields only. Excluded on purpose: internal job notes, stock costs, payments
 * and balances, other workers' jobs. The same PDF is used for Print and Share,
 * so both always match. Generating it never records anything.
 */

export type SlipModel = {
  shop: string;
  branch: string | null;
  reference: string;
  revision: number;
  issuedAt: string | null;
  generatedAt: string;
  worker: string;
  process: string;
  due: string | null;
  sent: { name: string; code: string; quantity: number; unit: string }[];
  expected: { name: string; code: string; quantity: number; unit: string }[] | null;
  instructions: string;
  rate: string;
  references: { mime: string; bytes: Uint8Array }[];
  referenceCount: number;
  amendments?: { revision: number; accepted: boolean; declined: boolean; pieces: string[]; instructions: string; originalInstructions: string; recordedAt: string }[];
  orderGroups?: {reference:string;materials:SlipModel['sent'];expected:SlipModel['sent'];instructions:string}[];
};

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function rateText(job: Job) {
  if (job.rate.status !== "agreed" || job.rate.rate === null) return "Rate to be agreed with the shop";
  return job.rate.basis === "accepted" ? `${money(job.rate.rate)} per accepted piece` : `${money(job.rate.rate)} for this job`;
}

const PRODUCTION_BUCKET = "threadflo-production-private";

async function referenceImages(group: string, job: Job) {
  const ids = job.references.map((u) => /id=([0-9a-f-]{36})/i.exec(u)?.[1]).filter(Boolean).slice(0, 4) as string[];
  const out: { mime: string; bytes: Uint8Array }[] = [];
  for (const id of ids) {
    const [asset] = await productionRows("media_assets", { id, business_group_id: group });
    if (!asset || asset.purpose !== "job_issue" || asset.metadata?.job !== job.id || !/^image\/(jpeg|png)$/.test(asset.mime_type)) continue;
    if (productionLocalDB()) {
      if (asset.metadata?.localFixtureBytes) out.push({ mime: asset.mime_type, bytes: new Uint8Array(Buffer.from(asset.metadata.localFixtureBytes, "base64")) });
      continue;
    }
    const { data } = await createSupabaseAdminClient().storage.from(PRODUCTION_BUCKET).download(asset.storage_url);
    if (data) out.push({ mime: asset.mime_type, bytes: new Uint8Array(await data.arrayBuffer()) });
  }
  return { images: out, count: job.references.length };
}

export async function slipModel(detail: { job: Job; workers: { id: string; name: string }[]; entities: { id: string; name: string }[]; events: { event_type: string; created_at: string }[] }, group: string, shop: string): Promise<SlipModel> {
  const job = detail.job;
  const issued = detail.events.find((e) => e.event_type === "issue");
  const refs = await referenceImages(group, job);
  const line = (l: { name: string; code: string; quantity: number; unit: string }) => ({ name: l.name, code: l.code, quantity: l.quantity, unit: l.unit });
  return {
    shop,
    branch: detail.entities.find((e) => e.id === job.entity)?.name ?? null,
    reference: job.reference,
    revision: job.revision,
    issuedAt: issued?.created_at ? new Date(issued.created_at).toISOString() : null,
    generatedAt: new Date().toISOString(),
    worker: detail.workers.find((w) => w.id === job.worker)?.name || "Job worker",
    process: job.process,
    due: job.due || null,
    sent: job.inputs.map(line),
    expected: job.mode === "different" ? job.outputs.map(line) : null,
    instructions: job.instructions || "",
    rate: rateText(job),
    references: refs.images,
    referenceCount: refs.count,
    orderGroups:job.orderGroups?.map(group=>({reference:group.snapshot.name||group.snapshot.reference,materials:job.inputs.filter(i=>i.orderGroupId===group.id).map(line),expected:group.snapshot.items.map(i=>({name:i.description,code:'',quantity:i.quantity,unit:i.unit})),instructions:group.snapshot.items.map(i=>`${i.description} · instruction v${i.instructions.version}: ${i.instructions.text}`).join('\n')})),
  };
}

// Public, immutable font bytes; cached per process.
const fonts = new Map<string, Promise<Uint8Array>>();
export function documentFont(origin: string, path: string) {
  let p = fonts.get(path);
  if (!p) {
    // Local file first; over HTTP where public/ isn't bundled with the server function.
    p = import("node:fs/promises")
      .then((fs) => fs.readFile(`${process.cwd()}/public${path}`))
      .then((b) => new Uint8Array(b))
      .catch(() => fetch(new URL(path, origin)).then(async (r) => {
        if (!r.ok) throw Error("Slip font unavailable");
        return new Uint8Array(await r.arrayBuffer());
      }));
    p.catch(() => fonts.delete(path));
    fonts.set(path, p);
  }
  return p;
}

const date = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "Not set");

export async function slipPdf(m: SlipModel, origin: string): Promise<Uint8Array> {
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([import("pdf-lib"), import("@pdf-lib/fontkit")]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`Job issue slip ${m.reference}`);
  pdf.setCreator("Threadflo");
  const [sans, serif] = await Promise.all([
    documentFont(origin, m.amendments?.length ? "/fonts/threadflo/Manrope-Receipt-Regular.ttf" : "/fonts/threadflo/Inter-VariableFont.ttf").then((b) => pdf.embedFont(b)),
    documentFont(origin, "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf").then((b) => pdf.embedFont(b, { subset: true })),
  ]);
  const W = 420, H = 595, M = 28; // A5 portrait
  const ink = rgb(26 / 255, 26 / 255, 46 / 255), muted = rgb(69 / 255, 73 / 255, 94 / 255), rule = rgb(0.86, 0.85, 0.82), brand = rgb(139 / 255, 158 / 255, 196 / 255);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h < M + 10) {
      page = pdf.addPage([W, H]);
      y = H - M;
      text(`${m.reference} · continued`, 8, { color: muted });
    }
  };
  function wrap(s: string, size: number, f = sans, width = W - 2 * M) {
    const words = s.replace(/\s+/g, " ").trim().split(" ");
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && cur) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  function text(s: string, size = 9.5, o: { f?: typeof sans; color?: typeof ink; x?: number; width?: number } = {}) {
    for (const l of wrap(s, size, o.f || sans, o.width)) {
      ensure(size + 4);
      page.drawText(l, { x: o.x ?? M, y: y - size, size, font: o.f || sans, color: o.color || ink });
      y -= size + 4;
    }
  }
  const hr = (gap = 8) => {
    y -= gap / 2;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rule });
    y -= gap / 2;
  };

  // Header + QR (encodes the job reference only, never a link with access).
  page.drawRectangle({ x: M, y: H - M - 3, width: W - 2 * M, height: 3, color: brand });
  y -= 10;
  const qr = getQrMatrix(`THREADFLO JOB ${m.reference}`);
  const cell = 64 / qr.length;
  qr.forEach((row, r) => row.forEach((on, c) => { if (on) page.drawRectangle({ x: W - M - 64 + c * cell, y: y - 64 + (qr.length - 1 - r) * cell, width: cell, height: cell, color: ink }); }));
  text(m.shop, 13, { f: serif, width: W - 2 * M - 76 });
  if (m.branch) text(m.branch, 8.5, { color: muted, width: W - 2 * M - 76 });
  y -= 4;
  text("JOB ISSUE SLIP", 9, { color: muted });
  text(m.reference, 15, { f: serif, width: W - 2 * M - 76 });
  y = Math.min(y, H - M - 84);
  hr(10);

  const row = (label: string, value: string) => {
    ensure(26);
    page.drawText(label, { x: M, y: y - 8, size: 7.5, font: sans, color: muted });
    y -= 11;
    text(value, 10);
    y -= 2;
  };
  row("Job worker", m.worker);
  row("Work", m.process || "Not set");
  const half = (W - 2 * M) / 2;
  ensure(30);
  page.drawText("Issued", { x: M, y: y - 8, size: 7.5, font: sans, color: muted });
  page.drawText("Due", { x: M + half, y: y - 8, size: 7.5, font: sans, color: muted });
  y -= 11;
  page.drawText(date(m.issuedAt), { x: M, y: y - 10, size: 10, font: sans, color: ink });
  page.drawText(date(m.due), { x: M + half, y: y - 10, size: 10, font: sans, color: ink });
  y -= 18;
  hr(10);

  const table = (title: string, rows: SlipModel["sent"]) => {
    text(title, 8.5, { color: muted });
    y -= 2;
    for (const r of rows) {
      ensure(18);
      const qty = `${Math.round(r.quantity * 1000) / 1000} ${r.unit}`;
      const qw = sans.widthOfTextAtSize(qty, 10);
      const nameLines = wrap(`${r.name}${r.code && r.code !== r.name ? ` · ${r.code}` : ""}`, 10, sans, W - 2 * M - qw - 16);
      page.drawText(qty, { x: W - M - qw, y: y - 10, size: 10, font: sans, color: ink });
      for (const l of nameLines) {
        page.drawText(l, { x: M, y: y - 10, size: 10, font: sans, color: ink });
        y -= 14;
      }
      page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.4, color: rule });
      y -= 2;
    }
    y -= 4;
  };
  if(m.orderGroups?.length){
    for(const group of m.orderGroups){
      text(group.reference,11);table('Materials handed over',group.materials);table('Expected back · plan',group.expected);
      if(group.instructions.trim())text(group.instructions,9);
      hr(8);
    }
  }else{
    table(m.expected ? "Material given" : "Pieces given", m.sent);
    if (m.expected) table("To return", m.expected);
  }

  if (m.instructions.trim()) {
    text("Instructions", 8.5, { color: muted });
    text(m.instructions, 10);
    y -= 4;
  }
  for (const amendment of m.amendments || []) {
    hr(10);
    text(`Revision ${amendment.revision} · ${amendment.accepted ? "ACCEPTED AMENDMENT" : amendment.declined ? "DECLINED · RETURN TO BOUTIQUE" : "PENDING REQUEST · NOT EFFECTIVE"}`, 10);
    text(`Selected original pieces: ${amendment.pieces.join(", ")}`, 9);
    text(`Original instructions preserved: ${amendment.originalInstructions || "No additional text"}`, 9);
    text(`Requested instructions: ${amendment.instructions}`, 10);
    text(`${amendment.accepted ? "Acceptance recorded" : amendment.declined ? "Refusal recorded" : "Requested"} ${date(amendment.recordedAt)}`, 8.5, { color: muted });
    if (!amendment.accepted) text("Original Job Issue and previously accepted amendments remain effective. This request does not authorise revised work, move custody, or change charges.", 9);
  }
  if (m.references.length) {
    text("Reference", 8.5, { color: muted });
    const size = (W - 2 * M - 3 * 8) / 4;
    ensure(size + 6);
    let x = M;
    for (const ref of m.references) {
      try {
        const img = ref.mime === "image/png" ? await pdf.embedPng(ref.bytes) : await pdf.embedJpg(ref.bytes);
        const fit = img.scaleToFit(size, size);
        page.drawImage(img, { x, y: y - fit.height, width: fit.width, height: fit.height });
      } catch {
        page.drawRectangle({ x, y: y - size, width: size, height: size, borderColor: rule, borderWidth: 0.6 });
      }
      x += size + 8;
    }
    y -= size + 8;
  } else if (m.referenceCount) {
    text(`${m.referenceCount} reference photo${m.referenceCount === 1 ? "" : "s"} attached in Threadflo.`, 8.5, { color: muted });
  }
  hr(8);
  row("Rate", m.rate);

  // Acknowledgment.
  ensure(60);
  y -= 18;
  page.drawLine({ start: { x: M, y }, end: { x: M + half - 16, y }, thickness: 0.6, color: ink });
  page.drawLine({ start: { x: M + half, y }, end: { x: W - M, y }, thickness: 0.6, color: ink });
  y -= 10;
  page.drawText("Received by (job worker)", { x: M, y, size: 7.5, font: sans, color: muted });
  page.drawText("Date", { x: M + half, y, size: 7.5, font: sans, color: muted });

  // Footer on every page: revision and generation time distinguish reissued slips.
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(`${m.reference} · Revision ${m.revision} · Generated ${new Date(m.generatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${i + 1}/${pages.length}`, { x: M, y: 14, size: 6.5, font: sans, color: muted });
  });
  return pdf.save();
}
