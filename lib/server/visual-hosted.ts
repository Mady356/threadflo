const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID.test(value));
}

/** A non-UUID request is the local demo id. A different UUID is another business. */
export function resolveHostedBusiness(profileBusiness: string | null, requested: string | null | undefined) {
  if (!isUuid(profileBusiness)) return { error: 401 as const, businessId: null };
  if (requested && isUuid(requested) && requested !== profileBusiness) return { error: 403 as const, businessId: null };
  return { error: null, businessId: profileBusiness };
}

export function evidenceObjectPath(businessId: string, imageId: string, sha256: string) {
  return `business/${businessId}/item_images/product_photo/${imageId}/${sha256}`;
}

export function resultObjectPath(businessId: string, imageId: string, jobId: string) {
  return `business/${businessId}/item_images/product_photo/${imageId}/results/${jobId}.json`;
}

export function pathBelongsToBusiness(objectPath: string, businessId: string) {
  return objectPath.startsWith(`business/${businessId}/`);
}

/** Model output is never stored as a confirmed attribute. */
export function hostedAnalysisStatus(status: string): "processing" | "needs_review" | "failed" {
  if (status === "failed") return "failed";
  if (status === "ready" || status === "needs_review") return "needs_review";
  return "processing";
}

export function correctionRecord(input: { field: string; originalValue: string; correctedValue: string; createdAt: string; reviewer: string }) {
  return { field: input.field, originalValue: input.originalValue, correctedValue: input.correctedValue, reviewer: input.reviewer, createdAt: input.createdAt, verified: false as const };
}

type Parent = { id: string; parentId: string | null };

export function regionInsertOrder<T extends Parent>(regions: T[]) {
  const pending = regions.filter(region => isUuid(region.id));
  const ordered: T[] = [];
  const seen = new Set<string>();
  while (pending.length) {
    const ready = pending.filter(region => !region.parentId || seen.has(region.parentId) || !isUuid(region.parentId));
    if (!ready.length) break;
    for (const region of ready) {
      ordered.push(region);
      seen.add(region.id);
      pending.splice(pending.indexOf(region), 1);
    }
  }
  return ordered;
}
