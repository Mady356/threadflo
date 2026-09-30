/** Preserve Array.find's first-match semantics, including duplicate imported IDs. */
export function firstBy<T>(rows:readonly T[],key:(row:T)=>string|undefined|null):Map<string,T>{
 const index=new Map<string,T>();for(const row of rows){const k=key(row);if(k!=null&&!index.has(k))index.set(k,row);}return index;
}
export function groupBy<T>(rows:readonly T[],key:(row:T)=>string|undefined|null):Map<string,T[]>{
 const index=new Map<string,T[]>();for(const row of rows){const k=key(row);if(k==null)continue;const group=index.get(k);if(group)group.push(row);else index.set(k,[row]);}return index;
}
