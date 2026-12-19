import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { applyPassportReview } from "@/lib/server/passport-review";
import { validateProfile } from "@/lib/smart-capture/validation";
const root = () => process.env.THREADFLO_CLASSIFICATION_EVIDENCE_DIR;
function allowed(r: Request) {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.THREADFLO_CLASSIFICATION_FIXTURE === "1" &&
    root() &&
    /^127\.0\.0\.1:\d+$/.test(r.headers.get("host") ?? "")
  );
}
const read = async () => {
  const path = join(root()!, "ui-profile.json");
  try {
    return validateProfile(JSON.parse(await readFile(path, "utf8")));
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
    return validateProfile(
      JSON.parse(
        await readFile(join(root()!, "enriched-products/P002.json"), "utf8"),
      ).profile,
    );
  }
};
function data(profile: ReturnType<typeof validateProfile>) {
  return {
    product: {
      id: profile.subject.item_id,
      title: "Museum cap · public-photo fixture",
      code: "DEMO-CAP-002",
      category: "cap",
      entity: "synthetic-demo-only",
      location: null,
      legacyColour: null,
    },
    canEdit: true,
    profiles: [
      {
        id: profile.profile_id,
        scope: profile.subject.scope,
        variant: profile.subject.variant_id,
        lot: null,
        piece: null,
      },
    ],
    profile,
    photoLinks: {
      expiresAt: Date.now() + 3_600_000,
      urls: Object.fromEntries(
        profile.assets.map((a) => [
          a.asset_id,
          {
            original:
              "/design-review-assets/classification/fixture?photo=" +
              a.asset_id,
            thumbnail:
              "/design-review-assets/classification/fixture?photo=" +
              a.asset_id,
          },
        ]),
      ),
    },
  };
}
export async function GET(request: Request) {
  if (!allowed(request)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const photo = url.searchParams.get("photo");
  if (photo) {
    const m = JSON.parse(
      await readFile(join(root()!, "manifest.frozen.json"), "utf8"),
    );
    const p = m.products
      .find((p: any) => p.id === "P002")
      ?.photos.find((p: any) => p.sha256 === photo);
    if (!p) return new Response("Not found", { status: 404 });
    return new Response(await readFile(join(root()!, p.file)), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" },
    });
  }
  if (url.searchParams.get("view") === "stock")
    return NextResponse.json({
      at: new Date().toISOString(),
      locations: [],
      custody: [],
    });
  return NextResponse.json(data(await read()), {
    headers: { "Cache-Control": "no-store" },
  });
}
let pending = Promise.resolve();
export async function POST(request: Request) {
  if (!allowed(request)) return new Response("Not found", { status: 404 });
  const body = await request.json();
  let output: any;
  const work = pending.then(async () => {
    const profile = await read();
    const result = applyPassportReview(
      profile,
      body,
      "local-fixture-staff",
      new Date().toISOString(),
    );
    await writeFile(
      join(root()!, "ui-profile.json"),
      JSON.stringify(result.document, null, 2) + "\n",
      { mode: 0o600 },
    );
    output = data(result.document);
  });
  pending = work.catch(() => {});
  try {
    await work;
    return NextResponse.json(output);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: e.status ?? 400 });
  }
}
