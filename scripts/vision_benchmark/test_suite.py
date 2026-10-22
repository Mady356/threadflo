"""Run deterministic vision tests with private scratch output, independent of data links."""
import tempfile
import unittest
from pathlib import Path
from . import core

MODULES=('tests','pdf_tests','bakeoff_tests','grounded_tests','design_tests',
         'ground_truth_tests','fingerprint_tests','motif_v6_tests','quality_tests','qwen_tests')


def main():
    with tempfile.TemporaryDirectory(prefix='.vision-tests-',dir=core.ROOT) as directory:
        core.OUT=Path(directory);(core.OUT/'cache').mkdir()
        suite=unittest.defaultTestLoader.loadTestsFromNames(['scripts.vision_benchmark.'+name for name in MODULES])
        result=unittest.TextTestRunner().run(suite)
        return 0 if result.wasSuccessful() else 1


if __name__=='__main__':raise SystemExit(main())
