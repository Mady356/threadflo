import { createHash } from "node:crypto";
import sharp from "sharp";
import { AuthError } from "./auth";
import { sniffedMime } from "./invoice-upload";
/** Validate container signatures, not user filenames/extensions. Media is
 * served with nosniff and a sandbox; no model, transcoder or external fetch. */
export async function verifyOrderAttachment(
  bytes: Buffer,
  row: { size: number; sha256: string; mime: string },
) {
  if (
    bytes.length !== row.size ||
    createHash("sha256").update(bytes).digest("hex") !== row.sha256
  )
    throw new AuthError(
      "The original attachment differs from its reservation. Keep it and retry the same upload.",
      409,
    );
  const head = bytes.subarray(0, 128),
    ascii = head.toString("latin1");
  let valid = sniffedMime(bytes) === row.mime;
  if (row.mime.startsWith("image/")) {
    if (!valid)
      throw new AuthError("Choose a decodable JPEG, PNG or WebP photo.", 400);
    const info = await sharp(bytes, {
      limitInputPixels: 60_000_000,
      failOn: "error",
    }).metadata();
    valid = Boolean(info.width && info.height);
  } else if (row.mime === "audio/wav")
    valid = ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE";
  else if (row.mime === "audio/ogg") valid = ascii.startsWith("OggS");
  else if (row.mime === "audio/mpeg")
    valid =
      ascii.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224);
  else if (["audio/mp4", "video/mp4", "video/quicktime"].includes(row.mime))
    valid = bytes.length >= 16 && ascii.slice(4, 8) === "ftyp";
  else if (["audio/webm", "video/webm"].includes(row.mime))
    valid =
      head.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163])) &&
      ascii.includes("webm");
  if (!valid)
    throw new AuthError(
      "The attachment format does not match the selected photo, recording or document.",
      400,
    );
}
