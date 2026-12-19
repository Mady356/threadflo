// Curated literal checks for findings whose resolution claim names something
// that is visible in the repository. Each one confirms only what its basis
// says; none of them replaces the audit, CI run or approval the finding cites.
import type { ResolutionCheck } from "./evidence";

export const RESOLUTION_CHECKS: Readonly<
  Record<string, readonly ResolutionCheck[]>
> = {
  "TF-01": [
    {
      id: "tf-01-next-pin",
      path: "package.json",
      text: '"next": "15.5.29"',
      expect: "present",
      basis: "The finding names the patched Next pin 15.5.29.",
    },
    {
      id: "tf-01-sharp-pin",
      path: "package.json",
      text: '"sharp": "0.35.6"',
      expect: "present",
      basis: "The finding names the patched Sharp pin 0.35.6.",
    },
  ],
  "TF-F01": [
    {
      id: "tf-f01-tar-lock",
      path: "bridge-desktop/package-lock.json",
      text: '"resolved": "https://registry.npmjs.org/tar/-/tar-8.1.2.tgz"',
      expect: "present",
      basis: "The finding says the packaging lock selects tar 8.1.2.",
    },
  ],
};
