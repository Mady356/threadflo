"""Engineering tests of the real clock and synchronization boundary; no model/accuracy claim."""
import unittest
from vision_model_timing import measured_forward, ModelForwardFailure


class TimingTests(unittest.TestCase):
    def test_forward_only_boundary_and_real_clock(self):
        events = []
        def forward():
            events.append("forward")
            return sum(i * i for i in range(100_000))
        output, measurement = measured_forward(forward, lambda: events.append("sync"))
        self.assertEqual(events, ["sync", "forward", "sync"])
        self.assertGreater(output, 0)
        self.assertGreater(measurement["elapsedMs"], 0)
        self.assertEqual(measurement["status"], "succeeded")
        self.assertIsNone(measurement["error"])
        self.assertLessEqual(measurement["startedAt"], measurement["endedAt"])

    def test_failed_forward_has_no_success(self):
        def fail():
            raise ValueError("fixture failure")
        with self.assertRaises(ModelForwardFailure) as caught:
            measured_forward(fail, lambda: None)
        self.assertEqual(caught.exception.measurement["status"], "failed")
        self.assertEqual(caught.exception.measurement["error"], "model_forward_failed")
        self.assertGreaterEqual(caught.exception.measurement["elapsedMs"], 0)

    def test_prior_work_synchronization_failure_has_no_invented_duration(self):
        def fail():
            raise RuntimeError("device unavailable")
        with self.assertRaises(RuntimeError) as caught:
            measured_forward(lambda: "must not execute", fail)
        self.assertNotIsInstance(caught.exception, ModelForwardFailure)


if __name__ == "__main__":
    unittest.main()
