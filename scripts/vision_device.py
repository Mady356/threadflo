"""Explicit, fail-closed device selection shared by standalone model processes."""
import os

def selected_device(torch):
    requested = os.environ.get('THREADFLO_VISION_DEVICE', 'auto').lower()
    if requested not in ('auto', 'cuda', 'mps', 'cpu'):
        raise RuntimeError('Unsupported THREADFLO_VISION_DEVICE')
    if requested == 'auto':
        return 'cuda' if torch.cuda.is_available() else 'mps' if torch.backends.mps.is_available() else 'cpu'
    if requested == 'cuda' and not torch.cuda.is_available():
        raise RuntimeError('CUDA requested but unavailable')
    if requested == 'mps' and not torch.backends.mps.is_available():
        raise RuntimeError('MPS requested but unavailable')
    return requested
