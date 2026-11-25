"""Build the consolidated four-module state registry from each module's own matrix.

Inherited verdicts are copied verbatim; current-head verdicts are only set where this
integration actually re-verified something. Run: python3 scripts/integration/four-module-registry.py
"""
import json, re, collections
OUT = "docs/integration/four-module"
SRC = {"Purchase": "PR #21 @ 9a013e12", "Production": "PR #23 @ 96d3d78d (via #29)",
       "Sales": "PR #29 @ 075fa099", "More": "PR #33 @ 854628c7"}
OWNER = {"Purchase": "Purchase (PR #21)", "Production": "Production (PR #23/#29)",
         "Sales": "Sales (PR #29)", "More": "More (PR #33)"}
SUPERSEDED = {  # node -> (canonical replacement, decision)
    "2464:15759": ("2774:6085", "Owner 25 Nov: C01 is the only linked Production Order detail (O38)"),
    "2471:9974": ("2774:6085", "Owner 25 Nov: C01 is the only linked Production Order detail (F33)"),
    "2471:10470": ("2774:6085", "Owner 25 Nov: C01 is the only linked Production Order detail (F35)"),
    "2389:7048": ("2582:5514", "Integration rule C: More Item details canonical; Purchase reference is an approved historical layout difference"),
    "2389:7090": ("2658:6846", "Integration rule C: More Supplier details canonical; Purchase reference is an approved historical layout difference"),
    "2441:6563": ("Sales V2 browsing-first cart", "Integration rule D: older S09 cart illustration superseded"),
    "2441:6767": ("Sales V2 browsing-first cart", "Integration rule D: older S12 cart illustration superseded"),
    "2464:15066": ("explicit Sales Order actions destination", "Owner rejected O29 header overflow; not revived"),
    "2475:10274": ("ADV01-ADV29", "Owner-approved Manage advance workflow supersedes I32 ledger presentation"),
}
# States whose current-head behaviour this integration changed or must re-verify.
INTEGRATION_NOTES = {
    "2572:8959": ("More S02 /more/purchases now renders Purchase's records list (2387:8335 layout) plus More's search/?q=; More's recaptured visual PASS is not inherited", "More + Purchase"),
    "2567:5372": ("More home keeps canReadMaster filtering and owner/admin-only Bridge row that PR #33 had removed", "More"),
    "2574:5427": ("More production record 'Open production workflow' now opens canonical C01 (?order=) with Back to the More record", "More + Production"),
    "2464:15042": ("O28 'Edit ›' now opens canonical C01 (?order=<id>&returnTo=<origin SO>); browser-verified on full chain: 2-order batch, allocations preserved, Back to origin SO, no stock/job/SO change. Functional PASS (current head); visual NOT VERIFIED (Edit label weight differs from reference)", "Production + Sales owner"),
    "2464:15988": ("O43 'Edit ›' opens canonical C01; browser-verified: C02 save persisted revision 2, Back to origin SO, no stock/job/SO change. Functional PASS (current head); visual NOT VERIFIED", "Production + Sales owner"),
}
rows = []
def add(module, workflow, node, name, route, entry, iv, ifn, evidence, commit=None, exception=""):
    status = "SUPERSEDED" if node in SUPERSEDED else "CANONICAL"
    note = INTEGRATION_NOTES.get(node)
    rows.append({
        "figmaNode": node, "module": module, "workflow": workflow, "state": name,
        "status": status, "supersededBy": SUPERSEDED.get(node, (None,))[0],
        "decision": SUPERSEDED.get(node, (None, None))[1],
        "route": route, "entryConditions": entry,
        "inherited": {"visual": iv, "functional": ifn, "sourceCommit": commit or SRC[module], "evidence": evidence},
        "currentHead": {"visual": "NOT VERIFIED", "functional": "PASS (connected browser)" if node in ("2464:15042", "2464:15988") else "NOT VERIFIED (state level); see suite results",
                        "integrationNote": note[0] if note else None},
        "exception": exception or None,
        "owner": (note[1] if note else OWNER[module]),
    })

