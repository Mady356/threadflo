#!/usr/bin/env node
// Vercel's ignore step for both projects that build from this repository (vercel.json "ignoreCommand").
// Exit 1 = build, exit 0 = skip. Branches listed as false in vercel.json never reach this script.
//
// - threadflo-hq (the founder HQ) builds only the branches HQ follows, as Preview deployments, so
//   hq.threadflo.in updates by itself on every merge. Every other branch is skipped there.
// - Any other project (the merchant app) never builds those branches, whatever Vercel calls the build. A merge to
//   main must not put the merchant app live. Every other branch builds as before.
// - Branches named hq/… hold code that agents wrote in an HQ job. No project ever builds them: a preview would run
//   that code with preview settings before a person has read it. vercel.json switches them off as well.
export const HQ_PROJECT_ID = "prj_6QTZfmBrh7pkJ8s3g7Qnn95sr7cW";
export const HQ_BRANCHES = ["main", "claude/hq-worker-queue"];

export const isJobBranch = branch => /^hq\//i.test(branch);

export function shouldBuild({ project, branch }) {
  if (isJobBranch(branch)) return false;
  if (project === HQ_PROJECT_ID) return HQ_BRANCHES.includes(branch);
  return !HQ_BRANCHES.includes(branch);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const project = process.env.VERCEL_PROJECT_ID ?? "", branch = process.env.VERCEL_GIT_COMMIT_REF ?? "";
  const build = shouldBuild({ project, branch });
  console.log(`${build ? "Building" : "Skipping"} ${branch || "(no branch)"} for ${project === HQ_PROJECT_ID ? "threadflo-hq" : project || "(no project)"} as ${process.env.VERCEL_ENV || "(no environment)"}`);
  process.exit(build ? 1 : 0);
}
