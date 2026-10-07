import type {Box, LabDistribution} from './contracts';

export const SURFACE_VERSION = 'surface-v1';
export type ExecutionMode = 'VISUAL_ONLY' | 'CONTEXTUAL_PRODUCT_ASSIST';
export type TruthKind = 'OBSERVED' | 'INFERRED' | 'REVIEWED';
export type LabelState = 'KNOWN' | 'UNKNOWN' | 'NOT_VISIBLE' | 'NOT_APPLICABLE' | 'UNLABELED';
export const MOTIF_FAMILIES = ['plain','floral_like','leaf_like','geometric','dots','checks','stripes','abstract','paisley_like','figurative','mixed','unknown'] as const;
export const ARRANGEMENTS = ['plain','scattered','regular_repeat','staggered_repeat','dense_repeat','striped','checked','border_concentrated','central_focal','all_over','mixed','unknown'] as const;
export const DECORATIVE_TYPES = ['field','edge_band','border_like_band','curved_band','panel','focal_motif','motif_cluster','repeated_motif_field','dense_decorative_region','plain_region','transition_region','unknown_region'] as const;
export type DecorativeType = typeof DECORATIVE_TYPES[number];
export type VisualProvenance = {pipelineVersion:string;runId:string;modelId:string;modelVersion:string;sourceAssetId:string;sourceRegionId:string|null;createdAt:string;mode:'VISUAL_ONLY';evidenceChannel:'pixels'};
export type SurfacePattern = {
 motifFamily:typeof MOTIF_FAMILIES[number]; arrangement:typeof ARRANGEMENTS[number];
 density:'sparse'|'medium'|'dense'|'unknown'; relativeScale:'small'|'medium'|'large'|'unknown';
 measurements:{motifCountVisible:number|null;medianRelativeMotifSize:number|null;medianNeighborSpacing:number|null;spacingVariation:number|null;orientationConsistency:number|null;repeatRegularity:number|null;coverageRatioVisibleRegion:number|null};
 confidence:number; limitations:string[];
};
export type TextileSurface = {
 id:string; regionId:string; visibleRegionIds:string[]; coverage:number;
 visibility:'visible'|'partial'|'unknown'; occlusion:'unknown'|'possible';
 observedPhotoColor:{groundDistribution:LabDistribution;dominantVisualFamily:string;representativeColor:string;accentColors:string[];localColorRegions:string[]};
 estimatedCorrectedColor:null; humanCatalogColor:null;
 texture:{orientation:number[];contrast:number;repeatPeriod:number|null;description:'high_frequency_detail'|'low_frequency_detail'};
 embeddingIds:string[]; decorativeRegionIds:string[]; pattern:SurfacePattern;
 quality:number; roleHypothesisIds:string[]; grouping:{method:string;confidence:number;uncertainty:string};
 provenance:VisualProvenance;
};
export type VisualHypothesis = {id:string;targetId:string;role:string;status:'suggested';evidence:string[];confidenceClass:'low'|'moderate';truth:'INFERRED';provenance:VisualProvenance};
export type VisualLabel = {
 attribute:string;state:LabelState;labelValue:unknown;labelSource:'human_visual_review'|'product_metadata'|'model'|'image_text';
 visualEvidenceAssetId:string|null;visualEvidenceRegionId:string|null;visibilityState:LabelState;
 reviewStatus:'unreviewed'|'human_verified'|'rejected';reviewer:string|null;reviewedAt:string|null;
};
export type SurfaceAnalysis = {
 version:typeof SURFACE_VERSION;mode:'VISUAL_ONLY';textPolicy:'excluded_as_evidence';
 surfaces:TextileSurface[];hypotheses:VisualHypothesis[];
 exclusions:Array<{bbox:Box;reason:'possible_overlay_or_background';method:string}>;
 limitations:string[];
};
