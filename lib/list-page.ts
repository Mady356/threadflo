/** Shared bounds for server-backed master pickers. Search remains literal data. */
export function listPage(params:URLSearchParams){
 const value=params.get('offset')||'0';
 if(!/^\d{1,6}$/.test(value))throw new Error('Invalid page');
 const offset=Number(value);if(offset>100000)throw new Error('Invalid page');
 // Do not interpolate PostgREST operators/quotes/wildcards into an OR expression.
 const search=(params.get('q')||'').slice(0,100).replace(new RegExp('[^\\p{L}\\p{M}\\p{N}\\s@+.-]','gu'),'').trim();
 return {offset,size:25,search};
}
