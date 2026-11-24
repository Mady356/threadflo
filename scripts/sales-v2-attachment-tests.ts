import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import sharp from "sharp";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { verifyOrderAttachment } from "../lib/server/sales-order-attachments";
import { validOrderAttachment } from "../lib/threadflo/sales-order-attachments";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const doc = {
      id: randomUUID(),
      revision: 0,
      entity: id(3),
      customer: { id: id(200) },
      neededBy: "",
      lines: [
        {
          id: randomUUID(),
          kind: "custom",
          name: "Fictional custom garment",
          code: "REF-FIXTURE",
          colour: "Maroon",
          quantity: 5,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Make",
          instructions: "Full sleeves",
        },
      ],
    };
    const bytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const a = {
      id: randomUUID(),
      kind: "measurement",
      name: "fictional-measurements.png",
      mime: "image/png",
      size: bytes.length,
    };
    const request = {
      ...a,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      order: doc.id,
      line: doc.lines[0].id,
    };
    const reserve = (r = request, actor = id(9)) =>
      db.query<any>(
        "select sales_v2_attachment_reserve($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), actor, r],
      );
    assert(validOrderAttachment(a));
    assert(!validOrderAttachment({ ...a, mime: "text/html" }));
    await verifyOrderAttachment(bytes, request);
    await assert.rejects(
      verifyOrderAttachment(Buffer.from("not the original"), request),
      /differs from its reservation/,
    );
    const wrong = Buffer.from("<script>not media</script>");
    await assert.rejects(
      verifyOrderAttachment(wrong, {
        size: wrong.length,
        mime: "audio/wav",
        sha256: createHash("sha256").update(wrong).digest("hex"),
      }),
      /format does not match/,
    );
    const first = (await reserve()).rows[0].result;
    assert.equal(first.status, "uploading");
    assert.equal(first.local_fixture_bytes, undefined);
    assert.deepEqual((await reserve()).rows[0].result, first);
    await assert.rejects(
      reserve({ ...request, sha256: "f".repeat(64) }),
      /operation_changed/,
    );
    await assert.rejects(reserve(request, id(99999)), /scope_denied/);
    const save = (d: any, operation = randomUUID()) =>
      db.query<any>(
        "select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",
        [id(1), id(2), id(9), id(3), operation, d],
      );
    const withAttachment = {
      ...doc,
      lines: [{ ...doc.lines[0], attachments: [a] }],
    };
    await assert.rejects(
      save(withAttachment),
      /original_instruction_attachment_required/,
    );
    await db.query(
      "update sales_order_attachments set status='stored' where id=$1",
      [a.id],
    );
    await assert.rejects(
      db.query(
        "update sales_order_attachments set name='changed' where id=$1",
        [a.id],
      ),
      /original_attachment_immutable/,
    );
    await assert.rejects(
      db.query("delete from sales_order_attachments where id=$1", [a.id]),
      /original_attachment_immutable/,
    );
    await assert.rejects(
      save({
        ...withAttachment,
        lines: [
          {
            ...withAttachment.lines[0],
            attachments: [{ ...a, name: "spoofed" }],
          },
        ],
      }),
      /original_instruction_attachment_required/,
    );
    const operation = randomUUID(),
      saved = (await save(withAttachment, operation)).rows[0].result;
    assert.deepEqual(saved.order.lines[0].attachments, [a]);
    assert.deepEqual(
      (await save(withAttachment, operation)).rows[0].result,
      saved,
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_order_attachment_claims where order_id=$1",
          [doc.id],
        )
      ).rows[0].n,
      1,
    );
    const plan = (
      await db.query<any>(
        "select plan_production_lines($1,$2,$3,$4,$5,'Fictional media plan','Manufacturing','',$6) result",
        [
          id(1),
          id(2),
          id(3),
          id(9),
          randomUUID(),
          JSON.stringify([
            {
              orderId: doc.id,
              lineId: doc.lines[0].id,
              revision: 1,
              quantity: 2,
            },
          ]),
        ],
      )
    ).rows[0].result.order;
    const originalPlan = (
      await db.query<any>(
        "select document from production_orders where id=$1",
        [plan.id],
      )
    ).rows[0].document;
    const removed = {
      ...saved.order,
      lines: [{ ...saved.order.lines[0], attachments: [] }],
    };
    await assert.rejects(save(removed), /production_impact_review_required/);
    const impacts = (
      await db.query<any>(
        "select sales_v2_order_impact($1,$2,$3,$4,$5) result",
        [id(1), id(2), id(3), id(9), removed],
      )
    ).rows[0].result;
    assert.equal(impacts.length, 1);
    assert.deepEqual(impacts[0].requested.attachments, []);
    const revised = (
      await save({
        ...removed,
        productionImpactReview: {
          revision: 1,
          allocationIds: impacts.map((i: any) => i.allocationId),
        },
      })
    ).rows[0].result;
    assert.equal(revised.order.lines[0].instructionVersion, 2);
    assert.deepEqual(
      (
        await db.query<any>(
          "select document from production_orders where id=$1",
          [plan.id],
        )
      ).rows[0].document,
      originalPlan,
    );
    assert.deepEqual(
      (
        await db.query<any>(
          "select document#>'{lines,0,attachments}' attachments from sales_order_revisions where order_id=$1 and revision=1",
          [doc.id],
        )
      ).rows[0].attachments,
      [a],
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from sales_order_attachment_claims where order_id=$1",
          [doc.id],
        )
      ).rows[0].n,
      1,
      "Removal from a later revision does not remove original claims",
    );
    assert.equal(
      (
        await db.query<any>(
          "select count(*)::int n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname in ('sales_v2_attachment_reserve','sales_v2_keep_attachment','sales_v2_attachment_version') and p.prosecdef",
        )
      ).rows[0].n,
      0,
    );
    console.log(
      "PASS private SO attachments: scoped stable reservation, original hash/type verification, unverified/tampered/foreign rejection, immutable saved bytes, one claim, version history, Production impact review, unchanged original PRD, no new SECURITY DEFINER.",
    );
  } finally {
    await db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
