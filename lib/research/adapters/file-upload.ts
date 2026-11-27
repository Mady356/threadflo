import { RESEARCH_CONTRACT_VERSION, ResearchError, type ResearchAdapter } from "../contract";

/** Uploaded CSV/XLSX/JSON/PDF sources. Datasets are created per uploaded file and sheet by lib/research/files/ingest.ts. */
export const fileUpload: ResearchAdapter = {
  manifest: {
    id: "file.upload",
    displayName: "Uploaded files",
    adapterVersion: "1.0.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: false,
    kind: "file",
    auth: { method: "file_upload", requiredPermissions: [], readOnlyCredentials: "yes" },
    endpoints: [],
    rateLimit: { requestsPerSecond: 1, maxRetries: 0, baseBackoffMs: 0 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false }, // uploads are stored by ingest, not fetched
    datasets: [],
    sensitivePaths: [],
    limitations: ["Rows are positional evidence; headers are not mapped to Threadflo fields.", "PDFs are stored, not extracted."],
  },
  async validate() { return { externalAccountId: "uploads", displayName: "Uploaded files", grantedPermissions: [] }; },
  async fetchPage() { throw new ResearchError("uploaded files are ingested, not collected", "unsupported", 422); },
};
