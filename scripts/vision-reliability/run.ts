import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { requestClassification } from "../../lib/vision/category/classification-provider";
import { BudgetClassificationStore } from "../../lib/vision/category/classification-budget-store";
import { CAP_TAXONOMY_11 } from "../../lib/vision/category/taxonomy";
import {
  accepted,
  binary,
  channels,
  dominant,
  field,
  forms,
  gate,
  textForms,
} from "./questions";
import type { ClassificationQuestion } from "../../lib/vision/category/classification";

async function main() {
  const [source, out, scope = "calibration"] = process.argv.slice(2);
  const read = async (name: string) =>
    JSON.parse(await readFile(join(source, name), "utf8"));
  const manifest = await read("products.prepared.json");
  const groups = await read("groups.normalized.json");
  const baseline = groups.filter(
    (r: any) => r.method === "A" && r.photoIndex === 0,
  );
  const sample = [...baseline]
    .sort((a, b) => a.images[0].localeCompare(b.images[0]))
    .slice(0, 30);
  await mkdir(join(out, "receipts"), { recursive: true, mode: 0o700 });
  const protocol = {
    version: "cap-artwork-reliability-1",
    sample: sample.map((r) => ({ id: r.product, sha: r.images[0] })),
    calibration: 3,
    rule: "A frozen exact binary; B predominant-form Choice diagnostic; C constrained independent labels; D presence and text/graphic routing; E explicit distinguishing evidence; F verify E positives. Reverse baseline yes/no option order as a separate diagnostic. Unknown is excluded from proposals. Complete set precision and recall include abstention misses.",
  };
  const protocolPath = join(out, "question-study.json");
  const frozen = JSON.stringify(protocol, null, 2) + "\n";
  const prior = await readFile(protocolPath, "utf8").catch(() => null);
  if (prior && prior !== frozen) throw Error("Frozen cohort changed");
  if (!prior) await writeFile(protocolPath, frozen);
  const fresh =
    scope === "fresh"
      ? JSON.parse(await readFile(join(out, "fresh-candidates.json"), "utf8"))
          .candidates
      : [];
  if (scope === "fresh") {
    const sealed = JSON.stringify(
      {
        version: protocol.version,
        cohort: fresh.map((f: any) => ({ id: f.id, sha256: f.sha256 })),
        comparison: ["A", "D"],
        selection:
          "D selected on development F1, with uncapped label count; score only after independent founder labels.",
      },
      null,
      2,
    );
    const path = join(out, "fresh-protocol.json");
    const existing = await readFile(path, "utf8").catch(() => null);
    if (existing && existing !== sealed) throw Error("Fresh protocol changed");
    if (!existing) await writeFile(path, sealed);
    sample.splice(
      0,
      sample.length,
      ...fresh.map((f: any) => ({
        product: f.id,
        images: [f.sha256],
        questions: baseline[0].questions,
      })),
    );
  }
  const key = (
    await readFile(
      process.env.TYPESAFE_API_KEY_FILE ||
        "/private/tmp/threadflo-typesafe-access/api-key",
      "utf8",
    )
  ).trim();
  const store = new BudgetClassificationStore(
    join(out, "budget.sqlite"),
    "cap-reliability",
    5,
    Number(process.env.TYPE_SAFE_PREPAID_USD),
  );
  try {
    for (const [index, row] of sample.entries()) {
      if (scope === "calibration" && index >= 3) break;
      const f =
        scope === "fresh"
          ? fresh[index]
          : manifest.find((x: any) => x.id === row.product).photos[0];
      const original = await readFile(
        join(scope === "fresh" ? out : source, f.file),
      );
      if (createHash("sha256").update(original).digest("hex") !== f.sha256)
        throw Error("Changed photo bytes");
      const calls: Record<string, unknown> = {};
      async function ask(name: string, questions: ClassificationQuestion[]) {
        const timing: Record<string, number> = {};
        const receipt = await requestClassification({
          businessId: "public-cap-reliability",
          entityId: "research",
          profileId: row.product,
          images: [
            {
              assetId: f.sha256,
              sha256: f.sha256,
              original,
              authorizedForExternalProcessing: true,
            },
          ],
          questions,
          store,
          key,
          remainingUsd: 5,
          taxonomy: CAP_TAXONOMY_11,
          questionVersion: protocol.version,
          maxQuestions: 32,
          onTiming: (stage, ms) => (timing[stage] = ms),
        });
        await writeFile(
          join(out, "receipts", receipt.key + ".json"),
          JSON.stringify(receipt) + "\n",
        );
        calls[name] = {
          key: receipt.key,
          usage: receipt.costUsd,
          timing,
          status: receipt.status,
        };
        if (receipt.status !== "completed")
          throw Error(
            "Provider response saved: " +
              receipt.status +
              " " +
              receipt.httpStatus,
          );
        return receipt.answers!;
      }
      const previous = row.questions.filter(
        (q: ClassificationQuestion) => q.attribute === field,
      );
      if (scope === "fresh") {
        const a = await ask("A", previous);
        const initial = await ask("D_gate", [gate, channels]);
        const channel = initial.channel.choice;
        const routed =
          channel === "text"
            ? textForms
            : channel === "graphic"
              ? forms.filter((x) => !textForms.includes(x))
              : forms;
        const d =
          initial.gate.choice === "present"
            ? accepted(await ask("D", binary("constrained", routed)), routed)
            : [];
        await writeFile(
          join(out, row.product + ".json"),
          JSON.stringify(
            {
              product: row.product,
              sha: f.sha256,
              calls,
              methods: {
                A:
                  a[previous[0].id].choice === "visible"
                    ? previous
                        .filter(
                          (q: ClassificationQuestion) =>
                            q.option !== "__visibility" &&
                            a[q.id].choice === "yes",
                        )
                        .map((q: ClassificationQuestion) => q.option)
                    : [],
                D: d,
              },
            },
            null,
            2,
          ),
        );
        continue;
      }
      if (
        await readFile(join(out, row.product + ".json"), "utf8").catch(
          () => null,
        )
      )
        continue;
      const a = row.attributes.find((x: any) => x.key === field);
      const reversed = await ask(
        "order",
        previous.map((q: ClassificationQuestion) =>
          q.option === "__visibility"
            ? q
            : {
                ...q,
                question: {
                  ...q.question,
                  criteria: Object.fromEntries(
                    Object.entries(q.question.criteria).reverse(),
                  ),
                },
              },
        ),
      );
      const b = await ask("B", [gate, dominant]);
      const c = await ask("C", [gate, ...binary("constrained")]);
      const initial = await ask("D_gate", [gate, channels]);
      const channel = initial.channel.choice;
      const routed =
        channel === "text"
          ? textForms
          : channel === "graphic"
            ? forms.filter((x) => !textForms.includes(x))
            : forms;
      const d =
        initial.gate.choice === "present"
          ? accepted(await ask("D", binary("constrained", routed)), routed)
          : [];
      const e = await ask("E", [gate, ...binary("evidence")]);
      const positives = e.gate.choice === "present" ? accepted(e) : [];
      const v = positives.length
        ? accepted(await ask("F", binary("verify", positives)), positives)
        : [];
      const result = {
        product: row.product,
        sha: f.sha256,
        calibration: index < 3,
        calls,
        methods: {
          A: a.value || [],
          order:
            reversed[previous[0].id].choice === "visible"
              ? previous
                  .filter(
                    (q: ClassificationQuestion) =>
                      q.option !== "__visibility" &&
                      reversed[q.id].choice === "yes",
                  )
                  .map((q: ClassificationQuestion) => q.option)
              : [],
          B:
            b.gate.choice === "present" && b.dominant.choice !== "unresolved"
              ? [b.dominant.choice]
              : [],
          C: c.gate.choice === "present" ? accepted(c) : [],
          D: d,
          E: positives,
          F: v,
        },
      };
      await writeFile(
        join(out, row.product + ".json"),
        JSON.stringify(result, null, 2) + "\n",
      );
      console.log(row.product);
    }
  } finally {
    await writeFile(
      join(out, "budget.json"),
      JSON.stringify(store.snapshot(), null, 2),
    );
    store.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
