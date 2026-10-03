"""Read-only capability probe: no inference, downloads, tokens or source photos."""
import hashlib
import json
import os
from pathlib import Path
from vision_device import selected_device
from model_manifest import DINO_SOURCE_SHA256, SEMANTIC_REVISION, semantic_verified

def inspect():
    root = Path(__file__).resolve().parents[1]
    result = {'version': 'product-photo-integration-v1', 'device': None, 'models': {}}
    try:
        import torch
        result['torch'] = torch.__version__
        result['device'] = selected_device(torch)
        cache = Path(torch.hub.get_dir())
        models = {
            'sam': (root / 'models/sam2/sam2.1_hiera_tiny.pt', '7402e0d864fa82708a20fbd15bc84245c2f26dff0eb43a4b5b93452deb34be69'),
            'dino': (Path(os.environ.get('THREADFLO_DINO_CHECKPOINT', str(cache / 'checkpoints/dinov2_vits14_pretrain.pth'))), 'b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9')}
        for name, (path, expected) in models.items():
            digest = hashlib.sha256()
            if path.is_file():
                with path.open('rb') as f:
                    for chunk in iter(lambda: f.read(1024*1024), b''): digest.update(chunk)
            result['models'][name] = {'checkpointVerified': path.is_file() and digest.hexdigest() == expected}
        semantic = root / 'models/semantic/qwen2-vl-2b'
        result['models']['semantic'] = {'filesPresent': all((semantic / name).is_file() for name in ['config.json','model.safetensors.index.json','model-00001-of-00002.safetensors','model-00002-of-00002.safetensors']), 'revision': SEMANTIC_REVISION, 'manifestVerified': semantic_verified(semantic)}
        source = Path(os.environ.get('THREADFLO_DINO_SOURCE', str(cache / 'facebookresearch_dinov2_main')))
        digest = hashlib.sha256()
        for file in sorted(source.rglob('*.py')):
            digest.update(str(file.relative_to(source)).encode()); digest.update(file.read_bytes())
        result['models']['dino']['sourceDigest'] = digest.hexdigest()
        result['models']['dino']['sourceVerified'] = digest.hexdigest() == DINO_SOURCE_SHA256
    except Exception as e:
        result['error'] = type(e).__name__
    return result

if __name__ == '__main__': print(json.dumps(inspect()))
