import { MotifIdentities } from "@/components/vision/motif-identities/MotifIdentities";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";
import { syntheticIdentityCatalogue } from "@/lib/vision/motif-identity-fixture";
import "@/components/vision/saree-capture/saree-capture.css";

export default async function MotifIdentitiesPage({ searchParams }: { searchParams: Promise<{ preview?: string; entity?: string }> }) {
  const query = await searchParams;
  if (!motifIdentitiesEnabled()) return <main className="gpc"><p className="gpc-note">Motif identities are off.</p></main>;
  if (query.preview === "1") return <MotifIdentities preview={syntheticIdentityCatalogue()} />;
  return <MotifIdentities entityId={query.entity || ""} />;
}
