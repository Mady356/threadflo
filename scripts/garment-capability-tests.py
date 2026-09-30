"""Exercise actual missing-file checks without moving/deleting installed models."""
import contextlib
import io
import json
import runpy
from pathlib import Path
from uuid import uuid4

missing = Path('/private/tmp') / f'threadflo-absent-checkpoint-{uuid4()}'
assert not missing.exists()
sam = runpy.run_path('scripts/vision_pretrained.py')
sam['run_sam'].__globals__['CHECKPOINT'] = missing
result = sam['run_sam'](None, [], None)
assert result['ok'] is False and 'checkpoint missing' in result['error']
assert result['initMs'] is None and result['inferMs'] is None
semantic = runpy.run_path('scripts/vision_semantic.py')
semantic['main'].__globals__['LOCAL'] = missing
semantic['main'].__globals__['sys'].argv = ['capability-test', 'unused-photo']
output = io.StringIO()
with contextlib.redirect_stdout(output):
    semantic['main']()
result = json.loads(output.getvalue())
assert result['status'] == 'unavailable' and 'weights are not installed' in result['error']
assert not result['proposals']
print('PASS actual SAM and semantic checkpoint checks: missing only after filesystem check; no installed weights changed')
