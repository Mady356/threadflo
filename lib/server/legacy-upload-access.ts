import { AuthError } from './auth';
import { assertCaptureAccess } from './capture-access';
import type { OperationalActor } from './operational/authz';
import { passportAccess } from './shared-passport';
import { VisionError, type VisionContext } from './vision-storage';

/** Old uploads have no uploader column. Require an owned draft or a published link. */
export async function assertLegacyUploadAccess(ctx: VisionContext, actor: OperationalActor, sourceUrl: string) {
  const [drafts, purchases, photos, assets] = await Promise.all([
    ctx.db.from('voucher_drafts').select('user_id').eq('business_id', actor.businessId)
      .eq('user_id', actor.userId).eq('document->>sourceUrl', sourceUrl).limit(1),
    ctx.db.from('purchase_entries').select('company_entity_id,status').eq('business_group_id', actor.businessGroupId)
      .eq('raw_ocr_payload->voucher_document->>sourceUrl', sourceUrl).limit(20),
    ctx.db.from('product_media').select('product_id').eq('media_url', sourceUrl)
      .eq('media_type', 'image').in('purpose', ['product_photo', 'catalog', 'inward_photo']).limit(20),
    ctx.db.from('media_assets').select('id').eq('business_group_id', actor.businessGroupId)
      .eq('storage_url', sourceUrl).eq('media_type', 'image')
      .in('purpose', ['product_photo', 'catalog', 'inward_photo']).limit(20),
  ]);
  if ([drafts, purchases, photos, assets].some(result => result.error))
    throw new VisionError('Could not verify this attachment.', 503);
  if (drafts.data?.length) return;

  for (const purchase of purchases.data || []) {
    if (!purchase.status || ['draft', 'pending_review'].includes(purchase.status)) continue;
    try {
      await assertCaptureAccess(ctx.db, actor, purchase.company_entity_id, 'invoice');
      return;
    } catch (error) {
      if (!(error instanceof AuthError) || ![403, 404].includes(error.status)) throw error;
    }
  }

  const links = assets.data?.length ? await ctx.db.from('media_links').select('linked_entity_id')
    .eq('linked_entity_type', 'product').in('media_id', assets.data.map(asset => asset.id)).limit(20)
    : { data: [], error: null };
  if (links.error) throw new VisionError('Could not verify this attachment.', 503);
  const products = new Set([
    ...(photos.data || []).map(photo => photo.product_id),
    ...(links.data || []).map(link => link.linked_entity_id),
  ]);
  for (const product of products) {
    try {
      await passportAccess(actor, product);
      return;
    } catch (error) {
      if (!(error instanceof AuthError) || ![403, 404].includes(error.status)) throw error;
    }
  }
  throw new VisionError('Attachment not found in an accessible draft or record.', 404);
}
