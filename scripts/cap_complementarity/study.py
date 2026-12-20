"""Offline complementarity study: saved rankings, original pixels and blinded AI reviews."""
import argparse
import collections
import csv
import hashlib
import html
import json
from pathlib import Path
import random
import shutil

SOURCE_PROTOCOL = "3daa790bca4d9a652202f73282e9e1c7a1a6256aa675cbda3eb4879b77fcbacd"
SOURCE_BASE = "568c5b5cb7600c57352364d7922c2a5afe581d7b"
QUESTION = "Do the visible features support the same overall cap design across these two photos?"
PROMPT = """You are an independent AI visual reviewer of anonymous cap photographs.
For each pair inspect both original photos and answer this question:
Do the visible features support the same overall cap design across these two photos?

Use exactly one label: same_design, different_design, or insufficient_evidence.
same_design: Visible features support the same overall design across the views.
different_design: Visible features show incompatible overall designs.
insufficient_evidence: The visible details do not support a decision.

Assess design, not physical-object identity or the broad category of baseball cap.
Never force a winner or a relative preference. Each pair is a separate comparison.
A rear/side view hiding the front graphic does not automatically prevent recognizing
the overall design; if other visible features support it, same_design is allowed.
Record artwork_obscured as yes, no, or uncertain separately. Do not claim a hidden
graphic is visibly matched. If the available evidence is inadequate, abstain.
Give one short concrete observation supporting each answer (roughly 10–35 words).

Only use pixels. Do not read file metadata, search for source photos, consult other
reviewers, or infer information from anonymous identifiers. Preserve your own answer
even if uncertain. You have no information about why a pair was selected.

Output a JSON array, one row per packet pair:
{"pair_id":"...", "design":"same_design|different_design|insufficient_evidence",
 "artwork_obscured":"yes|no|uncertain", "observation":"one short observation"}.
"""


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load(file):
    return json.loads(file.read_text())


def save(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(value, indent=2) + "\n")


def verify_frozen_json(value, hash_field):
    body = {k: v for k, v in value.items() if k != hash_field}
    assert sha(canonical(body).encode()) == value[hash_field], "Frozen study metadata changed."


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def pair_key(a, b):
    return "--".join(sorted([a, b]))


def verify_source(source):
    original = load(source / "results/protocol.json")
    body = {k: v for k, v in original.items() if k != "protocol_sha256"}
    assert sha(canonical(body).encode()) == original["protocol_sha256"] == SOURCE_PROTOCOL
    assert original["base_sha"] == SOURCE_BASE and len(original["gallery_ids"]) == 31
    manifest = load(source / "pack/manifest.json")
    for image in manifest:
        assert sha((source / "pack" / image["file"]).read_bytes()) == image["sha256"]
    return original, manifest