p = json.load(open("docs/implementation/purchase-state-matrix.json"))
for r in p["states"]:
    add("Purchase", r.get("section"), r["node"], r["screen"], r.get("actualRoute") or r.get("route"),
        r.get("verificationBoundary"), r["visualParity"], r["functionalParity"],
        "docs/implementation/purchase-state-matrix.json", exception=r.get("issue") or r.get("unresolvedReason") or "")

pm = json.load(open("docs/design-review/production-completion/matrix.json"))["matrix"]
for r in pm:
    add("Production", "Production core (63 frames)", r["node"], r["name"], r.get("route"), r.get("functionalScope"),
        r["visual"], r["functional"], "docs/design-review/production-completion/matrix.json",
        exception="; ".join(map(str, r.get("differences") or [])))
for node, name in zip(["2774:6085", "2774:6116", "2774:6150", "2774:6181", "2774:6209", "2774:6239"],
                      ["C01 · Production Order detail", "C02", "C03", "C04", "C05", "C06"]):
    add("Production", "Issued-work amendments C01-C06", node, name, "/production?section=orders&order=<id>",
        "Linked Production Order (Production, Sales order, fulfilment, direct URL)", "NOT VERIFIED", "PASS (connected)",
        "docs/sales-v2/production-amendments-checkpoint-2026-11-24.md; docs/sales-v2/production-c01-entry-2026-11-25.md",
        commit="PR #29 @ 075fa099")

s = json.load(open("docs/sales-v2/state-matrix.json"))
for r in s["rows"]:
    route = r["route"]
    add("Sales", r["state"][:1] + "-family", r["figmaId"], r["uiState"],
        route.get("contract"), route.get("actualRecordedUrl"), r["visualStatus"], r["functionalStatus"],
        "docs/sales-v2/state-matrix.json", exception="; ".join(r.get("remainingDifference") or []))

md = open("docs/implementation/more-approved-redesign/parity/MATRIX.md").read()
verdict = lambda cell: (re.match(r"\s*(PASS|FAIL|NOT VERIFIED)", cell) or [None, "NOT VERIFIED"])[1]
for line in md.splitlines():
    m = re.match(r"\| \[(\d+:\d+)\]\([^)]*\) \| ([^|]*) \| ([^|]*) \| ([^|]*) \| ([^|]*) \| ([^|]*) \|", line)
    if m:
        add("More", m.group(3).split("·")[0].strip(), m.group(1), m.group(3).strip(), m.group(2).strip(), None,
            verdict(m.group(4)), verdict(m.group(5)), "docs/implementation/more-approved-redesign/parity/MATRIX.md",
            exception=m.group(6).strip())

counts = collections.Counter(r["module"] for r in rows)
dup = [n for n, c in collections.Counter((r["module"], r["figmaNode"]) for r in rows).items() if c > 1]
summary = {
    "rows": len(rows), "byModule": counts,
    "expectedBaselines": {"Purchase": 142, "Production": "63 + 6", "Sales": 415, "More": 124},
    "status": collections.Counter(r["status"] for r in rows),
    "activeCanonical": sum(r["status"] == "CANONICAL" for r in rows),
    "inheritedVisual": collections.Counter(r["inherited"]["visual"] for r in rows if r["status"] == "CANONICAL"),
    "inheritedFunctional": collections.Counter(r["inherited"]["functional"] for r in rows if r["status"] == "CANONICAL"),
    "currentHeadVisual": collections.Counter(r["currentHead"]["visual"] for r in rows),
    "duplicateNodeWithinModule": dup,
    "crossModuleNodes": sorted({r["figmaNode"] for r in rows} & {x for x in (n for n, c in collections.Counter(r["figmaNode"] for r in rows).items() if c > 1)}),
}
json.dump({"summary": summary, "states": rows}, open(f"{OUT}/state-registry.json", "w"), indent=1, default=dict)
print(json.dumps(summary, indent=1, default=dict))
