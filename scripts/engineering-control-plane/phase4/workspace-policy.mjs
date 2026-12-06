export const source = "0a76b24af49cefb262a228d43ee9ea1d6a0ea3a8";
export const origin = "https://github.com/Mady356/threadflo.git";
export const lockfileDigest = "c42ca93998fe9b9e635b9e35592dea785df8515b550a3afde4a4b7668b7ff534";
const safe = path => typeof path === "string" && path.length <= 180 && /^[A-Za-z0-9_/.-]+$/.test(path)
  && !path.split("/").some(part => !part || part.startsWith("."));
export const fixturePath = path => safe(path) && /^scripts\/engineering-workspace-fixtures\/[a-z][a-z0-9-]*\.test\.ts$/.test(path);
export const canRead = path => safe(path) && /^(?:app\/internal\/control-room(?:$|\/(?!goals(?:\/|$)))|lib\/living-map(?:\/|$)|docs\/architecture(?:\/|$)|scripts\/living-map[\w.-]+\.ts$|scripts\/control-room-tests\.ts$|scripts\/engineering-workspace-fixtures(?:\/|$))/.test(path);
export const canWrite = path => fixturePath(path) || (canRead(path) &&
  /^(?:app\/internal\/control-room\/|lib\/living-map\/)[A-Za-z0-9_/-]+\.tsx?$/.test(path) &&
  !/(?:^|\/)(?:page|layout|route|control-room-sources|engineering-registry|engineering|access|auth|operators)\.tsx?$/.test(path));

export const nativeChecks = Object.freeze({
  types: "TypeScript no-emit", lint: "ESLint on changed files", "control-room": "Control Room acceptance",
  "living-map": "Living Map unit and fixture tests", metrics: "Metric reads and bounded coverage", build: "Production Next.js build",
});
