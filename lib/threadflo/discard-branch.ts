const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The route must authenticate the saved key's business/user before calling. */
export function discardBranch(header:unknown,key:string):string|null {
  if(typeof header==='string'&&uuid.test(header))return header;
  const parts=key.split(':');
  return parts[0]==='threadflo'&&parts[1]==='draft'&&parts[2]==='v1'&&uuid.test(parts[5]||'')?parts[5]:null;
}
