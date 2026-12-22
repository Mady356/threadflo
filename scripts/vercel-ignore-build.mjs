#!/usr/bin/env node
// Vercel's ignore step for both projects that build from this repository (vercel.json "ignoreCommand").
// Exit 1 = build, exit 0 = skip. Branches listed as false in vercel.json never reach this script.
// `main` MUST stay false there: it is the merchant app's production branch, so a Git build of it would be a
// production deploy. This script cannot tell that apart from a production deploy a founder makes by hand.
//
// - threadflo-hq (the founder HQ) builds only the branches HQ follows, as Preview deployments, so
//   hq.threadflo.in updates by itself on every merge. Every other branch is skipped there.
// - Any other project (the merchant app) keeps its old rule for those branches: never built from Git.
//   Its production deploys stay manual and always build. Every other branch builds as before.
export const HQ_PROJECT_ID = "prj_6QTZfmBrh7pkJ8s3g7Qnn95sr7cW";
export const HQ_BRANCHES = ["claude/hq-worker-queue"];

export function shouldBuild({ project, branch, env }) {
  if (project === HQ_PROJECT_ID) return HQ_BRANCHES.includes(branch);
  // The merchant app's production deploys (made by hand from main) always build.
  if (env === "production") return true;
  return !HQ_BRANCHES.includes(branch);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const project = process.env.VERCEL_PROJECT_ID ?? "", branch = process.env.VERCEL_GIT_COMMIT_REF ?? "", env = process.env.VERCEL_ENV ?? "";
  const build = shouldBuild({ project, branch, env });
  console.log(`${build ? "Building" : "Skipping"} ${branch || "(no branch)"} for ${project === HQ_PROJECT_ID ? "threadflo-hq" : project || "(no project)"}`);
  process.exit(build ? 1 : 0);
}
