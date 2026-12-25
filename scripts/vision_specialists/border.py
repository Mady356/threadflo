"""Reviewed border geometry. Automatic semantic localization stays unsupported."""

import numpy as np


def measure_region(mask: np.ndarray, role: str | None) -> dict:
    if role not in {"border", "body", "pallu"}:
        return {"outcome": "not_evaluated", "reason": "No reviewed border, body, or pallu mask.", "centimetres": None}
    selected = mask.astype(bool)
    if int(selected.sum()) < 1 or mask.ndim != 2:
        return {"outcome": "insufficient_evidence", "reason": "empty_mask", "centimetres": None}
    height, width = mask.shape
    edge = np.zeros_like(selected)
    band = max(1, round(min(height, width) * 0.08))
    edge[:band, :] = True
    edge[-band:, :] = True
    edge[:, :band] = True
    edge[:, -band:] = True
    return {"outcome": "measured", "role": role, "areaFraction": float(selected.mean()),
            "edgeFraction": float((selected & edge).sum() / selected.sum()), "centimetres": None,
            "limitation": "Visible pixel geometry only. No scale reference, so no physical width."}


def localize_automatically(_image) -> dict:
    return {"outcome": "unsupported", "reason": "No validated saree-border detector is registered. A generic edge or SAM surface is only a candidate.", "centimetres": None}


def overlap(gold: np.ndarray, candidate: np.ndarray) -> dict:
    if gold.shape != candidate.shape:
        return {"outcome": "unsupported", "reason": "mask_misaligned"}
    union = np.logical_or(gold, candidate).sum()
    return {"outcome": "measured", "iou": float(np.logical_and(gold, candidate).sum() / union) if union else None}
