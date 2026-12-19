"""Post-inference evaluation only. Never import this module from the runner."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(file):
    return json.loads(file.read_text())


def consensus(votes, field):
    values = {v[field] for v in votes}
    return next(iter(values)) if len(values) == 1 else "unreviewed" if not values else "unresolved"


def observe(result):
    live = result["status"] == "live"
    judgment = result["judgment"] if live else None
    relationship = judgment["relationship"] if live else None
    design = {"exact_visual_design": "same", "same_design_different_colourway": "same",
              "bespoke_derivative": "derivative", "different_design": "different",
              "insufficient_evidence": "insufficient"}.get(relationship)
    motifs = judgment["judgments"].get("motifs_match") if live else None
    return {"status": result["status"], "decision": result["decision"] if live else None,
            "relationship": relationship, "same_apparent_cap_design_proxy": design,
            "visible_motifs_match_proxy": motifs,
            "same_decoration_visible_in_both_photos": None,
            "decoration_field_support": "unsupported_by_frozen_v2_contract",
            "raw_response_files": result["rawResponseFiles"], "execution_error": result["error"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--run-name", default="offline-final")
    args = parser.parse_args()
    out, source = args.output, args.source
    protocol = load(out / "protocol.json")
    run = load(out / args.run_name / "run.json")
    results_file = load(out / args.run_name / "results.json")
    assert run["protocol"] == results_file["protocol"] == protocol["hash"]
    assert len(results_file["results"]) == len(protocol["tasks"]) == 27
    results = {r["taskId"]: r for r in results_file["results"]}
    assert len(results) == 27
    packet_root = source / "results/blind-review"
    html = (packet_root / "review.html").read_bytes()
    assert sha(html) == protocol["sourceArtifacts"]["anonymousReview"]
    packet = json.loads(html.decode().split('<script id="review-data" type="application/json">')[1].split('</script>')[0])
    key = load(packet_root / "review-key.json")
    packet_pairs = {p["id"]: p for p in packet["pairs"]}
    assert sha((source / "results/blind-review-packet.zip").read_bytes()) == protocol["sourceArtifacts"]["anonymousPacketZip"]

    # Labels enter only here, after results exist. They are AI development evidence.
    exports = [load(out / "reviews" / name) for name in ("ai-amber.json", "ai-indigo.json")]
    votes = {p: [] for p in packet_pairs}
    label_sources = []
    for export, name in zip(exports, ("ai-amber.json", "ai-indigo.json")):
        assert export["schema"] == "threadflo-cap-ai-review-v1"
        assert export["packet"] == protocol["sourceProtocol"]
        assert export["sourcePacketSha256"] == protocol["sourceArtifacts"]["anonymousPacketZip"]
        assert len(export["rows"]) == 12 and len({r["pairId"] for r in export["rows"]}) == 12
        label_sources.append({"file": name, "sha256": sha((out / "reviews" / name).read_bytes()),
                              "reviewer": export["reviewer"], "provenance": export["provenance"]})
        for row in export["rows"]:
            pair = packet_pairs[row["pairId"]]
            for side in ("left", "right"):
                assert row[side + "Image"] == pair[side]["file"]
                assert row[side + "ImageSize"] == pair[side]["size"]
            votes[row["pairId"]].append({"reviewer": export["reviewer"], "design": row["design"],
                                          "decoration": row["decoration"], "label": row["label"], "note": row["note"]})

    retrieval_votes = {}
    for pair in packet["pairs"]:
        if pair["id"] in ("P008", "P012"):
            continue  # A group scene and same-photo crops are not gallery-match labels.
        ids = tuple(sorted(key["assets"][pair[s]["file"]]["source_id"] for s in ("left", "right")))
        retrieval_votes[ids] = list(votes[pair["id"]])
    for row in csv.DictReader(io.StringIO((out / "reviews/supplemental-comparisons.csv").read_text())):
        assets = ["assets/" + a + ".jpg" for a in row["packet_assets"].split("/")]
        ids = tuple(sorted(key["assets"][a]["source_id"] for a in assets))
        reviewer = "AI-" + row["reviewer"].capitalize()
        existing = retrieval_votes.setdefault(ids, [])
        prior = [v for v in existing if v["reviewer"] == reviewer]
        if prior:
            assert all(v["design"] == row["design"] and v["decoration"] == row["decoration"] for v in prior)
        else:
            existing.append({"reviewer": reviewer, "design": row["design"], "decoration": row["decoration"],
                             "label": "supplemental_ai_development_comparison", "note": row["evidence"]})

    pair_rows = []
    special = {"P003": "front/reverse; artwork hidden", "P006": "front/rear; different decorated panels",
               "P008": "group scene", "P011": "front/rear; artwork hidden",
               "P012": "same-photo colour comparison (two crops of C32)"}
    for task in (t for t in protocol["tasks"] if t["group"] == "anonymous_pair"):
        pair_id = task["id"]
        observed = observe(results[pair_id])
        decoration_truth = consensus(votes[pair_id], "decoration")
        motifs = observed["visible_motifs_match_proxy"]
        # This is a proxy conflict flag, not a claim that Jev recognized an occluded logo.
        hidden_conflict = None if observed["status"] != "live" else bool(
            decoration_truth == "insufficient" and motifs and motifs.get("yes") is True)
        by_reviewer = {v["reviewer"]: v for v in votes[pair_id]}
        pair_rows.append({"pair": pair_id, "scene": special.get(pair_id, "two-photo comparison"),
                          "ai_design": consensus(votes[pair_id], "design"), "ai_decoration": decoration_truth,
                          "amber_design": by_reviewer["AI-Amber"]["design"], "amber_decoration": by_reviewer["AI-Amber"]["decoration"],
                          "indigo_design": by_reviewer["AI-Indigo"]["design"], "indigo_decoration": by_reviewer["AI-Indigo"]["decoration"],
                          "ai_votes": votes[pair_id], **observed, "hidden_artwork_proxy_conflict": hidden_conflict})

    candidates = []
    for task in (t for t in protocol["tasks"] if t["group"] == "retrieval"):
        labels = retrieval_votes.get(tuple(sorted([task["query"], task["candidate"]])), [])
        candidates.append({"task": task["id"], "query": task["query"], "candidate": task["candidate"],
                           "original_rank": task["originalRank"], "dino_score": task["dinoScore"],
                           "ai_design": consensus(labels, "design"), "ai_decoration": consensus(labels, "decoration"),
                           "ai_votes": labels, **observe(results[task["id"]])})
    summaries = []
    for query, expected in (("C18", "C17"), ("C08", "C09"), ("C29", "C28")):
        rows = [r for r in candidates if r["query"] == query]
        assert [r["original_rank"] for r in rows] == [1, 2, 3, 4, 5]
        complete = all(r["status"] == "live" for r in rows)
        accepted = next((r for r in rows if r["decision"] == "accepted"), None) if complete else None
        positive = next(r for r in rows if r["candidate"] == expected)
        first = accepted["candidate"] if accepted else None
        summaries.append({"query": query, "dino_first": rows[0]["candidate"], "dino_score": rows[0]["dino_score"],
                          "reviewer_supported_match": expected, "after_status": "suggested" if accepted else "abstained" if complete else "unmeasured",
                          "after_first": first, "supported_match_accepted": positive["decision"] == "accepted" if positive["status"] == "live" else None,
                          "supported_match_remains_first": first == expected if complete else None,
                          "unreviewed_candidate_promoted": first if accepted and accepted["ai_design"] == "unreviewed" else None})
    c18 = [r for r in candidates if r["query"] == "C18"]
    wrong = next(r for r in c18 if r["candidate"] == "C08")
    right = next(r for r in c18 if r["candidate"] == "C17")
    discarded = [r for r in candidates if r["query"] in ("C08", "C29") and r["original_rank"] == 1
                 and r["status"] == "live" and r["decision"] != "accepted"]
    hidden = [r["pair"] for r in pair_rows if r["hidden_artwork_proxy_conflict"] is True]
    report = {"protocol": protocol["hash"], "source_protocol": protocol["sourceProtocol"], "run": run,
              "execution_counts": {"live_judgments": sum(r["status"] == "live" for r in results.values()),
                                   "blocked": sum(r["status"] == "blocked" for r in results.values()),
                                   "execution_failures": sum(r["status"] == "execution_failure" for r in results.values()),
                                   "explicit_rejections": sum(r["decision"] == "explicit_rejection" for r in results.values()),
                                   "model_abstentions": sum(r["decision"] == "model_abstention" for r in results.values())},
              "label_provenance": {"kind": "AI development labels", "exports": label_sources,
                                   "human_reviewers": 0, "independent_human_adjudication": False,
                                   "shared_model_family": True, "supplemental_repeats_are_not_additional_reviewers": True},
              "before_after": summaries, "retrieval_candidates": candidates, "anonymous_pairs": pair_rows,
              "c18_explicitly_rejected_c08": wrong["decision"] == "explicit_rejection" if wrong["status"] == "live" else None,
              "c18_accepted_c17": right["decision"] == "accepted" if right["status"] == "live" else None,
              "correct_dino_matches_discarded": discarded if all(r["status"] == "live" for r in candidates) else None,
              "hidden_artwork_proxy_conflicts": hidden if all(r["status"] == "live" for r in pair_rows) else None,
              "literal_hidden_artwork_recognition": "unsupported field; inspect raw responses if inference becomes available"}
    dest = out / "evaluation" / args.run_name
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    fields = ["pair", "scene", "amber_design", "amber_decoration", "indigo_design", "indigo_decoration", "ai_design", "ai_decoration", "status", "decision", "same_apparent_cap_design_proxy",
              "visible_motifs_match_proxy", "decoration_field_support", "hidden_artwork_proxy_conflict", "raw_response_files"]
    with (dest / "pair-reviewer-comparison.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for row in pair_rows:
            writer.writerow({k: json.dumps(v) if isinstance(v, (dict, list)) else v for k, v in row.items() if k in fields})
    with (dest / "retrieval-candidates.csv").open("w", newline="") as file:
        fields = ["task", "query", "candidate", "original_rank", "dino_score", "ai_design", "ai_decoration", "status", "decision", "relationship", "raw_response_files"]
        writer = csv.DictWriter(file, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        for row in candidates:
            writer.writerow({k: json.dumps(v) if isinstance(v, (dict, list)) else v for k, v in row.items() if k in fields})
    write_decision(dest, args, protocol, run, report)
    with zipfile.ZipFile(out / "replayable-inputs.zip", "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for file in [out / "protocol.json", *sorted((out / "images").glob("*")), *sorted((out / "requests").glob("*"))]:
            archive.write(file, file.relative_to(out))
    print(json.dumps({"report": str(dest / "decision.md"), "tasks": 27, "external_calls": run["externalCalls"], "phase": run["phase"]}))


def write_decision(dest, args, protocol, run, report):
    if run.get("provider") == "jevmodel.org":
        write_jevmodel_decision(dest, args, protocol, run, report)
        return
    status = "Real inference unavailable" if run["externalCalls"] == 0 else "Verifier results"
    lines = [f"# Threadflo cap Jev experiment — {status}", "",
             f"Frozen verifier protocol: `{protocol['hash']}`. Source base `{protocol['sourceBase']}`; source protocol `{protocol['sourceProtocol']}`.", "",
             f"Run `{args.run_name}`: {run['externalCalls']} external calls, {sum(r['status'] == 'live' for r in report['retrieval_candidates'] + report['anonymous_pairs'])} live judgments. Blocked rows have null decisions; they are not Jev abstentions or explicit rejections.", "",
             "| Query | DINO first (score) | AI-supported match | Jev after all five | Supported match accepted / remains first |",
             "|---|---|---|---|---|"]
    display = lambda x: "unmeasured" if x is None else str(x).lower()
    for row in report["before_after"]:
        after = row["after_first"] or row["after_status"]
        lines.append(f"| {row['query']} | {row['dino_first']} ({row['dino_score']:.6f}) | {row['reviewer_supported_match']} | {after} | {display(row['supported_match_accepted'])} / {display(row['supported_match_remains_first'])} |")
    c18_note = "No resulting first suggestion or Jev abstention has been observed in this blocked run." if run["externalCalls"] == 0 else "Explicit rejection and model abstention are counted separately; execution failures establish neither."
    lines += ["", f"C18 → C08 explicit rejection: **{display(report['c18_explicitly_rejected_c08'])}**. C18 → C17 acceptance: **{display(report['c18_accepted_c17'])}**. {c18_note}", "",
              "All 15 exact DINO scores and candidate decisions are in `report.json`. Original candidate order is preserved. A suggestion requires all five executions to succeed; the first accepted candidate wins in DINO order. An unreviewed winner is reported as unreviewed, not treated as a successful correction.", "",
              "| Pair | Scene | Both AI reviewers: design / decoration | Jev execution | Jev design / visible-motifs proxy |",
              "|---|---|---|---|---|"]
    for row in report["anonymous_pairs"]:
        proxy = row["visible_motifs_match_proxy"]
        lines.append(f"| {row['pair']} | {row['scene']} | {row['ai_design']} / {row['ai_decoration']} | {row['status']} | {display(row['same_apparent_cap_design_proxy'])} / {display(proxy['yes'] if proxy else None)} |")
    discarded = report["correct_dino_matches_discarded"]
    discarded_text = "unmeasured" if discarded is None else ", ".join(f"{r['query']} → {r['candidate']} ({r['decision']})" for r in discarded) or "none observed"
    conflicts = report["hidden_artwork_proxy_conflicts"]
    hidden_text = "unmeasured" if conflicts is None else ", ".join(conflicts) or "none observed"
    lines += ["", "These exports are AI development labels from AI-Amber and AI-Indigo, both from the same model family. They are not human review or independent ground truth. Repeated supplemental judgments from a reviewer are deduplicated. The reviewers agree on these 12 pairs. Source notes and each vote are retained in `report.json` and the original exports.", "",
              "The frozen existing v2 contract asks “Do the visible motifs match?” and classifies a visual relationship. It does not ask “same decoration visible in both photos?” That literal field is **unsupported** for all 27 comparisons. The motifs answer is retained as a proxy; relationship acceptance alone does not confirm artwork. P003, P006 and P011 have AI labels supporting the design with insufficient decoration evidence. P008 remains a group scene and P012 a same-photo colour comparison, excluded from gallery-match labels.", "",
              f"Correct DINO matches discarded by Jev: **{discarded_text}**. Visible-motifs proxy conflicts with AI insufficient-decoration labels: **{hidden_text}**. Literal recognition of hidden artwork is not a supported field in this contract. Inspect any available raw responses before interpreting a proxy conflict as such a claim. No fabricated provider outputs were used as experiment observations.", "",
              "The separate existing baseline-rule replay (`baseline.json`) yields insufficient_evidence on all 15 candidates because motif-structure similarity is unavailable. It would produce no accepted suggestion for any query, discarding both AI-supported DINO-first matches if used as a gate. Those are baseline decisions, not Jev decisions.", "",
              "## Execution blocker", "", *["- " + blocker for blocker in run["blockers"]], "",
              "The local adapter can construct a two-image request to the direct TypeSafe endpoint, pinned to jev-1.14.0. No installed Jev CLI was found. TypeSafe [documents experimental image support](https://docs.typesafe.ai/images) for the direct API; this account's ability to receive a judgment remains untested. The connected gateway's read-only catalog lists typesafe-ai/jev as text→text, so it does not supply a verified image-capable alternative. See `capability.json` for preflight evidence.", "",
              "The input requests contain only two image assets, opaque UUID references, frozen questions and a null requested change. Rank, filenames, titles, reviewer notes and expected answers stay in local evaluation metadata. Jev preparation uses the existing upright/resize/pad/JPEG adapter; source bytes are retained unchanged and hashed. The 12 pairs use the original packet images, including the two P012 crops.", "",
              "## Reproduce", "", "From the isolated checkout `/private/tmp/threadflo-cap-jev-20261207`:", "", "```sh",
              "node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --run-name offline-replay",
              "python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name offline-replay", "```", "",
              "The following performs real external inference only after the owner explicitly authorizes these public-cap image transfers and configures TYPESAFE_API_KEY privately. It is provided for execution after authorization; it was not run:", "", "```sh",
              "THREADFLO_JEV_EXPERIMENT=1 node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --execute --authorize-external-public-images --run-name live-authorized",
              "python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name live-authorized", "```", "",
              "Existing run names are immutable. Use a fresh name for each replay. The adapter's existing $1 estimated cumulative cost guard and 30-second request timeout are frozen. Confidence ≥0.5 accepts a recognized relationship unless a returned enough_evidence value is <0.5. A missing enough_evidence value does not itself force abstention in the existing parser. Accepted relationships are exact_visual_design, same_design_different_colourway and bespoke_derivative. Confidence is uncalibrated; no threshold was tuned using labels or outputs.", "",
              "`replayable-inputs.zip` contains the frozen protocol, prepared images and exact blinded request bodies, with no AI labels. Raw responses are saved per attempt only during real execution. Results with status blocked are execution records, not raw Jev output.", ""]
    if discarded is None or conflicts is None:
        recommendation = "**retain whole-photo DINO alone for now**. The incomplete execution does not establish a correction and preservation of working matches across these examples. This is not evidence that Jev performs poorly; an authorized complete run is still needed."
    elif discarded or conflicts or not report["c18_explicitly_rejected_c08"] or not report["c18_accepted_c17"]:
        recommendation = "**use it only to flag uncertain suggestions for review**. These examples contain a discarded working match, an artwork-evidence conflict or an uncorrected retrieval mistake; the per-pair decisions above identify which."
    elif all(r["after_first"] == r["reviewer_supported_match"] for r in report["before_after"]):
        recommendation = "**continue testing Jev as a reranker**. It corrected C18 and preserved both working first choices in these examples without a visible-motifs proxy conflict. This small AI-labeled set does not establish general performance."
    else:
        recommendation = "**use it only to flag uncertain suggestions for review**. Its accepted candidates did not yield all three AI-supported first suggestions; unreviewed promotions remain unvalidated."
    lines.append("Recommendation: " + recommendation)
    (dest / "decision.md").write_text("\n".join(lines) + "\n")


def write_jevmodel_decision(dest, args, protocol, run, report):
    out = args.output
    original_run = load(out / "jevmodel-free/run.json")
    raw_files = sorted((out / args.run_name).glob("*-response.json"))
    raw_files += sorted((out / "jevmodel-free").glob("*-response.json"))
    summaries = []
    for file in raw_files:
        raw = load(file)
        payload = json.loads(raw["body"])
        summaries.append({"file": str(file), "http_status": raw["status"], "error": payload.get("error"),
                          "model_returned": payload.get("model"), "usage": payload.get("usage")})
    # This narrative describes the measured free-feature access failure only.
    # Structured per-pair JSON/CSVs are already written for other provider outcomes.
    if run["liveJudgments"] or not any(r["error"] and r["error"].get("type") == "payment_required" for r in summaries):
        (dest / "decision.md").write_text("# JevModel evaluation\n\nSee report.json and the pair/candidate CSVs for the observed decisions. The prior paid-feature-block narrative does not apply to this run.\n")
        return
    final_access = load(out / "jevmodel-free-final-access.json")
    assert final_access["runName"] == args.run_name
    count = run["externalCalls"] + original_run["externalCalls"]
    summary = {"frozenProtocol": protocol["hash"], "groupingProtocol": run.get("groupingProtocol"),
               "endpoint": run["endpoint"], "submittedHttpRequests": count, "successfulModelJudgments": run["liveJudgments"],
               "httpErrors": sum(r["http_status"] >= 400 for r in summaries),
               "modelAbstentions": report["execution_counts"]["model_abstentions"],
               "returnedModelVersions": sorted({r["model_returned"] for r in summaries if r["model_returned"]}),
               "providerUsageBlocks": [r["usage"] for r in summaries if r["usage"] is not None],
               "tokensDebited": final_access["tokensDebited"], "initialFreeBalance": run["initialFreeTokens"], "finalDashboardBalance": final_access["dashboardBalanceTokens"],
               "actualOutOfPocketUsd": 0, "rawResponses": summaries,
               "unverifiedComparisons": [t["id"] for t in protocol["tasks"] if next(r for r in report["retrieval_candidates"] + report["anonymous_pairs"] if r.get("task", r.get("pair")) == t["id"])["status"] != "live"]}
    (dest / "jevmodel-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    display = lambda x: "unmeasured" if x is None else str(x).lower()
    lines = ["# Threadflo cap experiment — JevModel free access blocked", "",
             "JevModel's pricing page advertises 100,000 sign-in tokens including Jev 1.14 image and API access. The signed-in account showed 100,000 signup tokens. The live endpoint nevertheless rejected an eight-question image request with HTTP 402 / payment_required, saying Jev 1.14 images and Box require a paid plan. This account's image entitlement contradicts the advertised free offering. [Pricing](https://jevmodel.org/pricing/), [Jev 1.14 offering](https://jevmodel.org/jev-1-14/).", "",
             "The $0 spending limit was respected: no purchase, recharge, subscription or paid-provider fallback. The dashboard still showed 100,000 tokens after the failures. No provider response contained a model version, answers or usage block. These are execution failures, not Jev rejections or abstentions.", "",
             "| Query | DINO first | AI-supported match | Jev final suggestion |",
             "|---|---|---|---|"]
    for row in report["before_after"]:
        lines.append(f"| {row['query']} | {row['dino_first']} ({row['dino_score']:.6f}) | {row['reviewer_supported_match']} | {row['after_first'] or row['after_status']} |")
    lines += ["", f"C18 → C08 explicit rejection: **{display(report['c18_explicitly_rejected_c08'])}**. C18 → C17 acceptance: **{display(report['c18_accepted_c17'])}**. No observed Jev result moved C17 ahead of C08. Preservation of C08 → C09 and C29 → C28 is unmeasured. Correct matches discarded and hidden-artwork claims are also unmeasured.", "",
              "## Transport and preserved inputs", "",
              f"Original verifier protocol: `{protocol['hash']}`. Original source base `{protocol['sourceBase']}` and protocol `{protocol['sourceProtocol']}`. The 31-photo gallery, source bytes, prepared image payloads, eleven questions, thresholds, DINO scores and candidate order are unchanged.", "",
              "The first separate requests were C18 → C08 and C18 → C17, using exact frozen bodies. Both returned HTTP 422 because this endpoint allows eight questions. The user then explicitly approved the prepared 8+3 grouping. It repeats both unchanged image assets, keeps relationship and enough_evidence in the first group, and merges all eleven fields through the original parser only after both groups succeed. The original frozen requests and their failures remain intact. [Documented API limit](https://jevmodel.org/docs/).", "",
              f"Approved grouping SHA-256: `{run.get('groupingProtocol')}`. The first approved batch, C18 → C08 group 1, returned HTTP 402 / payment_required. Group 2 and subsequent comparisons were not sent. Each sent record documents the endpoint, exact request hash and both image hashes; the provider rejected these requests before model inference, so model consumption of the two photos is unconfirmed.", "",
              "## Raw responses", ""]
    for row in summaries:
        lines.append(f"- [{Path(row['file']).name}]({row['file']}): HTTP {row['http_status']}; {row['error']['type'] if row['error'] else 'no error field'}.")
    lines += ["", "## Twelve anonymous review pairs", "",
              "| Pair | Scene | AI-Amber design / decoration | AI-Indigo design / decoration | Jev |",
              "|---|---|---|---|---|"]
    for row in report["anonymous_pairs"]:
        lines.append(f"| {row['pair']} | {row['scene']} | {row['amber_design']} / {row['amber_decoration']} | {row['indigo_design']} / {row['indigo_decoration']} | not executed |")
    lines += ["", "The labels remain AI development labels from two reviews in the same model family, with no human adjudication. They were read only by post-inference evaluation. P003, P006 and P011 support apparent design while decoration is insufficient. P008 is a group scene; P012 is a same-photo colour comparison. The existing contract has a visible-motifs proxy, but no literal same_decoration_visible_in_both_photos field; that field is null/unsupported. A design relationship alone would not confirm hidden artwork.", "",
              "## Completion and reproduction", "",
              f"Submitted inference HTTP requests: **{count}**. HTTP errors: **{summary['httpErrors']}**. Completed model judgments: **0**. Model abstentions: **0**. Tokens debited: **0**; provider input/output usage was not returned. Actual out-of-pocket spend: **$0**. Initial and final free balance: **100,000**.", "",
              "All 27 comparisons remain unverified: R001–R015 and P001–P012. R001 and R002 were attempted with the exact freeze; the approved R001 first batch was also attempted. The 25 other logical pairs and the rest of the approved batches were not sent. Free balance is available; the blocker is paid feature entitlement, not an exhausted token balance.", "",
              "This resumes the saved run and reuses its records without rebilling the first requests. It stops at the recorded entitlement blocker. A fresh live image replay is not available under the current free entitlement and $0 limit:", "", "```sh",
              "cd /private/tmp/threadflo-cap-jev-20261207",
              "node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --provider jevmodel --execute --authorize-external-public-images --free-access /private/tmp/threadflo-cap-jev-study-20261207/jevmodel-free-access.json --question-batches /private/tmp/threadflo-cap-jev-study-20261207/jevmodel-question-batches --authorize-question-batches --run-name jevmodel-free-batched",
              "python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name jevmodel-free-batched", "```", "",
              "The privately saved key remains outside Git and evidence. No merchant data, customer data, private product photos, reviewer notes or answer keys were included in request bodies. No production catalog decision changed.", "",
              "Recommendation: **retain whole-photo DINO alone for now**. The free endpoint produced no model judgments, so these examples supply no evidence that Jev corrects the known mistake or preserves working matches. This is an access failure, not a measurement of Jev's visual accuracy."]
    (dest / "decision.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
