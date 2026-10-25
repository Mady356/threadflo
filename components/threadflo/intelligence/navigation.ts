"use client";
/** URL-backed selections participate in normal back navigation and survive view changes. */
export function intelligenceURL(patch:Record<string,string|null>,replace=false){const q=new URLSearchParams(window.location.search);for(const [k,v] of Object.entries(patch)){if(v===null||v==='')q.delete(k);else q.set(k,v);}window.history[replace?'replaceState':'pushState'](null,'',`/intelligence${q.size?'?'+q:''}`);}
