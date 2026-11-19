/** Display identity is never a database key. Do not change lookup/barcode IDs. */
export function businessDisplayCode(...values:unknown[]):string {
  for(const value of values){
    if(typeof value!=='string')continue;
    const code=value.trim();
    if(code&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code))return code;
  }
  return '';
}
