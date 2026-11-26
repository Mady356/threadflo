"""Measure only a synchronized model forward pass; no loading, preprocessing or IPC.

The worker supplies synchronize for the selected accelerator. This module deliberately
has no model dependency, so the timing/error contract can be tested without weights.
"""
from datetime import datetime, timezone
import time


class ModelForwardFailure(Exception):
    def __init__(self, measurement, cause):
        super().__init__("model_forward_failed")
        self.measurement = measurement
        self.__cause__ = cause


def measured_forward(forward, synchronize):
    # Drain earlier accelerator work before the timer; finish this pass before stopping.
    synchronize()
    started_at = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    started = time.perf_counter_ns()
    error = None
    output = None
    try:
        output = forward()
        synchronize()
    except Exception as cause:
        error = cause
    elapsed_ms = (time.perf_counter_ns() - started) / 1_000_000
    measurement = {
        "startedAt": started_at,
        "endedAt": datetime.now(timezone.utc).isoformat(timespec="microseconds"),
        "elapsedMs": elapsed_ms,
        "status": "failed" if error else "succeeded",
        "error": "model_forward_failed" if error else None,
    }
    if error:
        raise ModelForwardFailure(measurement, error)
    return output, measurement
