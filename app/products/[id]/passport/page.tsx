import PassportPageClient from './PassportPageClient';
import {motifPromotionAvailable} from '@/lib/vision/motif-promotion';
import {guidedCaptureEnabled} from '@/lib/vision/guided-capture';
// Phase 6B: when its flags are on, the Passport links to this product's motif promotion history.
// Integration audit P1-3: guided capture opens a product-scoped saree session from here.
export default async function PassportPage({params}:{params:Promise<{id:string}>}){const {id}=await params;const product=encodeURIComponent(id);return <>{<PassportPageClient id={id}/>}{guidedCaptureEnabled()||motifPromotionAvailable()?<p className="gpc-note" style={{padding:'0 16px 96px'}}>{guidedCaptureEnabled()?<a href={`/products/${product}/saree-capture`}>Photograph saree views and motifs</a>:null}{guidedCaptureEnabled()&&motifPromotionAvailable()?' · ':null}{motifPromotionAvailable()?<a href={`/purchase/motif-commerce?product=${product}`}>Motif attribute promotion history</a>:null}</p>:null}</>;}
