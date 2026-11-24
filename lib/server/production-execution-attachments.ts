import { AuthError } from "./auth";
import { productionAccess, productionActor } from "./production-workspace";
import { salesDatabase } from "./sales-database";
import type { OperationalActor } from "./operational/authz";

export async function executionAttachmentCapability(
  actor: OperationalActor,
  entity: string,
) {
  await productionAccess(actor, entity, "save");
  const result = await salesDatabase().rpc(
    "production_execution_attachment_version",
    {},
  );
  if (result.error || result.data !== 1)
    throw new AuthError(
      "Execution attachment storage is not ready. Keep the original and retry after the update.",
      503,
    );
  return { version: 1, executionAttachmentVersion: 1 } as const;
}

export async function executionAttachmentActor(
  request: Request,
  entity: string,
) {
  const actor = await productionActor(request);
  await executionAttachmentCapability(actor, entity);
  return actor;
}

/** Only the original uploader may finish/read a newly staged upload. Source
 * evidence and immutable plan claims use their distinct read authorization. */
export async function assertExecutionUpload(
  actor: OperationalActor,
  row: { id: string; uploaded_by: string },
  revision: number,
) {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    row.uploaded_by !== actor.userId
  )
    throw new AuthError("Original execution upload not available.", 404);
  const result = await salesDatabase()
    .from("production_execution_attachment_uploads")
    .select("source_revision")
    .eq("asset_id", row.id)
    .maybeSingle();
  if (result.error)
    throw new AuthError(
      "Execution attachment storage is unavailable. Keep the original.",
      503,
    );
  if (!result.data || result.data.source_revision !== revision)
    throw new AuthError(
      "Original execution upload revision does not match.",
      409,
    );
}
