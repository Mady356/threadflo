import { AuthError } from "./auth";
import { finishCapture, type CaptureTarget } from "./smart-capture";
import { readSelection } from "./capture-selection";
import { queueCapture } from "./capture-runs";
import { perfSpan } from "./performance";
import type { OperationalActor } from "./operational/authz";
import { mapConcurrent } from "@/lib/async-work";

export async function startInvoiceCapture(
  actor: OperationalActor,
  body: { target: CaptureTarget; assetIds: string[];requestId?:string },
  io = { finish: finishCapture, selection: readSelection, queue: queueCapture },
) {
  if (
    !body.target ||
    body.target.mode !== "invoice" ||
    !Array.isArray(body.assetIds) ||
    !body.assetIds.length ||
    body.assetIds.length > 8 ||
    new Set(body.assetIds).size !== body.assetIds.length
  )
    throw new AuthError("Choose 1–8 distinct invoice sources.", 400);
  // No bytes travel through this route. Each original is verified in private storage.
  const [assets, selection] = await Promise.all([
    perfSpan("verify_sources", () =>
      // Finalization downloads and validates bytes; avoid eight simultaneous
      // large originals/PDF workers competing for server memory.
      mapConcurrent(body.assetIds, 2, (id) => io.finish(actor, id)),
    ),
    perfSpan("selection_read", () => io.selection(actor, body.target)),
  ]);
  if (
    assets.some(
      (x) =>
        x.mode !== "invoice" ||
        x.entity_id !== body.target.entity ||
        x.target_type !== body.target.targetType ||
        x.target_id !== body.target.targetId ||
        (x.line_id || null) !== (body.target.lineId || null),
    )
  )
    throw new AuthError("Use sources belonging to this invoice only.", 400);
  // queueCapture already sets the selection with CAS. Do not set it a second time.
  return perfSpan("enqueue", () =>
    io.queue(actor, {
      assetIds: body.assetIds,
      selectionRevision: selection.revision,
      scope: "all",
      requestId:body.requestId,
    }),
  );
}
