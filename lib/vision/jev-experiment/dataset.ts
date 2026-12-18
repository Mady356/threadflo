import { isRelationship, type DesignRelationship } from "./taxonomy";

export type PhotoRecord = {
  id: string;
  designFamilyId: string;
  businessId: string;
  authorizedExternalProcessing: boolean;
  quality: "clear" | "blurred" | "folded" | "partial" | "poor_light" | "multi_garment";
  category: string;
};

export type PairRecord = {
  id: string;
  leftId: string;
  rightId: string;
  queryFamilyId: string;
  truth: DesignRelationship | null;
  reviewer: string | null;
  unassessable: boolean;
};

export type DatasetManifest = {
  datasetVersion: string;
  preprocessingVersion: string;
  holdoutFamilies: string[];
  photos: PhotoRecord[];
  pairs: PairRecord[];
  note: string;
};

export function assertManifest(manifest: DatasetManifest) {
  const photos = new Map(manifest.photos.map((photo) => [photo.id, photo]));
  const families = new Set(manifest.holdoutFamilies);
  for (const pair of manifest.pairs) {
    const left = photos.get(pair.leftId);
    const right = photos.get(pair.rightId);
    if (!left || !right) throw new Error(`Pair ${pair.id} references a missing photograph.`);
    if (left.businessId !== right.businessId) throw new Error(`Pair ${pair.id} crosses tenants.`);
    if (pair.truth !== null && !isRelationship(pair.truth)) throw new Error(`Pair ${pair.id} has an unknown label.`);
    const holdout = families.has(pair.queryFamilyId);
    if (holdout && !families.has(left.designFamilyId)) throw new Error(`Holdout pair ${pair.id} leaks a development photograph.`);
  }
  const devPhotos = new Set(manifest.pairs.filter((pair) => !families.has(pair.queryFamilyId)).flatMap((pair) => [pair.leftId, pair.rightId]));
  for (const id of devPhotos) {
    const photo = photos.get(id);
    if (photo && families.has(photo.designFamilyId)) throw new Error(`Development pair uses holdout family photograph ${id}.`);
  }
}

export function splitPairs(manifest: DatasetManifest) {
  assertManifest(manifest);
  const holdout = new Set(manifest.holdoutFamilies);
  return {
    development: manifest.pairs.filter((pair) => !holdout.has(pair.queryFamilyId) && pair.truth && !pair.unassessable),
    holdout: manifest.pairs.filter((pair) => holdout.has(pair.queryFamilyId) && pair.truth && !pair.unassessable),
  };
}
