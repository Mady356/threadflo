"""Policy checks for the complementarity experiment; no synthetic accuracy claims."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("study", Path(__file__).with_name("study.py"))
study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(study)
S, D, U = "same_design", "different_design", "unresolved"


class DecisionRules(unittest.TestCase):
    def test_reviewer_agreement_can_still_be_insufficient_evidence(self):
        self.assertEqual(study.resolve_design("insufficient_evidence", "insufficient_evidence"), U)
        self.assertEqual(study.resolve_design(S, "insufficient_evidence"), U)
        self.assertEqual(study.resolve_design(S, D), U)
        self.assertEqual(study.resolve_design(S, S), S)
        self.assertEqual(study.resolve_design(D, D), D)

    def test_extra_is_new_only_when_every_dino_candidate_is_different(self):
        self.assertEqual(study.recovery_category(S, [D] * 5), "confirmed_entire_top5_miss_recovered")
        self.assertEqual(study.recovery_category(S, [D] * 4 + [U]), "unresolved")
        self.assertEqual(study.recovery_category(S, [D] * 4 + ["unreviewed"]), "unresolved")
        self.assertEqual(study.recovery_category(U, [D] * 5), "unresolved")

    def test_a_supported_dino_match_prevents_a_missed_entirely_claim(self):
        self.assertEqual(study.recovery_category(S, [D, U, S, D, D]), "dino_already_contains_supported_match")
        self.assertEqual(study.recovery_category(D, [S] + ["unreviewed"] * 4), "dino_already_contains_supported_match")

    def test_rejected_extra_is_not_falsely_counted_as_uncertain_recovery(self):
        self.assertEqual(study.recovery_category(D, [D] + ["unreviewed"] * 4), "extra_rejected_no_recovery")

    def test_first_choice_partition_never_forces_a_winner(self):
        self.assertEqual(study.first_choice_category(S, D), "only_dino")
        self.assertEqual(study.first_choice_category(D, S), "only_colour_shape")
        self.assertEqual(study.first_choice_category(S, S), "both")
        self.assertEqual(study.first_choice_category(D, D), "neither")
        self.assertEqual(study.first_choice_category(S, U), "unresolved")
        self.assertEqual(study.first_choice_category(U, D), "unresolved")

    def test_playground_repeat_and_reverse_pair_identity(self):
        self.assertEqual(study.pair_key("C18", "C17"), study.pair_key("C17", "C18"))


if __name__ == "__main__":
    unittest.main()
