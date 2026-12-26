import type { Metadata, Viewport } from "next";
import { cache } from "react";
import { PicksFamilyPage } from "@/components/picks/PicksFamilyPage";
import { appOrigin } from "@/lib/marketing";
import { plural } from "@/lib/picks/model";
import { picksPage, picksUrl } from "@/lib/server/picks";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ code: string }> };
const page = cache((code: string) => picksPage(code));

/** What WhatsApp shows under the link: the shop's name and the first piece. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params, found = await page(code).catch(() => null), shop = found?.shop.name;
  const title = found && !found.closed ? `${plural(found.items.length, "piece")} from ${shop}` : shop || "Picks", description = found && !found.closed ? "Tap the heart on the ones you like." : "", photo = found && !found.closed ? found.items.find((i) => i.photo && i.state !== "gone")?.photo ?? found.items.find((i) => i.photo)?.photo : null;
  return { title, description, robots: { index: false, follow: false }, referrer: "same-origin", metadataBase: new URL(picksUrl("x").startsWith("https://threadflo.in") ? "https://threadflo.in" : appOrigin()), openGraph: { title, description, siteName: shop || "threadflo", type: "website", ...(photo ? { images: [photo] } : { images: [] }) }, twitter: { card: photo ? "summary_large_image" : "summary", title, description } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#FBF7EF" };

export default async function Page({ params }: Props) {
  const { code } = await params;
  return <PicksFamilyPage page={await page(code)} link={picksUrl(code)} />;
}
