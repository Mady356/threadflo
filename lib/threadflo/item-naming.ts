import type { VoucherDocument, VoucherLine } from './voucher-config';

export type NamingField = 'who' | 'product' | 'design' | 'colour';
export type ItemNamingRule = {
  version: 2;
  fields: NamingField[];
  separator: string;
  supplierLabels: Record<string, string>;
  productLabels: Record<string, string>;
  colourLabels: Record<string, string>;
};
export const identityKey = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export function validNamingRule(value: unknown): value is ItemNamingRule {
  if (!value || typeof value !== 'object') return false;
  const r = value as ItemNamingRule;
  return r.version === 2 && Array.isArray(r.fields) && r.fields.length === 4 &&
    new Set(r.fields).size === 4 && ['who','product','design','colour'].every(k => r.fields.includes(k as NamingField)) &&
    ['/', '-', ' · '].includes(r.separator) &&
    ['supplierLabels','productLabels','colourLabels'].every(k => {
      const entries = r[k as 'supplierLabels'];
      return entries && typeof entries === 'object' && !Array.isArray(entries) && Object.entries(entries).length <= 500 &&
        Object.entries(entries).every(([key,v]) => key.length > 0 && key.length <= 160 && typeof v === 'string' && v.trim().length > 0 && v.length <= 160);
    });
}
export function namingRule(doc: VoucherDocument): ItemNamingRule | null {
  try { const r = JSON.parse(String(doc.h.item_naming_rule || '')); return validNamingRule(r) ? r : null; } catch { return null; }
}
export function itemBusinessCode(rule: ItemNamingRule, parts: Record<NamingField, string>) {
  return rule.fields.map(k => parts[k].trim()).filter(Boolean).join(rule.separator);
}
export function purchaseItemCode(doc: VoucherDocument, line: VoucherLine) {
  const rule = namingRule(doc);
  if (!rule) return '';
  const category = String(line.category || '').trim();
  return itemBusinessCode(rule, {
    who: rule.supplierLabels[String(doc.h.party || '')] || String(doc.h.supplier_code || doc.h.supplier_name || ''),
    product: rule.productLabels[identityKey(category)] || category,
    design: String(line.supplierCode || ''),
    colour: rule.colourLabels[identityKey(line.colour)] || String(line.colour || ''),
  });
}
/** Unknown colours have no shared identity. A line ID, never its display code, owns its stock. */
export function purchaseIdentity(line: VoucherLine) {
  return identityKey(line.colour) ? JSON.stringify([identityKey(line.category), identityKey(line.supplierCode), identityKey(line.colour)]) : null;
}

/** Only a unique configured product name in the printed description can prefill Product. */
export function purchaseProduct(rule:ItemNamingRule,value:unknown,description:unknown) {
 const entered=identityKey(value);
 const entries=Object.entries(rule.productLabels);
 const exact=entries.filter(([key,label])=>[identityKey(key),identityKey(label)].includes(entered));
 if(entered)return exact.length===1?exact[0][0]:String(value).trim();
 const words=` ${identityKey(description).replace(new RegExp('[^\\p{L}\\p{N}]+','gu'),' ')} `;
 const matches=entries.filter(([key,label])=>[key.replace(/_/g,' '),label].some(v=>words.includes(` ${identityKey(v)} `)));
 const longest=matches.sort((a,b)=>b[1].length-a[1].length);
 return longest.length===1||longest.length>1&&longest.slice(1).every(([,label])=>identityKey(longest[0][1]).includes(identityKey(label)))?longest[0][0]:'';
}
