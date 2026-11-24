/** Public purchase failures: never expose raw database messages or invoice data. */
export function purchasePostFailure(error: { code?: string; message: string }, identityVersion: number) {
  const message = error.message;
  const failure = (code: string, text: string, status = 409) => ({ code, message: text, status });
  if (/duplicate_supplier_invoice/.test(message)) return failure('duplicate_invoice', 'This supplier invoice is already recorded. Open the existing purchase.');
  if (/supplier_identity_changed/.test(message)) return failure('supplier_identity_changed', 'The supplier GSTIN does not match the saved supplier. Choose the correct supplier before recording.');
  if (/business_code_in_use/.test(message)) return failure('business_code_in_use', 'This business code belongs to another design. Review the naming rule or supplier design code, then retry this draft. Existing items have not been renamed.');
  if (/same_article_selection_conflict/.test(message)) return failure('same_article_selection_conflict', 'Choose the same saved item for every line with this supplier article. Add colours as variants of that item, not separate products.');
  if (/mapping_changed|selected_design_changed|mapped_design_unavailable|item_unit_changed/.test(message)) return failure('design_changed', 'The saved design mapping or unit has changed. Retry item lookup and review the selected design before recording.');
  if (/ambiguous_design|supplier_design_needs_catalogue_review/.test(message)) return failure('design_review_required', 'More than one existing design matches this supplier code. Choose the correct design before recording.');
  if (/physical_receipt_required/.test(message)) return failure('receipt_confirmation_required', 'Confirm the goods physically received before recording.');
  if (/invalid_received_quantity|invalid_quantity|split_large_receipt/.test(message)) return failure('receipt_quantity_review', 'Check received and held quantities. Use whole pieces for garments and split receipts above 20,000 pieces.');
  if (/operation_payload_changed/.test(message)) return failure('purchase_payload_changed', 'This draft already has a receipt with different details. Check its saved status before changing or retrying it; do not create a second purchase.');
  if (/posting_permission|branch_permission|outside_business|business_mismatch|product_supplier_mismatch/.test(message)) return failure('purchase_access_review', 'Check branch, supplier and item permissions before recording.', 403);
  if (['PGRST202', '42883', '42P01', '42703'].includes(error.code || '') || /schema cache|does not exist/.test(message)) return failure('purchase_database_update_required', identityVersion === 3
    ? 'The retail database update is unavailable. Verify migrations 076–078 and reload the schema, then retry item lookup. Your draft is retained.'
    : 'The purchase database update is unavailable. Verify the installed purchase migrations before retrying. Your draft is retained.', 503);
  if (/code_and_photo_required|colour_photo_required/.test(message)) return failure('purchase_photo_review', 'Check the saved item photos and purchase database update. Your draft is retained.');
  return failure('purchase_post_failed', 'Could not record this purchase. Your draft is retained; check its saved status before retrying with the same purchase identity.');
}
