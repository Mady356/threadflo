import type { SemanticReading } from "@/lib/intelligence/semantic";
import type {SurfaceAnalysis, DecorativeType, VisualProvenance} from './surface-contract';
import type { FeatureIdentity } from './feature-cache';
import type { VisionCandidate } from './specialists';
import type { VisionUsage } from './usage';

export type CapabilityState = "implemented" | "experimental" | "unavailable" | "insufficient_input" | "pending";
export type ObservabilityState = "observed" | "estimated" | "unknown" | "not_applicable";
export type VerificationState = "automated" | "needs_review" | "human_verified" | "rejected";
export type CoordinateSpace = "original_pixel" | "normalized_image" | "garment_relative";

export type Box = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
export type ModelRef = {
  id: string;
  version: string;
  kind: "classical_cv" | "pretrained" | "human";
  parameters: Record<string, unknown>;
};

export type Capability = {
  id: string;
  label: string;
  state: CapabilityState;
  detail: string;
};

export type VisualImage = {
  id: string;
  name: string;
  mime: string;
  sha256: string;
  width: number;
  height: number;
  channels: number;
  colorProfile: string | null;
  exif: Record<string, string | number | boolean>;
  sourceUrl?: string;
};

export type ImageQuality = {
  blurLaplacianVariance: number;
  blurAssessment: "sharp" | "usable" | "soft";
  meanLuminance: number;
  shadowClippingRatio: number;
  highlightClippingRatio: number;
  usableResolution: boolean;
  uncertainty: number;
};

export type TransformRecord = {
  id: string;
  operation: string;
  inputImageId: string;
  outputWidth: number;
  outputHeight: number;
  scaleX: number;
  scaleY: number;
  parameters: Record<string, unknown>;
};

export type Region = {
  id: string;
  parentId: string | null;
  kind: "garment" | "component" | "decorative_region" | "border_band" | "motif" | "surface" | "surface_patch";
  neutralType?: DecorativeType;
  label: string | null;
  semanticStatus: "detected" | "heuristic" | "human_corrected" | "unclassified";
  bboxOriginal: Box;
  bboxNormalized: Box;
  polygonOriginal: Point[];
  mask: { encoding: "row_runs"; width: number; height: number; runs: number[][] } | null;
  visibility: "visible" | "partially_occluded" | "unknown";
  confidence: number | null;
  model: ModelRef;
};

export type Landmark = {
  id: string;
  regionId: string;
  label: string;
  pointOriginal: Point;
  pointNormalized: Point;
  confidence: number;
  model: ModelRef;
};

export type LabDistribution = {
  count: number;
  mean: [number, number, number];
  covariance: [[number, number, number], [number, number, number], [number, number, number]];
  quantiles: { p10: [number, number, number]; p50: [number, number, number]; p90: [number, number, number] };
  displayHexRange: string[];
};

export type AttributeValueType = "scalar" | "vector" | "categorical" | "boolean" | "distribution" | "point" | "polygon" | "mask_reference" | "histogram" | "embedding_reference";
export type AttributeDefinition = {
  id: string;
  namespace: "primitive" | "measurement" | "semantic";
  name: string;
  description: string;
  valueType: AttributeValueType;
  applicableEntityTypes: ("image" | "region" | "landmark")[];
  unit: string | null;
  schemaVersion: number;
  aliases: string[];
  deprecated: boolean;
};

export type Observation = {
  id: string;
  subjectType: "image" | "region";
  subjectId: string;
  attributeId: string;
  attributeVersion: number;
  valueType: AttributeValueType;
  value: unknown;
  unit: string | null;
  coordinateSpace: CoordinateSpace | null;
  sourceImageId: string;
  sourceRegionId: string | null;
  method: string;
  model: ModelRef;
  pipelineRunId: string;
  observability: ObservabilityState;
  confidence: number | null;
  uncertainty: number | null;
  verification: VerificationState;
  createdAt: string;
  provenance?: VisualProvenance;
};

export type Embedding = {
  id: string;
  subjectType: "image" | "region";
  subjectId: string;
  level: "whole" | "component" | "decorative" | "motif" | "texture_patch" | "surface";
  modelId: string;
  modelVersion: string;
  dimension: number;
  preprocessing: Record<string, unknown>;
  normalization: "l2";
  vector: number[];
  sourceBox: Box;
  provenance?: VisualProvenance;
};

export type SpatialRelationship = {
  id: string;
  sourceRegionId: string;
  targetRegionId: string;
  type: "CONTAINS" | "PART_OF" | "ADJACENT_TO" | "ABOVE" | "BELOW" | "LEFT_OF" | "RIGHT_OF" | "ALIGNED_WITH" | "REPEATS_WITH" | "APPROXIMATELY_SYMMETRIC_TO" | "INSIDE" | "ALONG_BOUNDARY" | "SURROUNDS" | "OVERLAPS_IN_PHOTO" | "REPEATED_ACROSS" | "CONCENTRATED_NEAR_EDGE" | "TRANSITION_TO" | "VISUALLY_SIMILAR_TO" | "CONTRASTS_WITH";
  properties: { normalizedDistance?: number; relativeAngleDegrees?: number; overlapRatio?: number };
  confidence: number;
  method: string;
};

export type PipelineStage = {
  id: string;
  status: "queued" | "processing" | "ready" | "needs_review" | "failed" | "unavailable";
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
};

export type PretrainedRuntime = {
  modelId: string;
  version: string;
  device: string | null;
  requestedDevice: string | null;
  initMs: number | null;
  inferMs: number | null;
  peakMemoryBytes: number | null;
  cpuMs?: number | null;
  fallbackReason: string | null;
  error: string | null;
  checkpointSha256?: string | null;
  source?: string | null;
  license?: string | null;
};

export type Decomposition = {
  schemaVersion: "visual-decomposition-v1";
  surfaceAnalysis?: SurfaceAnalysis;
  featureIdentity?: FeatureIdentity;
  visionUsage?: VisionUsage[];
  visionCandidates?: VisionCandidate[];
  semantic?: SemanticReading;
  runtime?: { sam2?: PretrainedRuntime; dinov2?: PretrainedRuntime };
  pipelineRun: {
    id: string;
    version: string;
    createdAt: string;
    inputSha256: string;
    status: "ready" | "needs_review";
    stages: PipelineStage[];
  };
  image: VisualImage;
  quality: ImageQuality;
  transforms: TransformRecord[];
  capabilities: Capability[];
  attributeDefinitions: AttributeDefinition[];
  regions: Region[];
  landmarks: Landmark[];
  observations: Observation[];
  embeddings: Embedding[];
  relationships: SpatialRelationship[];
  summary: {
    garmentRegionId: string | null;
    motifCount: number;
    borderBandCount: number;
    reviewRequired: string[];
  };
};

export type DecompositionJob = {
  id: string;
  status: "queued" | "processing" | "ready" | "needs_review" | "failed";
  stages: PipelineStage[];
  result: Decomposition | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  updatedAt?: string;
  attempt?: number;
  businessId?: string;
  imageId?: string;
  sha256?: string;
  pipelineVersion?: string;
  productId?: string | null;
  reused?: boolean;
};
