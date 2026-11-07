import { hasDinoFeature, MULTI_LABEL_ATTRIBUTES, SINGLE_LABEL_ATTRIBUTES, trainingGate, type Dataset } from './dataset';

export function datasetReadiness(single: Dataset, multi: Dataset<string[]>) {
  const multiAttributes: ReadonlySet<string> = new Set([...MULTI_LABEL_ATTRIBUTES,'colour.secondary']);
  return ['colour.primary', 'colour.secondary', ...SINGLE_LABEL_ATTRIBUTES, ...MULTI_LABEL_ATTRIBUTES].map(attribute => {
    const multiLabel = multiAttributes.has(attribute);
    const rows = (multiLabel ? multi.examples : single.examples).filter(r => r.attribute === attribute);
    const distinct = (identity: (row: typeof rows[number]) => string) => new Set(rows.map(identity)).size;
    const labels: Record<string, number> = {};
    const conditions: Record<string, number> = {};
    for (const row of rows) {
      for (const label of Array.isArray(row.value) ? row.value : [row.value]) labels[label] = (labels[label] ?? 0) + 1;
      for (const condition of row.conditions) conditions[condition] = (conditions[condition] ?? 0) + 1;
    }
    const training = multiLabel ? null : trainingGate(single, attribute);
    return {
      attribute, multiLabel,
      products: distinct(r => JSON.stringify([r.businessId, r.productId])),
      images: distinct(r => JSON.stringify([r.businessId, r.assetId])),
      designGroups: distinct(r => r.group), verifiedLabels: rows.length, labels, conditions,
      evidenceLinked: rows.filter(r => r.visualLabel?.visualEvidenceRegionId).length,
      featureRows: rows.filter(hasDinoFeature).length,
      rights: { businessImprovement: rows.filter(r => !r.publicSource).length, licensedPublic: rows.filter(r => r.publicSource).length },
      splits: Object.fromEntries(['train', 'validation', 'holdout'].map(split => {
        const inSplit = rows.filter(r => r.split === split);
        return [split, { labels: inSplit.length, groups: new Set(inSplit.map(r => r.group)).size,
          withFeatures: inSplit.filter(hasDinoFeature).length }];
      })),
      ready: training?.ready ?? false,
      blocker: attribute.startsWith('colour.') ? 'Measurement specialist. Reviewed condition slices are needed for validation.' :
        multiLabel ? 'Dedicated localized multi-label training protocol and reviewed coverage required.' : training?.reason,
    };
  });
}
