// Tests of HQ Sales (docs/plans/hq-sales.md). Step 1.1 replaces this placeholder.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

test("the plan is in the repository", () => assert.ok(existsSync("docs/plans/hq-sales.md")));
