import type {SVGProps} from 'react';
/** The approved prototypes' icon geometry, not nearby substitute metaphors. */
export function PrototypeIcon({name,size=19,...props}:SVGProps<SVGSVGElement>&{name:'purchase'|'production'|'sales'|'more'|'store'|'return';size?:number}){
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
  {name==='purchase'?<path d="M3 8h18l-1.7 13H4.7zM8 8V6a4 4 0 0 1 8 0v2"/>:name==='production'?<><rect x="2" y="3" width="20" height="5" rx="1"/><rect x="2" y="11" width="20" height="5" rx="1"/><path d="M7 16v5M17 16v5"/></>:name==='sales'?<path d="M4 3h16v18l-4-2-4 2-4-2-4 2zM8 8h8M8 12h8"/>:name==='more'?<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>:name==='store'?<path d="M3 9h18l-1-5H4L3 9zM5 9v12h14V9M9 21v-8h6v8"/>:<path d="m8 4-4 4 4 4M4 8h16m-4 12 4-4-4-4M20 16H4"/>}
 </svg>;
}