def prepare(source, output, packet_a, packet_b):
    assert not (output / "protocol.json").exists(), "Preserve existing study; choose a fresh output."
    original, manifest = verify_source(source)
    rankings = load(source / "results/ranked-results.json")
    methods = {m: {r["query"]: r for r in rankings if r["method"] == m}
               for m in ("fingerprint_whole", "palette_shape")}
    rows = []
    initial = set()
    for query in original["gallery_ids"]:
        dino, colour = (methods[m][query] for m in ("fingerprint_whole", "palette_shape"))
        first_d, first_c = dino["top5"][0], colour["top5"][0]
        row = {"query": query, "dino_first": first_d["id"], "dino_first_score": first_d["score"],
               "dino_top5": dino["top5"], "colour_shape_first": first_c["id"], "colour_shape_score": first_c["score"],
               "first_agrees": first_d["id"] == first_c["id"],
               "extra_outside_dino_top5": first_c["id"] not in [r["id"] for r in dino["top5"]]}
        rows.append(row)
        if not row["first_agrees"]:
            initial.update([pair_key(query, first_d["id"]), pair_key(query, first_c["id"])])
    counts = {"gallery_queries": len(rows), "first_agreements": sum(r["first_agrees"] for r in rows),
              "first_disagreements": sum(not r["first_agrees"] for r in rows),
              "outside_top5": sum(r["extra_outside_dino_top5"] for r in rows),
              "initial_query_candidate_slots": 46, "initial_unique_unordered_pairs": len(initial),
              "baseline_review_slots": 31 * 5, "combined_review_slots": 31 * 5 + sum(r["extra_outside_dino_top5"] for r in rows)}
    assert (counts["first_agreements"], counts["first_disagreements"], counts["outside_top5"]) == (8, 23, 15), counts
    protocol = {"schema": "cap-complementarity-v1", "source_base": SOURCE_BASE, "source_protocol": SOURCE_PROTOCOL,
                "source": str(source), "source_artifact_hashes": {str(f): sha((source / f).read_bytes()) for f in
                    ("results/protocol.json", "results/ranked-results.json", "pack/manifest.json")},
                "counts": counts, "queries": rows, "initial_pairs": sorted(initial),
                "reviewer_prompt": PROMPT, "reviewer_prompt_sha256": sha(PROMPT.encode()),
                "judgment_rule": "Supported only when both reviewers say same_design; different only when both say different_design; everything else unresolved.",
                "first_choice_categories": "only_dino / only_colour_shape / both / neither require resolved judgments for both first choices; otherwise unresolved.",
                "recovery_rule": "Extra must be supported, and all five DINO candidates must be judged different, to confirm an entire-top-five miss. Any supported DINO candidate proves DINO already contained a match. Uncertain/disputed required judgments remain unresolved.",
                "rejected_extra_rule": "A consensus-different extra cannot recover a match. If no DINO match is observed, report extra_rejected_no_recovery separately; do not pretend the unaudited DINO remainder is all different.",
                "previously_playground_tested_pairs": [pair_key("C18", "C08"), pair_key("C18", "C17"), pair_key("C08", "C09")],
                "reviewer_packets": {"a": str(packet_a), "b": str(packet_b)}, "maps": {},
                "external_calls": 0, "training": False, "production_changes": False}
    for reviewer, directory in [("a", packet_a), ("b", packet_b)]:
        assert not directory.exists(), directory
        directory.mkdir(parents=True)
        (directory / "INSTRUCTIONS.txt").write_text(PROMPT)
        protocol["maps"][reviewer] = make_packet(source, manifest, sorted(initial), directory, reviewer, "initial")
    protocol["protocol_sha256"] = sha(canonical(protocol).encode())
    save(output / "protocol.json", protocol)
    save(output / "counts.json", counts)
    print(json.dumps(counts))


def make_packet(source, manifest, keys, directory, reviewer, phase):
    rng = random.Random(int(sha((SOURCE_PROTOCOL + ":20261208:" + reviewer + ":" + phase).encode()), 16))
    order = list(keys)
    rng.shuffle(order)
    images = {r["id"]: r for r in manifest}
    pairs, mapping = [], {}
    for index, key in enumerate(order, 1):
        ids = key.split("--")
        if rng.randrange(2):
            ids.reverse()
        pair_id = ("V" if phase == "initial" else "W") + str(index).zfill(3)
        files = []
        for image_id in ids:
            name = format(rng.getrandbits(128), "032x") + ".jpg"
            target = directory / "images" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / "pack" / images[image_id]["file"], target)
            assert sha(target.read_bytes()) == images[image_id]["sha256"]
            files.append("images/" + name)
        pairs.append({"pair_id": pair_id, "photo_1": files[0], "photo_2": files[1]})
        mapping[pair_id] = {"key": key, "orientation": ids, "files": files}
    save(directory / ("packet-" + phase + ".json"), {"question": QUESTION, "pairs": pairs})
    return mapping


LABELS = {"same_design", "different_design", "insufficient_evidence"}


def resolve_design(a, b):
    assert a in LABELS and b in LABELS
    return a if a == b and a != "insufficient_evidence" else "unresolved"


def read_reviews(directory, mapping, phase):
    if not mapping:
        return {}, None
    file = directory / ("reviews-" + phase + ".json")
    rows = load(file)
    assert isinstance(rows, list) and len(rows) == len(mapping), (file, len(rows), len(mapping))
    assert len({r["pair_id"] for r in rows}) == len(rows)
    assert {r["pair_id"] for r in rows} == set(mapping), file
    result = {}
    for row in rows:
        assert row["design"] in LABELS and row["artwork_obscured"] in {"yes", "no", "uncertain"}, row
        assert isinstance(row["observation"], str) and row["observation"].strip(), row
        info = mapping[row["pair_id"]]
        result[info["key"]] = {**row, "orientation": info["orientation"]}
    return result, sha(file.read_bytes())


