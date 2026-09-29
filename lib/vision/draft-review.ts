import { invoiceProvenance, type Invoice } from './contracts';

/** Low-confidence values are uncertain, never verified facts. */
export function draftProvenance(invoice: Invoice, original: Invoice | null) {
  const baseline = original ? invoiceProvenance(original) : {};
  return Object.fromEntries(Object.entries(invoiceProvenance(invoice)).map(([field, value]) => [field, {
    ...value,
    source: !original || JSON.stringify(value.value) !== JSON.stringify(baseline[field]?.value)
      ? 'user_corrected' : value.extraction_status === 'confident' ? 'extracted' : 'uncertain',
    original_value: baseline[field]?.value ?? null,
  }]));
}
export const draftPostingKey = (id: string) => `invoice-draft:${id}`;
