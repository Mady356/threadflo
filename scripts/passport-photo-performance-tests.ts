import assert from "node:assert/strict";
import { signPassportPhotos } from "../lib/server/passport-photos";
import type { ClothingProfile } from "../lib/smart-capture/validation";
const scope = {
  business: "b",
  product: "p",
  entity: "e",
  profile: "profile",
  line: "line",
};
const stored = (id: string, extra = {}) => ({
  id,
  business_id: "b",
  entity_id: "e",
  line_id: "line",
  mode: "product",
  status: "stored",
  target_type: "product",
  target_id: "p",
  original_path: `business/b/capture/${id}/original`,
  metadata: {
    original: { mime_type: "image/jpeg" },
    derivatives: [
      {
        purpose: "thumbnail",
        file: { storage_key: `business/b/capture/${id}/thumbnail` },
      },
    ],
  },
  ...extra,
});
function fixture(
  rows: ReturnType<typeof stored>[],
  binding: unknown = null,
  signError = false,
) {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  const signed: string[][] = [];
  const db = {
    from(table: string) {
      const entry = { table, filters: {} as Record<string, unknown> };
      calls.push(entry);
      const q: any = {
        select() {
          return q;
        },
        eq(k: string, v: unknown) {
          entry.filters[k] = v;
          return q;
        },
        in(k: string, v: unknown) {
          entry.filters[k] = v;
          return q;
        },
        maybeSingle() {
          return q;
        },
        then(resolve: (v: unknown) => unknown) {
          return Promise.resolve({
            data: table === "capture_assets" ? rows : binding,
            error: null,
          }).then(resolve);
        },
      };
      return q;
    },
    storage: {
      from() {
        return {
          async createSignedUrls(paths: string[], ttl: number) {
            assert.equal(ttl, 60);
            signed.push(paths);
            return {
              error: signError ? Error("unavailable") : null,
              data: paths.map((path) => ({
                path,
                signedUrl: "https://storage.invalid/" + path,
                error: null,
              })),
            };
          },
        };
      },
    },
  };
  return {
    db: db as unknown as Parameters<typeof signPassportPhotos>[0],
    calls,
    signed,
  };
}
const profile = (ids: string[]) =>
  ({
    assets: ids.map((asset_id) => ({ asset_id, kind: "image" })),
  }) as ClothingProfile;
async function main() {
  const good = fixture([stored("a"), stored("b")]);
  const links = await signPassportPhotos(good.db, scope, profile(["a", "b"]));
  assert.equal(good.calls.length, 1);
  assert.equal(good.signed.length, 1);
  assert.equal(good.signed[0].length, 4);
  assert.deepEqual(Object.keys(links.urls), ["a", "b"]);
  assert.ok(links.expiresAt > Date.now());
  assert.equal(good.calls[0].filters.business_id, "b");
  assert.equal(good.calls[0].filters.entity_id, "e");
  assert.equal(good.calls[0].filters.line_id, "line");
  const bad = fixture([
    stored("other-business", { business_id: "other" }),
    stored("other-product", { target_id: "other" }),
    stored("wrong-line", { line_id: "other" }),
    stored("unverified", { status: "uploading" }),
    stored("doc", {
      metadata: { original: { mime_type: "application/pdf" }, derivatives: [] },
    }),
    stored("path", { original_path: "business/other/capture/path/original" }),
  ]);
  assert.deepEqual(
    (
      await signPassportPhotos(
        bad.db,
        scope,
        profile([
          "other-business",
          "other-product",
          "wrong-line",
          "unverified",
          "doc",
          "path",
        ]),
      )
    ).urls,
    {},
  );
  assert.equal(bad.signed.length, 0);
  const draft = fixture(
    [stored("draft", { target_type: "draft", target_id: "d" })],
    { draft_id: "d", line_id: "line" },
  );
  assert.ok(
    (await signPassportPhotos(draft.db, scope, profile(["draft"]))).urls.draft,
  );
  assert.equal(draft.calls.length, 2);
  assert.equal(draft.calls[1].filters.profile_id, "profile");
  const mismatch = fixture(
    [stored("draft", { target_type: "draft", target_id: "d" })],
    { draft_id: "different", line_id: "line" },
  );
  assert.deepEqual(
    (await signPassportPhotos(mismatch.db, scope, profile(["draft"]))).urls,
    {},
  );
  const unavailable = fixture([stored("a")], null, true);
  assert.deepEqual(
    (await signPassportPhotos(unavailable.db, scope, profile(["a"]))).urls,
    {},
  );
  console.log(
    "PASS private-photo batching: one lookup/sign call, exact tenant/product/line binding, draft binding, unverified/document/path rejection, and storage-failure fallback.",
  );
}
void main();