def collect_reviews(output, include_audit=False, review_root=None):
    protocol = load(output / "protocol.json")
    verify_frozen_json(protocol, "protocol_sha256")
    audit = load(output / "audit-plan.json") if include_audit else None
    if audit:
        verify_frozen_json(audit, "audit_sha256")
    reviewers, hashes = {}, {}
    for reviewer in ("a", "b"):
        directory = review_root / reviewer if review_root else Path(protocol["reviewer_packets"][reviewer])
        reviewers[reviewer], hashes[reviewer] = read_reviews(directory, protocol["maps"][reviewer], "initial")
        if audit:
            extra, hash_ = read_reviews(directory, audit["maps"][reviewer], "audit")
            assert not (set(extra) & set(reviewers[reviewer]))
            reviewers[reviewer].update(extra)
            hashes[reviewer + "_audit"] = hash_
    assert set(reviewers["a"]) == set(reviewers["b"])
    pairs = {}
    for key in reviewers["a"]:
        a, b = (reviewers[r][key] for r in ("a", "b"))
        same = a["design"] == b["design"]
        label = resolve_design(a["design"], b["design"])
        pairs[key] = {"key": key, "reviewer_a": a, "reviewer_b": b, "consensus": label,
                      "exact_reviewer_agreement": same,
                      "unresolved_reason": None if label != "unresolved" else "both_insufficient_evidence" if same else "reviewer_disagreement",
                      "previously_playground_tested": key in protocol["previously_playground_tested_pairs"],
                      "phase": "initial" if key in protocol["initial_pairs"] else "audit"}
    return pairs, hashes


def plan_audit(output):
    assert not (output / "audit-plan.json").exists(), "Preserve frozen audit selection."
    protocol = load(output / "protocol.json")
    pairs, hashes = collect_reviews(output)
    qualifying, keys = [], set()
    for row in protocol["queries"]:
        extra_key = pair_key(row["query"], row["colour_shape_first"])
        if row["extra_outside_dino_top5"] and pairs[extra_key]["consensus"] == "same_design":
            qualifying.append(row["query"])
            keys.update(pair_key(row["query"], r["id"]) for r in row["dino_top5"] if pair_key(row["query"], r["id"]) not in pairs)
    audit = {"schema": "cap-complementarity-audit-v1", "source_study_protocol": protocol["protocol_sha256"],
             "initial_review_hashes": hashes, "qualifying_queries": qualifying, "pairs": sorted(keys), "maps": {}}
    manifest = load(Path(protocol["source"]) / "pack/manifest.json")
    for reviewer in ("a", "b"):
        directory = Path(protocol["reviewer_packets"][reviewer])
        audit["maps"][reviewer] = make_packet(Path(protocol["source"]), manifest, sorted(keys), directory, reviewer, "audit")
    audit["audit_sha256"] = sha(canonical(audit).encode())
    save(output / "audit-plan.json", audit)
    save(output / "initial-pair-decisions.json", pairs)
    print(json.dumps({"qualifying_queries": qualifying, "additional_unique_pairs": len(keys), "initial_review_hashes": hashes}))


def first_choice_category(dino, colour):
    if "unresolved" in (dino, colour) or "unreviewed" in (dino, colour):
        return "unresolved"
    return {("same_design", "different_design"): "only_dino", ("different_design", "same_design"): "only_colour_shape",
            ("same_design", "same_design"): "both", ("different_design", "different_design"): "neither"}[(dino, colour)]


def recovery_category(extra, top5):
    if "same_design" in top5:
        return "dino_already_contains_supported_match"
    if extra == "different_design":
        return "extra_rejected_no_recovery"
    if extra == "same_design" and len(top5) == 5 and all(x == "different_design" for x in top5):
        return "confirmed_entire_top5_miss_recovered"
    return "unresolved"


