export const inspectionPath = "/internal/research/intelligence";

/** Hosted inspection lives only on the generated URL covered by the project's Vercel SSO. */
export function isHostedInspection(host: string | null) {
  const deployment = process.env.VERCEL_URL;
  return process.env.VERCEL_ENV === "preview" && Boolean(deployment?.endsWith(".vercel.app")) && host === deployment;
}
