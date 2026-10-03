import type { UploadCheckpoint } from "./client";
/** Supabase TUS: scoped signed token, six-MB chunks, no public bucket fallback. */
export async function resumableCapture(
  file: File,
  pending: UploadCheckpoint,
  persist?: (value: UploadCheckpoint) => Promise<void>,
) {
  const { Upload } = await import("tus-js-client");
  const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!project) throw Error("Storage configuration unavailable.");
  const base = new URL(project);
  base.hostname = base.hostname.replace(
    /\.supabase\.co$/,
    ".storage.supabase.co",
  );
  const endpoint = `${base.origin}/storage/v1/upload/resumable`;
  if (pending.uploadUrl && new URL(pending.uploadUrl).origin !== base.origin)
    throw Error("Saved upload endpoint does not match this environment.");
  await new Promise<void>((resolve, reject) => {
    const upload = new Upload(file, {
      endpoint,
      uploadUrl: pending.uploadUrl,
      headers: { "x-signature": String(pending.session.token) },
      chunkSize: 6 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000],
      storeFingerprintForResuming: false,
      removeFingerprintOnSuccess: true,
      metadata: {
        bucketName: String(pending.session.bucket),
        objectName: String(pending.session.path),
        contentType: file.type,
        cacheControl: "3600",
      },
      onAfterResponse: async () => {
        if (upload.url) {
          pending.uploadUrl = upload.url;
          await persist?.(pending);
        }
      },
      onSuccess: () => resolve(),
      onError: reject,
    });
    upload.start();
  });
}
