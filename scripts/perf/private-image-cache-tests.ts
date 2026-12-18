// Product photo thumbnails: ETag + private, no-cache; a matching tag costs a 304 and no storage read.
import assert from "node:assert/strict";
import { imageTag, revalidatedImage } from "../../lib/server/private-image-cache";

async function main() {
  const tag = imageTag("passport", "11111111-1111-4111-8111-111111111111", "thumb 1/\"x\"");
  assert.match(tag, /^"[A-Za-z0-9:._-]+"$/, "tag is a quoted, header-safe strong validator");
  assert.equal(tag, imageTag("passport", "11111111-1111-4111-8111-111111111111", "thumb 1/\"x\""), "stable for the same asset");
  assert.notEqual(tag, imageTag("passport", "11111111-1111-4111-8111-111111111111", "thumb 2"), "a new derivative changes the tag");

  let reads = 0;
  const load = async () => { reads++; return new Uint8Array([1, 2, 3]); };
  const url = "http://127.0.0.1/api/products/p/passport/photo/a?view=thumbnail";

  const first = await revalidatedImage(new Request(url), tag, "image/jpeg", load);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, no-cache", "never shared caches; revalidate every view");
  assert.equal(first.headers.get("etag"), tag);
  assert.equal(first.headers.get("vary"), "Cookie, Authorization");
  assert.equal(first.headers.get("content-type"), "image/jpeg");
  assert.equal(first.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(new Uint8Array(await first.arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.equal(reads, 1);

  for (const header of [tag, `W/${tag}`, `"other", ${tag}`, "*"]) {
    const repeat = await revalidatedImage(new Request(url, { headers: { "if-none-match": header } }), tag, "image/jpeg", load);
    assert.equal(repeat.status, 304, `304 for If-None-Match: ${header}`);
    assert.equal(repeat.headers.get("etag"), tag);
    assert.equal(repeat.headers.get("cache-control"), "private, no-cache");
    assert.equal((await repeat.arrayBuffer()).byteLength, 0);
  }
  assert.equal(reads, 1, "an unchanged photo is not read from storage again");

  const changed = await revalidatedImage(new Request(url, { headers: { "if-none-match": '"old"' } }), tag, "image/webp", load);
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get("content-type"), "image/webp");
  assert.equal(reads, 2);
  console.log("PASS private image revalidation: 200 with ETag + private, no-cache; 304 without a storage read when unchanged");
}
void main();
