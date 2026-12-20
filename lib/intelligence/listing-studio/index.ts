export {
  runListingStudio,
  studioProduct,
  gapReport,
  LISTING_STUDIO_SCHEMA,
} from "./studio";
export type {
  ProductResult,
  ShopifyDraft,
  ChecklistItem,
  GapReason,
} from "./studio";
export {
  categoryKind,
  chooseHero,
  missingAngles,
  photoQa,
  deltaE,
  referenceColour,
  QA_THRESHOLDS,
  REQUIRED_ANGLES,
} from "./image-qa";
export { listingContent, resolveFacts, unsafeReason, LIMITS } from "./content";
export { mapVariants } from "./variants";
export type * from "./types";
export {
  checkColourTruth,
  describeShift,
  rawImage,
  COLOUR_TRUTH_THRESHOLDS,
} from "./colour-truth";
export type {
  Box,
  ColourTruthInput,
  ColourTruthResult,
  ColourTruthThresholds,
  RawImage,
  SwatchShot,
} from "./colour-truth";
export { deltaE2000, srgbToLab } from "./colour-science";
export {
  proposeDetailCrops,
  renderDetailCrops,
  DETAIL_CROP_THRESHOLDS,
} from "./detail-crops";
export type { DetailCrop, DetailCropResult } from "./detail-crops";
export {
  groupCatalogue,
  describePhoto,
  cosine,
  dHashSimilarity,
  histogramIntersection,
  BULK_THRESHOLDS,
} from "./bulk-catalogue";
export type {
  BulkPhoto,
  BulkCatalogueResult,
  CatalogueGroup,
  PhotoDescriptor,
  PhotoEmbedding,
} from "./bulk-catalogue";
export {
  searchTerms,
  claimRisk,
  claimRefusal,
  VOCABULARY,
  VOCABULARY_STATUS,
  SEARCH_LIMITS,
} from "./search-terms";
export type {
  SearchTermsResult,
  UsedTerm,
  VocabularyTerm,
} from "./search-terms";
