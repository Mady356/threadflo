import {NextResponse} from 'next/server';
/** Retired: legacy history was business-wide, not private and branch-scoped. */
export async function POST(){return NextResponse.json({error:'This legacy Ask endpoint is retired. Open Intelligence to use private, branch-scoped conversations.'},{status:410,headers:{'Cache-Control':'no-store'}});}
