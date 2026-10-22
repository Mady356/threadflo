"""Process-safe per-image cache coordination for local Mac/Linux benchmarks."""
from contextlib import contextmanager
import fcntl
from .core import ROOT,digest

@contextmanager
def image_lock(image):
    key=digest({'pixels':digest(image.convert('RGB').tobytes()),'size':image.size})
    path=ROOT/'benchmarks/cache/grounded-v2/locks'/f'{key}.lock'
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('a') as f:
        fcntl.flock(f.fileno(),fcntl.LOCK_EX)
        try:yield
        finally:fcntl.flock(f.fileno(),fcntl.LOCK_UN)
