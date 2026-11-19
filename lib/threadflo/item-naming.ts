import type { VoucherDocument, VoucherLine } from './voucher-config';

export type NamingField = 'who' | 'product' | 'design' | 'colour' | 'size';
export type GroupCodeRule = {fields:NamingField[];separator:string};
export type ItemNamingRule = {
  version: 2;
  fields: NamingField[];
  separator: string;
  supplierLabels: Record<string, string>;
  productLabels: Record<string, string>;
  colourLabels: Record<string, string>;
  groups?: {finished?:GroupCodeRule;material?:GroupCodeRule};
};
export const identityKey = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
export function validNamingRule(value: unknown): value is ItemNamingRule {
  if (!value || typeof value !== 'object') return false;
  const r = value as ItemNamingRule;
  const format=(f:GroupCodeRule)=>f&&Array.isArray(f.fields)&&f.fields.length>=1&&f.fields.length<=5&&new Set(f.fields).size===f.fields.length&&f.fields.every(k=>['who','product','design','colour','size'].includes(k))&&typeof f.separator==='string'&&f.separator.length<=8&&!/[\u0000-\u001f\u007f]/.test(f.separator);
  return r.version === 2 && format(r) && (!r.groups||(typeof r.groups==='object'&&!Array.isArray(r.groups)&&Object.entries(r.groups).every(([key,value])=>['finished','material'].includes(key)&&format(value)))) &&
    typeof r.separator === 'string' && r.separator.length <= 8 && !/[\u0000-\u001f\u007f]/.test(r.separator) &&
    ['supplierLabels','productLabels','colourLabels'].every(k => {
      const entries = r[k as 'supplierLabels'];
      return entries && typeof entries === 'object' && !Array.isArray(entries) && Object.entries(entries).length <= 500 &&
        Object.entries(entries).every(([key,v]) => key.trim().length > 0 && key.length <= 160 && typeof v === 'string' && v.trim().length > 0 && v.length <= 160);
    });
}
export function namingRule(doc: VoucherDocument): ItemNamingRule | null {
  try { const r = JSON.parse(String(doc.h.item_naming_rule || '')); return validNamingRule(r) ? r : null; } catch { return null; }
}
export function itemBusinessCode(rule: ItemNamingRule, parts: Partial<Record<NamingField, string>>) {
  return rule.fields.map(k => (parts[k]||'').trim()).filter(Boolean).join(rule.separator);
}
export function codeRuleForGroup(rule:ItemNamingRule,group:'finished'|'material'):ItemNamingRule{return {...rule,...rule.groups?.[group]};}
export function purchaseItemCode(doc: VoucherDocument, line: VoucherLine) {
  const rule = namingRule(doc);
  if (!rule) return '';
  const category = String(line.category || '').trim();
  const format=codeRuleForGroup(rule,/^(fabric|raw_material|material|trim|yarn|purchased_material)$/i.test(category)?'material':'finished');
  return itemBusinessCode(format, businessNamingParts(format, {whoId:String(doc.h.party || ''),who:String(doc.h.supplier_code || doc.h.supplier_name || ''),product:category,design:String(line.supplierCode || ''),colour:String(line.colour || ''),size:String(line.size||'')}));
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

/** Business labels affect display codes only; they never identify a stock piece. */
export function businessNamingParts(rule: ItemNamingRule, input: {whoId?: string | null; who?: string | null; product?: string | null; design?: string | null; colour?: string | null;size?:string|null}): Record<NamingField,string> {
  const label = (map: Record<string,string>, key: string, fallback: string) => Object.hasOwn(map,key) ? map[key] : fallback;
  return {who:label(rule.supplierLabels,input.whoId || '',input.who || ''),product:label(rule.productLabels,identityKey(input.product),input.product || ''),design:input.design || '',colour:label(rule.colourLabels,identityKey(input.colour),input.colour || ''),size:input.size||''};
}
