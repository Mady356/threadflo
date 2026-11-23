import PassportPageClient from './PassportPageClient';
import {motifPromotionAvailable} from '@/lib/vision/motif-promotion';
// Phase 6B: when its flags are on, the Passport links to this product's motif promotion history.
export default async function PassportPage({params}:{params:Promise<{id:string}>}){const {id}=await params;return <>{<PassportPageClient id={id}/>}{motifPromotionAvailable()?<p className="gpc-note" style={{padding:'0 16px 96px'}}><a href={`/purchase/motif-commerce?product=${encodeURIComponent(id)}`}>Motif attribute promotion history</a></p>:null}</>;}