def evaluate(output, source_override=None, review_root=None):
    protocol, audit = load(output / "protocol.json"), load(output / "audit-plan.json")
    assert audit["source_study_protocol"] == protocol["protocol_sha256"]
    pairs, hashes = collect_reviews(output, include_audit=True, review_root=review_root)
    for reviewer in ("a", "b"):
        assert hashes[reviewer] == audit["initial_review_hashes"][reviewer]
    source = source_override or Path(protocol["source"])
    original, manifest = verify_source(source)
    for file, expected in protocol["source_artifact_hashes"].items():
        assert sha((source / file).read_bytes()) == expected
    result = []
    decision = lambda q, c: pairs.get(pair_key(q, c), {}).get("consensus", "unreviewed")
    for row in protocol["queries"]:
        q, d, c = row["query"], row["dino_first"], row["colour_shape_first"]
        dp, cp = pairs.get(pair_key(q, d)), pairs.get(pair_key(q, c))
        dlabel, clabel = decision(q, d), decision(q, c)
        top = [decision(q, r["id"]) for r in row["dino_top5"]]
        category = "first_choices_agree_not_in_primary_comparison" if row["first_agrees"] else first_choice_category(dlabel, clabel)
        recovery = recovery_category(clabel, top) if row["extra_outside_dino_top5"] else "not_an_extra_candidate"
        item = {"query": q, "dino_first": d, "dino_first_score": row["dino_first_score"],
                "colour_shape_first": c, "colour_shape_score": row["colour_shape_score"],
                "dino_top5": ";".join(r["id"] for r in row["dino_top5"]),
                "dino_top5_scores": ";".join(str(r["score"]) for r in row["dino_top5"]),
                "first_agrees": row["first_agrees"], "colour_shape_outside_dino_top5": row["extra_outside_dino_top5"],
                "additional_candidate_review_slots": int(row["extra_outside_dino_top5"]),
                "dino_first_consensus": dlabel, "colour_shape_first_consensus": clabel,
                "first_choice_outcome": category, "outside_top5_recovery_outcome": recovery,
                "dino_top5_decisions": ";".join(r["id"] + "=" + label for r, label in zip(row["dino_top5"], top)),
                "dino_top5_all_five_judged": "unreviewed" not in top,
                "dino_top5_supported_match_observed": "same_design" in top,
                "dino_entire_top5_miss_proven": all(x == "different_design" for x in top),
                "dino_top5_coverage_status": "supported_match_observed" if "same_design" in top else "all_five_different" if all(x == "different_design" for x in top) else "unresolved_or_not_fully_audited",
                "dino_first_previously_playground_tested": pair_key(q, d) in protocol["previously_playground_tested_pairs"],
                "colour_shape_pair_previously_playground_tested": pair_key(q, c) in protocol["previously_playground_tested_pairs"]}
        for method, pair in [("dino", dp), ("colour_shape", cp)]:
            for reviewer in ("a", "b"):
                vote = pair["reviewer_" + reviewer] if pair else {}
                item[method + "_reviewer_" + reviewer + "_pair_id"] = vote.get("pair_id")
                item[method + "_reviewer_" + reviewer + "_photo_order"] = ";".join(vote.get("orientation", []))
                for field in ("design", "artwork_obscured", "observation"):
                    item[method + "_reviewer_" + reviewer + "_" + field] = vote.get(field)
        result.append(item)
    initial_counts = collections.Counter(r["first_choice_outcome"] for r in result if not r["first_agrees"])
    outside_counts = collections.Counter(r["outside_top5_recovery_outcome"] for r in result if r["colour_shape_outside_dino_top5"])
    extra_votes = collections.Counter(r["colour_shape_first_consensus"] for r in result if r["colour_shape_outside_dino_top5"])
    coverage = collections.Counter(r["dino_top5_coverage_status"] for r in result if r["colour_shape_outside_dino_top5"])
    for key in ("only_dino", "only_colour_shape", "both", "neither", "unresolved"):
        initial_counts.setdefault(key, 0)
    for key in ("confirmed_entire_top5_miss_recovered", "dino_already_contains_supported_match", "extra_rejected_no_recovery", "unresolved"):
        outside_counts.setdefault(key, 0)
    agreement = {}
    for phase in ("initial", "audit", "all"):
        selected = [p for p in pairs.values() if phase == "all" or p["phase"] == phase]
        agreement[phase] = {"unique_pairs": len(selected), "exact_label_agreement": sum(p["exact_reviewer_agreement"] for p in selected),
                            "consensus_same_design": sum(p["consensus"] == "same_design" for p in selected),
                            "consensus_different_design": sum(p["consensus"] == "different_design" for p in selected),
                            "unresolved": sum(p["consensus"] == "unresolved" for p in selected),
                            "both_insufficient_evidence": sum(p["unresolved_reason"] == "both_insufficient_evidence" for p in selected)}
    baseline_edges = {pair_key(r["query"], c["id"]) for r in protocol["queries"] for c in r["dino_top5"]}
    extra_edges = {pair_key(r["query"], r["colour_shape_first"]) for r in protocol["queries"] if r["extra_outside_dino_top5"]}
    summary = {"study_protocol": protocol["protocol_sha256"], "audit_protocol": audit["audit_sha256"],
               "counts_reproduced": protocol["counts"], "first_choice_outcomes_23_queries": dict(initial_counts),
               "outside_top5_outcomes_15_queries": dict(outside_counts), "outside_candidate_verdicts_15_queries": dict(extra_votes),
               "dino_top5_coverage_among_15_outside_cases": dict(coverage),
               "reviewer_agreement_not_accuracy": agreement,
               "review_hashes": hashes, "fresh_review_contexts": 2, "reviewer_family": "same underlying assistant model family, separate fresh contexts",
               "review_provenance": "blinded AI development reviews; no human ground truth or accuracy estimate",
               "added_review_slots": 15, "baseline_review_slots": 155, "combined_review_slots": 170,
               "extra_review_fraction": 15 / 155, "actual_unique_pairs_judged_per_reviewer": len(pairs),
               "unique_unordered_pair_workload_if_reverse_pair_labels_are_cached": {"dino_baseline": len(baseline_edges), "extra_new_pairs": len(extra_edges - baseline_edges)},
               "previously_playground_tested_unique_pairs_reviewed": [k for k, v in pairs.items() if v["previously_playground_tested"]],
               "source_gallery_images_rankings_and_candidate_order_unchanged": True,
               "review_execution": "two fresh assistant contexts; no separately invoked provider API",
               "external_inference_calls": 0, "actual_external_spend_usd": 0, "training": False, "production_changes": False}
    assert sum(initial_counts.values()) == 23 and sum(outside_counts.values()) == 15
    save(output / "pair-decisions.json", pairs)
    save(output / "summary.json", summary)
    save(output / "per-query.json", result)
    with (output / "per-query.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(result[0]))
        writer.writeheader()
        writer.writerows(result)
    candidate_rows = []
    for row in protocol["queries"]:
        candidates = list(row["dino_top5"])
        if row["extra_outside_dino_top5"]:
            candidates.append({"id": row["colour_shape_first"], "score": None})
        for rank, candidate in enumerate(candidates, 1):
            pair = pairs.get(pair_key(row["query"], candidate["id"]))
            entry = {"query": row["query"], "candidate": candidate["id"], "combined_review_position": rank,
                     "dino_score": candidate["score"], "is_colour_shape_first": candidate["id"] == row["colour_shape_first"],
                     "colour_shape_score_if_first": row["colour_shape_score"] if candidate["id"] == row["colour_shape_first"] else None,
                     "new_outside_candidate": rank == 6, "consensus": pair["consensus"] if pair else "unreviewed",
                     "review_phase": pair["phase"] if pair else None}
            for reviewer in ("a", "b"):
                vote = pair["reviewer_" + reviewer] if pair else {}
                for field in ("pair_id", "design", "artwork_obscured", "observation"):
                    entry["reviewer_" + reviewer + "_" + field] = vote.get(field)
                entry["reviewer_" + reviewer + "_photo_order"] = ";".join(vote.get("orientation", []))
            candidate_rows.append(entry)
    assert len(candidate_rows) == 170
    with (output / "candidate-reviews.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(candidate_rows[0]))
        writer.writeheader()
        writer.writerows(candidate_rows)
    write_report(output, {**protocol, "source": str(source)}, summary, result, pairs, manifest)
    print(json.dumps(summary, indent=2))


def write_report(output, protocol, summary, rows, pairs, manifest):
    first_names = {"only_dino": "Only DINO first supported", "only_colour_shape": "Only colour-and-shape first supported",
                   "both": "Both first choices supported", "neither": "Neither first choice supported", "unresolved": "Unresolved"}
    recovery_names = {"confirmed_entire_top5_miss_recovered": "Extra recovered an entire-top-five miss",
                      "dino_already_contains_supported_match": "DINO already contained a supported match",
                      "extra_rejected_no_recovery": "Extra rejected; no recovery (DINO remainder may be unaudited)",
                      "unresolved": "Unresolved recovery question"}
    first = summary["first_choice_outcomes_23_queries"]
    recovery = summary["outside_top5_outcomes_15_queries"]
    gained = recovery.get("confirmed_entire_top5_miss_recovered", 0)
    unresolved = recovery.get("unresolved", 0)
    recommendation = ("Add the colour-and-shape first candidate when it falls outside DINO's top five in the next Palitu test. "
                      f"This adds 15 review entries per 31 queries (+9.7%) and recovered {gained} query-level {'miss' if gained == 1 else 'misses'} under the two-AI-review rule. "
                      "Append it for review while preserving DINO order; this does not authorize automatic matches or production changes.") if gained else (
                      "Keep DINO's top five alone for the next Palitu test. No entire-top-five miss was confirmed recovered under this review rule; "
                      f"the extra method would add 15 review entries per 31 queries, with {unresolved} recovery cases unresolved.")
    helpful = next((r for r in rows if r["outside_top5_recovery_outcome"] == "confirmed_entire_top5_miss_recovered"), None)
    if helpful is None:
        helpful = next((r for r in rows if r["colour_shape_first_consensus"] == "same_design" and not r["first_agrees"]), None)
    wrong = next((r for r in rows if r["colour_shape_outside_dino_top5"] and r["colour_shape_first_consensus"] == "different_design"), None)
    if wrong is None:
        wrong = next((r for r in rows if not r["first_agrees"] and r["colour_shape_first_consensus"] == "different_design"), None)
    example_rows = [(name, row) for name, row in [("helpful", helpful), ("wrong_suggestion", wrong)] if row]
    save(output / "examples.json", {name: row for name, row in example_rows})
    image_lookup = {r["id"]: r for r in manifest}
    for _, row in example_rows:
        for id_ in {row["query"], row["dino_first"], row["colour_shape_first"], *row["dino_top5"].split(";")}:
            target = output / "example-images" / (id_ + ".jpg")
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(Path(protocol["source"]) / "pack" / image_lookup[id_]["file"], target)
            assert sha(target.read_bytes()) == image_lookup[id_]["sha256"]
    lines = ["# Threadflo cap shortlist complementarity", "",
             f"**{gained} of 15** outside-top-five additions recovered a query-level miss under the frozen two-AI-review rule. "
             f"**{recovery.get('dino_already_contains_supported_match', 0)}** already had a supported match in DINO's top five; "
             f"**{recovery.get('extra_rejected_no_recovery', 0)}** further cases had a rejected extra with no recovery; **{unresolved}** remained unresolved.", "",
             "These are blinded AI development judgments, not measured matching accuracy or human ground truth. Source image bytes, gallery membership, scores and candidate order were preserved. Reviews used two fresh assistant contexts. No Jev requests, separately invoked provider APIs, purchases, training or production changes occurred. External spend was $0.", "",
             "## Saved-ranking reproduction", "",
             "| Quantity | Reproduced count |", "|---|---:|",
             "| Frozen gallery / queries | 31 |", "| Same first candidate | 8 |", "| Different first candidate | 23 |",
             "| Colour-and-shape first outside DINO top five | 15 |", "",
             "The methods are the existing saved fingerprint_whole (whole-photo DINO) and palette_shape rankings. No scores or embeddings were recomputed.", "",
             "## First-choice disagreements (23 queries)", "", "| Review outcome | Queries |", "|---|---:|"]
    lines += [f"| {name} | {first.get(key, 0)} |" for key, name in first_names.items()]
    lines += ["", "An outcome is resolved only when each required pair has a two-reviewer consensus. Both insufficient-evidence answers count as reviewer agreement but leave the match unresolved. No reviewer was asked to choose a winner between methods.", "",
              "## Are the outside-top-five additions genuinely new? (15 queries)", "", "| Outcome | Queries |", "|---|---:|"]
    lines += [f"| {name} | {recovery.get(key, 0)} |" for key, name in recovery_names.items()]
    lines += ["", "An entire-top-five miss requires both reviewers to support the extra candidate and both to judge every DINO top-five candidate different. A single supported DINO candidate makes the extra a further matching view, not a recovered miss. Uncertain or disputed required judgments remain unresolved. A consensus-rejected extra cannot recover a match; it is shown separately from uncertainty, and an unaudited DINO remainder is never assumed different.", "",
              f"Viewed solely as extra-candidate judgments, the 15 additions comprise {summary['outside_candidate_verdicts_15_queries'].get('same_design', 0)} supported, {summary['outside_candidate_verdicts_15_queries'].get('different_design', 0)} rejected and {summary['outside_candidate_verdicts_15_queries'].get('unresolved', 0)} unresolved pairs. One rejected extra can also sit in a case where DINO already has a supported match; the recovery table above uses mutually exclusive categories.", "",
              f"DINO top-five coverage itself is known present for {summary['dino_top5_coverage_among_15_outside_cases'].get('supported_match_observed', 0)} queries and known absent under the AI rule for {summary['dino_top5_coverage_among_15_outside_cases'].get('all_five_different', 0)}; it is unresolved or not fully audited for {summary['dino_top5_coverage_among_15_outside_cases'].get('unresolved_or_not_fully_audited', 0)}. The conditional audit was required only when the extra received consensus support. A rejected extra cannot recover a match even if the DINO remainder is unaudited. Thus {unresolved} unresolved recovery questions is distinct from {summary['dino_top5_coverage_among_15_outside_cases'].get('unresolved_or_not_fully_audited', 0)} unresolved/unaudited DINO-coverage questions in this run.", "",
              "| Query | Extra | Extra consensus | DINO top-five decisions | Recovery outcome |", "|---|---|---|---|---|"]
    for row in rows:
        if row["colour_shape_outside_dino_top5"]:
            lines.append(f"| {row['query']} | {row['colour_shape_first']} | {row['colour_shape_first_consensus']} | {row['dino_top5_decisions']} | {row['outside_top5_recovery_outcome']} |")
    lines += ["", "## Review effort", "",
              f"The union adds **15 candidate reviews across all 31 queries**: 155 DINO entries become 170 entries, a **9.7%** increase (0.484 extra per query). Eight other first-choice disagreements propose a candidate already in DINO's five and add no review entry; the eight first-choice agreements add none either. If each added entry receives two independent reviews, that is 30 extra judgments.", "",
              f"The study's 46 directed first-choice slots contain 37 distinct unordered photo pairs, each reviewed once by each reviewer. The conditional audit added {summary['reviewer_agreement_not_accuracy']['audit']['unique_pairs']} previously unjudged unique pairs. Actual unique pairs judged per reviewer: {len(pairs)}; total individual AI judgments: {2 * len(pairs)}. Reverse/duplicate pairs reuse the same judgments and are not treated as independent observations.", "",
              "The 155 baseline entries describe the review queue, not 155 pairs annotated in this study. Only the requested disagreements and conditional audit were annotated.", "",
              f"If reverse-pair judgments are cached across this fixed gallery, the baseline has {summary['unique_unordered_pair_workload_if_reverse_pair_labels_are_cached']['dino_baseline']} distinct unordered photo pairs and the additions create {summary['unique_unordered_pair_workload_if_reverse_pair_labels_are_cached']['extra_new_pairs']} new unordered pairs. The requested per-query candidate workload remains 15 extra entries. Coverage recovery is evaluated per query, as specified.", "",
              "## Reviewer agreement and provenance", "", "| Phase | Unique pairs | Exact label agreement | Unresolved pair decisions |", "|---|---:|---:|---:|"]
    for phase, a in summary["reviewer_agreement_not_accuracy"].items():
        lines.append(f"| {phase} | {a['unique_pairs']} | {a['exact_label_agreement']} | {a['unresolved']} |")
    lines += ["", "Two fresh AI reviewer contexts were started without parent conversation history. Both received only the question/rubric and anonymous original-pixel files, with separately randomized pair order, filenames and photo orientation. Neither saw methods, ranks, source descriptions, prior labels, source IDs or the other's answers. Additional audit packets carried no reason for selection. Both reviewers use the same underlying model family; separate contexts do not imply independent human evidence. There is no matching-accuracy estimate in this report.", "",
              "The overall-design question allows a compatible rear view to support the same design while recording artwork as obscured. That is not a claim that hidden artwork was matched. Individual observations and obscuration fields are retained in the raw reviews and per-query CSV.", "",
              "Both reviewers reported inspecting both images of every pair with no tool-reported image failures. Some observations described dark or partial visible content differently across contexts. Those uncertain or disputed votes were preserved; the parent did not relabel or adjudicate them. Their process-provenance files are included with the raw reviews.", "",
              "Previously playground-tested photo pairs are tagged in the CSV and pair table, including reverse directions. They contribute to the requested accounting but are not new validation examples. The known C18/C17 alternative was already in DINO's top five and cannot count as an entirely missed match.", "",
              "## Concrete examples", ""]
    for name, row in example_rows:
        pair = pairs[pair_key(row["query"], row["colour_shape_first"])]
        lines += [f"### {'Helpful addition' if name == 'helpful' else 'Wrong extra suggestion'}: {row['query']} → {row['colour_shape_first']}", "",
                  f"DINO first: {row['dino_first']}. Colour-and-shape first: {row['colour_shape_first']}. Outcome: **{row['outside_top5_recovery_outcome']}**. "
                  f"DINO top five: {row['dino_top5_decisions']}.", "",
                  "- Reviewer A: " + pair["reviewer_a"]["observation"], "- Reviewer B: " + pair["reviewer_b"]["observation"], ""]
        if pair["reviewer_a"]["artwork_obscured"] == "yes" or pair["reviewer_b"]["artwork_obscured"] == "yes":
            lines += ["Artwork is recorded as obscured in at least one view. Overall-design support does not confirm that the same front graphic is visible in both photographs.", ""]
        if name == "helpful" and {row["query"], row["colour_shape_first"]} == {"C30", "C31"}:
            lines += ["C30/C31 was also present in the historical anonymous packet as P006. This is newly recovered shortlist coverage, not a newly discovered photo relationship. Neither fresh reviewer was given that membership or its prior labels.", ""]
            lines += ["This is a directional recovery: the reverse query C31 already had C30 in its own DINO top five. It improves C30's shortlist, not the global set of undirected matching-photo relationships.", ""]
    if not helpful or not wrong:
        lines += ["The evidence does not contain both requested example types; no missing example was invented.", ""]
    lines += [f"[View the original-photo examples]({output / 'visual-report.html'}). Full query accounting: [per-query.csv]({output / 'per-query.csv'}). "
              f"All pair-level votes and observations: [pair-decisions.json]({output / 'pair-decisions.json'}).", "",
              "## Reproduce offline", "", "From `/private/tmp/threadflo-cap-complementarity-20261208`:", "", "```sh",
              "python3 scripts/cap_complementarity/tests.py",
              f"python3 scripts/cap_complementarity/study.py evaluate --output {output}", "```", "",
              "The saved packets and raw review files reproduce the aggregation. New AI reviews are not guaranteed identical; preserve these raw votes and their hashes instead of overwriting them. The conditional audit plan freezes which additional candidates were reviewed after initial inference. The original protocol and mappings are evaluation-only and were never supplied to reviewers.", "",
              "## Next Palitu test", "", recommendation]
    (output / "report.md").write_text("\n".join(lines) + "\n")
    e = html.escape
    doc = ["<!doctype html><html><head><meta charset='utf-8'><title>Cap shortlist audit</title><style>body{font:16px system-ui;line-height:1.5;max-width:1200px;margin:32px auto;padding:0 20px;color:#172b2b;background:#faf9f5}table{border-collapse:collapse;width:100%;margin:20px 0}td,th{padding:10px;border-bottom:1px solid #ccd5d0;text-align:left}.photos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}figure{margin:0;background:white;padding:12px;border:1px solid #ccd5d0}img{width:100%;height:260px;object-fit:contain}section{margin:32px 0;padding:24px;background:#fff;border:1px solid #ccd5d0}.top5{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}.top5 img{height:150px}@media(max-width:700px){.photos{grid-template-columns:1fr}.top5{grid-template-columns:repeat(2,minmax(0,1fr))}}</style></head><body>",
           "<h1>Cap shortlist complementarity</h1>", f"<p>{gained} AI-confirmed query-level recoveries from 15 extra review entries (+9.7%). AI agreement is not matching accuracy.</p>",
           "<p><a href='report.md'>Decision report</a> · <a href='per-query.csv'>Per-query CSV</a> · <a href='pair-decisions.json'>All reviewer observations</a></p>"]
    for name, row in example_rows:
        doc += ["<section><h2>" + ("Helpful addition" if name == "helpful" else "Wrong extra suggestion") + ": " + e(row["query"]) + "</h2>",
                "<p>" + e(row["outside_top5_recovery_outcome"]) + "</p><div class='photos'>"]
        for role, id_ in [("Query", row["query"]), ("DINO first", row["dino_first"]), ("Colour-and-shape first", row["colour_shape_first"])]:
            label = "query" if role == "Query" else pairs.get(pair_key(row["query"], id_), {}).get("consensus", "unreviewed")
            doc.append(f"<figure><img src='example-images/{e(id_)}.jpg'><figcaption>{e(role)}: {e(id_)} — {e(label)}</figcaption></figure>")
        doc.append("</div><h3>Original DINO top five</h3><div class='top5'>")
        for id_ in row["dino_top5"].split(";"):
            label = pairs.get(pair_key(row["query"], id_), {}).get("consensus", "unreviewed")
            doc.append(f"<figure><img src='example-images/{e(id_)}.jpg'><figcaption>{e(id_)}: {e(label)}</figcaption></figure>")
        doc.append("</div>")
        pair = pairs[pair_key(row["query"], row["colour_shape_first"])]
        doc += ["<p>Reviewer A: " + e(pair["reviewer_a"]["observation"]) + "</p>",
                "<p>Reviewer B: " + e(pair["reviewer_b"]["observation"]) + "</p></section>"]
    doc += ["<h2>Next Palitu test</h2><p>" + e(recommendation) + "</p></body></html>"]
    (output / "visual-report.html").write_text("\n".join(doc))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["prepare", "plan-audit", "evaluate"])
    parser.add_argument("--source", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--packet-a", type=Path)
    parser.add_argument("--packet-b", type=Path)
    parser.add_argument("--review-root", type=Path, help="Relocated archive's reviewers directory; original mappings stay unchanged.")
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.source, args.output, args.packet_a, args.packet_b)
    elif args.command == "plan-audit":
        plan_audit(args.output)
    else:
        evaluate(args.output, source_override=args.source, review_root=args.review_root)


if __name__ == "__main__":
    main()
