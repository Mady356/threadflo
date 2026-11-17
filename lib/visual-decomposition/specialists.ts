import type { Decomposition, LabDistribution } from './contracts';
import { validateSurfaceSemantics } from './visual-only';

export const SPECIALIST_VERSION = 'vision-specialists-v1';
export const SPECIALISTS = {
  colour: { input: 'surface_mask', output: 'photographic_palette', evaluation: 'family agreement and Lab error by lighting' },
  category: { input: 'single_garment_photo', output: 'single_label', evaluation: 'macro F1, coverage and calibration' },
  'pattern.family': { input: 'reviewed_surface_crop', output: 'multi_label', evaluation: 'per-label precision and recall, set coverage' },
  'motif.family': { input: 'reviewed_motif_crop', output: 'multi_label', evaluation: 'per-label precision and recall, region IoU' },
  'motif.layout': { input: 'reviewed_surface_crop', output: 'multi_label', evaluation: 'per-label precision and recall, region IoU' },
  'pattern.repetition': { input: 'surface_mask', output: 'measurements', evaluation: 'count and spacing error by visibility' },
  'neckline.shape': { input: 'reviewed_neckline_crop', output: 'single_label', evaluation: 'macro F1, coverage and region IoU' },
  'collar.type': { input: 'reviewed_collar_crop', output: 'single_label', evaluation: 'macro F1, coverage and region IoU' },
  'sleeve.length': { input: 'reviewed_sleeve_crop', output: 'single_label', evaluation: 'macro F1, coverage and region IoU' },
  'sleeve.style': { input: 'reviewed_sleeve_crop', output: 'single_label', evaluation: 'macro F1, coverage and region IoU' },
  'work.appearance': { input: 'reviewed_work_crop', output: 'multi_label', evaluation: 'per-label precision and recall, region IoU' },
} as const;

export type VisionAttribute = keyof typeof SPECIALISTS;
export type PhotographicPalette = {
  primaryFamily: string;
  representativeHex: string;
  accentHexRange: string[];
  candidateCoverage: number;
  groundLab: LabDistribution;
};

export type VisionCandidate = {
  attribute: VisionAttribute;
  value: unknown;
  status: 'suggested' | 'unknown' | 'unsupported';
  score: number | null;
  scoreKind: 'uncalibrated' | 'calibrated' | null;
  evidence: {
    runId: string;
    assetId: string | null;
    imageId: string;
    originalSha256: string | null;
    processedSha256: string;
    regionId: string | null;
    componentId: string | null;
    references: string[];
  };
  method: { id: string; version: string; featureVersion: string | null };
  reviewed: false;
  limitations: string[];
};

export function surfacePalettes(result: Decomposition) {
  return (result.surfaceAnalysis?.surfaces ?? []).flatMap(surface => {
    const colour = surface.observedPhotoColor;
    const region = result.regions.find(r => r.id === surface.regionId && r.kind === 'surface' && r.mask?.runs.length);
    if (!region || !colour.groundDistribution.count || !/^#[0-9a-f]{6}$/i.test(colour.representativeColor)) return [];
    const value: PhotographicPalette = {
      primaryFamily: colour.dominantVisualFamily, representativeHex: colour.representativeColor,
      accentHexRange: colour.accentColors, candidateCoverage: surface.coverage, groundLab: colour.groundDistribution,
    };
    return [{ regionId: region.id, value }];
  });
}

export function visionEvidence(result: Decomposition, regionId: string | null, references: string[] = []): VisionCandidate['evidence'] {
  return {
    runId: result.pipelineRun.id, assetId: result.featureIdentity?.sourceAssetId ?? null,
    imageId: result.image.id, originalSha256: result.featureIdentity?.originalSha256 ?? null,
    processedSha256: result.image.sha256, regionId, componentId: null, references,
  };
}

export function runVisionSpecialists(result: Decomposition): VisionCandidate[] {
  const classical = { id: 'threadflo.surface-cv', version: SPECIALIST_VERSION, featureVersion: result.pipelineRun.version };
  const baseline = result.semantic;
  const qwen = { id: baseline?.modelId ?? 'Qwen/Qwen2-VL-2B-Instruct',
    version: baseline?.modelVersion ?? 'unavailable', featureVersion: result.pipelineRun.version };
  const output: VisionCandidate[] = [];
  const add = (attribute: VisionAttribute, value: unknown, regionId: string | null, method: VisionCandidate['method'],
    limitations: string[], references: string[] = [], score: number | null = null, status: VisionCandidate['status'] = 'suggested') => {
    output.push({ attribute, value, status, score, scoreKind: score === null ? null : 'uncalibrated',
      evidence: visionEvidence(result, regionId, references), method, reviewed: false, limitations });
  };
  const palettes = surfacePalettes(result);
  for (const { regionId, value } of palettes) {
    const warnings = ['Photographic colour can vary with lighting, white balance, shadows, sheen and transparency.',
      'Surface masks may include background. Ground and accent measurements do not verify physical fabric colour.'];
    if (result.featureIdentity?.alphaComposited) warnings.push('Transparent pixels were composited over white.');
    if (result.quality.shadowClippingRatio > .1 || result.quality.highlightClippingRatio > .1) warnings.push('Image contains clipped shadows or highlights.');
    if (result.quality.blurAssessment === 'soft' || !result.quality.usableResolution) warnings.push('Image has limited sharpness or resolution.');
    add('colour', value, regionId, classical, warnings, [`${regionId}:vision.color.observed_lab_distribution`]);
  }
  if (!palettes.length) add('colour', null, null, classical, ['No usable surface measurement.'], [], null, 'unknown');

  for (const surface of result.surfaceAnalysis?.surfaces ?? []) {
    if (surface.pattern.measurements.motifCountVisible !== null) {
      add('pattern.repetition', surface.pattern.measurements, surface.regionId, classical,
        surface.pattern.limitations, [`${surface.id}:vision.pattern.surface_measurements`], surface.pattern.confidence);
    }
  }
  const semantic = baseline?.status === 'ready' ? validateSurfaceSemantics(baseline.surfaceProposals, result) : [];
  for (const [index, reading] of semantic.entries()) {
    const region = result.regions.find(r => r.id === reading.targetId && !r.model.id.includes('sam2'));
    if (reading.value === 'unknown') continue;
    if (reading.attribute === 'category' && reading.targetId === result.image.id) {
      add('category', reading.value, null, qwen, ['Visual category requires employee review.'], [`${result.pipelineRun.id}:semantic:${index}`], reading.confidence);
    }
    if (region && (reading.attribute === 'motif_family' || reading.attribute === 'arrangement')) {
      add(reading.attribute === 'motif_family' ? 'motif.family' : 'motif.layout', [reading.value], region.id, qwen,
        ['Visual interpretation requires localized employee review.'], [`${result.pipelineRun.id}:semantic:${index}`], reading.confidence);
    }
  }
  for (const attribute of Object.keys(SPECIALISTS) as VisionAttribute[]) {
    if (output.some(item => item.attribute === attribute)) continue;
    const baselineAttribute = ['category', 'motif.family', 'motif.layout'].includes(attribute);
    const supported = baselineAttribute || attribute === 'pattern.repetition';
    add(attribute, null, null, baselineAttribute ? qwen : classical,
      [supported ? 'No supported observation for this image.' : 'Requires a validated localizer and approved specialist.'],
      [], null, supported ? 'unknown' : 'unsupported');
  }
  return output;
}
