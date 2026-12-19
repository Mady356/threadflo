/** Provider-local development now uses the unified, separate-worker fixture environment. */
process.env.PORT ??= process.env.META_EXPLORER_PORT ?? "3195";
console.log("Meta research development uses the unified synthetic Explorer and standard worker; no provider accounts are pre-seeded.");
await import("../research-dev.mts");
