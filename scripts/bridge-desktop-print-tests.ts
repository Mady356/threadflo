import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  desktopLabelPage,
  desktopPrintPage,
  desktopPrintReview,
} from "../lib/bridge/desktop-print";
import { printJobAction, removePrinter } from "../lib/bridge/service";
import { MemoryBridgeStore, setBridgeStore } from "../lib/bridge/store";
import type {
  BridgeContext,
  BridgeDeviceRow,
  PrintJobRow,
} from "../lib/bridge/types";

const store = new MemoryBridgeStore();
setBridgeStore(store);

async function main() {
  const businessId = randomUUID(),
    locationId = randomUUID();
  const [device] = await store.insert<BridgeDeviceRow>("bridge_devices", {
    business_id: businessId,
    location_id: locationId,
    name: "Counter",
  });
  const [otherDevice] = await store.insert<BridgeDeviceRow>("bridge_devices", {
    business_id: businessId,
    location_id: locationId,
    name: "Other counter",
  });
  const ctx: BridgeContext = {
    businessId,
    businessName: "Fixture",
    userId: randomUUID(),
    userName: "Owner",
    role: "owner",
    canManage: true,
    canOperate: true,
  };
  const [{ id: one }, { id: other }] = await store.insert<{ id: string }>(
    "printers",
    [
      {
        business_id: businessId,
        device_id: device.id,
        location_id: locationId,
        display_name: "First printer",
      },
      {
        business_id: businessId,
        device_id: otherDevice.id,
        location_id: locationId,
        display_name: "Other printer",
      },
    ],
  );
  const add = async (fields: Record<string, unknown>) =>
    (
      await store.insert<PrintJobRow>("print_jobs", {
        business_id: businessId,
        printer_id: one,
        location_id: locationId,
        quantity: 2,
        title: "Fixture",
        ...fields,
      })
    )[0];
  const old = await add({
    status: "failed",
    created_at: "2026-01-01T00:00:00Z",
    attempt_count: 2,
    error_code: "submission_uncertain",
    labels_printed: 1,
    payload: [
      { copies: 1, fields: { barcode: "original-1" } },
      { copies: 1, fields: { barcode: "original-2" } },
    ],
  });
  const hidden = [
    await add({ printer_id: other }),
    await add({ location_id: randomUUID() }),
    await add({ business_id: randomUUID() }),
  ];
  const completed = await Promise.all(
    Array.from({ length: 130 }, () =>
      add({
        status: "completed",
        created_at: "2026-02-01T00:00:00Z",
        quantity: 1,
      }),
    ),
  );
  const pending = await desktopPrintPage(device, "pending", "first");
  assert.deepEqual(
    pending.jobs.map((job) => job.id),
    [old.id],
    "an old unresolved job survives a newer history window",
  );
  const history = [];
  let cursor: string | null = "first";
  while (cursor) {
    const page = await desktopPrintPage(device, "history", cursor);
    history.push(...page.jobs);
    cursor = page.nextCursor;
  }
  assert.deepEqual(
    history.map((job) => job.id),
    completed
      .map((job) => job.id)
      .sort()
      .reverse(),
    "stable keyset order, even with ties",
  );
  await assert.rejects(
    desktopPrintPage(device, "history", "malformed"),
    /cursor/i,
  );
  const paged = await add({
    printer_id: other,
    status: "completed",
    quantity: 42,
    payload: [
      {
        copies: 41,
        fields: { barcode: "unchanged", item_name: "Jacket", size: "M" },
      },
      { copies: 1, fields: { barcode: "last-original", item_name: "Skirt" } },
    ],
  });
  const originalPage = { id: paged.id, token: paged.updated_at, offset: "0" };
  const first = await desktopLabelPage(ctx, otherDevice, originalPage);
  assert.equal(first.labels.length, 40);
  assert.equal(first.next, 40);
  const last = await desktopLabelPage(ctx, otherDevice, {
    ...originalPage,
    offset: "40",
  });
  assert.deepEqual(last, {
    total: 42,
    next: null,
    labels: [
      { index: 40, barcode: "unchanged", detail: "Jacket · M" },
      { index: 41, barcode: "last-original", detail: "Skirt" },
    ],
  });
  await assert.rejects(desktopLabelPage(ctx, device, originalPage));
  await assert.rejects(
    desktopLabelPage(ctx, otherDevice, { ...originalPage, offset: "42" }),
  );
  const token = pending.jobs[0].reviewToken;
  await assert.rejects(
    desktopPrintReview({ ...ctx, canOperate: false }, device, {
      id: old.id,
      token,
      operation: "printed",
    }),
    /permission/i,
  );
  for (const job of hidden) {
    await assert.rejects(
      desktopPrintReview(ctx, device, {
        id: job.id,
        token: job.updated_at,
        operation: "closed",
      }),
      /not assigned/i,
    );
  }
  await assert.rejects(
    desktopPrintReview(ctx, device, {
      id: old.id,
      token: "2026-01-01T00:00:00Z",
      operation: "retryAll",
    }),
    /changed/i,
  );
  const attempts = await Promise.allSettled(
    [0, 1].map(() =>
      desktopPrintReview(ctx, device, {
        id: old.id,
        token,
        operation: "retryRemaining",
      }),
    ),
  );
  assert.equal(
    attempts.filter((result) => result.status === "fulfilled").length,
    1,
  );
  const [retry] = await store.select<PrintJobRow>("print_jobs", {
    business_id: businessId,
    id: old.id,
  });
  assert.equal(retry.status, "queued");
  assert.equal(retry.labels_printed, 1);
  assert.deepEqual(retry.payload, old.payload);
  assert.equal(
    await store.count("bridge_events", {
      business_id: businessId,
      kind: "print_reprint_authorised",
      ref_id: old.id,
    }),
    1,
  );
  assert.deepEqual(
    (await desktopPrintPage(device, "test", completed[0].id)).jobs,
    [],
  );
  const sample = await add({
    kind: "document",
    entity_type: "bridge_test_print",
    status: "completed",
    quantity: 1,
  });
  const result = await desktopPrintPage(device, "test", sample.id);
  assert.equal(result.jobs[0].operatorOutcome, null);
  await desktopPrintReview(ctx, device, {
    id: sample.id,
    token: sample.updated_at,
    operation: "missing",
  });
  const saved = (await desktopPrintPage(device, "test", sample.id)).jobs[0];
  assert.equal(
    saved.rawStatus,
    "completed",
    "the native queue acceptance was preserved",
  );
  assert.equal(saved.operatorOutcome, "missing");
  await assert.rejects(
    printJobAction(ctx, sample.id, "retry"),
    /already resolved/i,
  );
  await removePrinter(ctx, one, { deviceId: device.id, preservePending: true });
  const archived = (await desktopPrintPage(device, "pending", "first")).jobs[0];
  assert.equal(archived.id, old.id);
  assert.equal(archived.printerArchived, true);
  assert.equal(archived.rawStatus, "queued");
  assert.equal(archived.printerName, "First printer");
  await desktopPrintReview(ctx, device, {
    id: old.id,
    token: archived.reviewToken,
    operation: "closed",
  });
  assert.equal(
    (await desktopPrintPage(device, "pending", "first")).jobs.length,
    0,
  );
  assert.equal(
    (await desktopPrintPage(device, "history", "first")).jobs[0].printerName,
    "First printer",
  );
  console.log(
    "Desktop print tests passed: pending/history keyset ordering, scoped replay, original labels, operator evidence and archived printer history.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
