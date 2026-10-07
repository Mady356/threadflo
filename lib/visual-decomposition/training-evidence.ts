import type {VisualLabel} from './surface-contract';
export function visualLabelEligible(label:VisualLabel|undefined,assetId:string,regionIds:readonly string[]){
 return Boolean(label&&label.state==='KNOWN'&&label.visibilityState==='KNOWN'&&label.labelValue!==null&&label.labelSource==='human_visual_review'&&label.reviewStatus==='human_verified'&&label.reviewer&&label.reviewedAt&&label.visualEvidenceAssetId===assetId&&label.visualEvidenceRegionId&&regionIds.includes(label.visualEvidenceRegionId));
}
