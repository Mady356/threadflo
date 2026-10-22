"""Benchmark-only Grounding DINO boxes and the EXISTING Threadflo SAM2 refiner.

No annotations, manifest rows, source names or categories enter this boundary.
All pretrained loads are offline; provision the official safetensors separately.
"""
import json
import time
from pathlib import Path
import numpy as np
from PIL import Image
from ..core import ROOT, digest, write_json
from .base import CandidateCapabilities

PROMPTS = {'A': ('fabric',), 'B': ('textile',), 'C': ('garment',),
           'D': ('clothing',), 'E': ('fabric', 'textile'),
           'F': ('garment', 'textile'), 'G': ('piece of fabric',)}
REVISION = 'a2bb814dd30d776dcf7e30523b00659f4f141c71'
CONFIG = {'version': 'grounded-v2.1', 'model': 'IDEA-Research/grounding-dino-tiny',
          'revision': REVISION, 'box_threshold': .25, 'text_threshold': .25,
          'box_nms_iou': .85, 'mask_dedup_iou': .9, 'max_boxes': 12,
          'shortest_edge': 640, 'longest_edge': 1024, 'device': 'cpu'}

def box_iou(a, b):
    intersection = max(0, min(a[2], b[2])-max(a[0], b[0])) * max(0, min(a[3], b[3])-max(a[1], b[1]))
    return intersection / max(1e-9, (a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-intersection)

def filter_boxes(detections, size):
    kept = []
    for d in sorted(detections, key=lambda d: (-d['score'], d['box'])):
        b = np.asarray(d['box'], float)
        if not np.isfinite(b).all() or not np.isfinite(d['score']):
            d['rejection'] = 'NONFINITE'; continue
        b[[0, 2]] = np.clip(b[[0, 2]], 0, size[0]); b[[1, 3]] = np.clip(b[[1, 3]], 0, size[1])
        d['box'] = b.tolist()
        if b[2]-b[0] < 2 or b[3]-b[1] < 2: d['rejection'] = 'DEGENERATE'
        elif any(box_iou(b, k['box']) >= CONFIG['box_nms_iou'] for k in kept): d['rejection'] = 'DUPLICATE_BOX'
        elif len(kept) >= CONFIG['max_boxes']: d['rejection'] = 'PROPOSAL_LIMIT'
        else: d['rejection'] = None; kept.append(d)
    return kept

def sam_prompts(boxes):
    return [{'id': digest(d['box'])[:20], 'sam': True, 'dino': False, 'level': 'surface',
             'box': {'x': d['box'][0], 'y': d['box'][1], 'width': d['box'][2]-d['box'][0],
                     'height': d['box'][3]-d['box'][1]}} for d in boxes]

def mask_array(mask, size):
    from ..score_real import decode_mask
    return decode_mask({'mask': {'encoding': 'row_runs', 'width': size[0], 'height': size[1], 'runs': mask['runs']}}, size)

def dedup_masks(masks, size):
    kept, arrays = [], []
    for mask in sorted(masks, key=lambda x: (-x.get('score', 0), x['id'])):
        if not mask.get('valid'): continue
        a = mask_array(mask, size)
        if not a.any(): continue
        if any((a & b).sum() / max(1, (a | b).sum()) >= CONFIG['mask_dedup_iou'] for b in arrays): continue
        kept.append(mask); arrays.append(a)
    return kept

class GroundedSAM2:
    capabilities = CandidateCapabilities(foreground_masks=True, surface_masks=True, open_vocab_boxes=True)

    def __init__(self):
        import importlib.metadata
        from scripts.vision_pretrained import CHECKPOINT_SHA256, SAM_REVISION
        self.weights = ROOT/'benchmarks/cache/grounding-dino-tiny'
        from scripts.vision_pretrained import sha256_file
        self.identity = {**CONFIG, 'checkpoint_sha256': sha256_file(self.weights/'model.safetensors'),
                         'sam_revision': SAM_REVISION, 'sam_checkpoint_sha256': CHECKPOINT_SHA256,
                         'adapter_sha256': digest(Path(__file__).read_bytes()),
                         'sam_code_sha256': digest((ROOT/'scripts/vision_pretrained.py').read_bytes()),
                         'transformers': importlib.metadata.version('transformers'),
                         'torch': importlib.metadata.version('torch')}
        self.cache = ROOT/'benchmarks/cache/grounded-v2'; self.processor = self.model = None

    def load(self):
        import torch
        from transformers import AutoProcessor, AutoModelForZeroShotObjectDetection
        start = time.perf_counter()
        self.processor = AutoProcessor.from_pretrained(self.weights, local_files_only=True, trust_remote_code=False)
        self.model = AutoModelForZeroShotObjectDetection.from_pretrained(self.weights, local_files_only=True,
                      trust_remote_code=False, use_safetensors=True).to('cpu').eval()
        torch.set_num_threads(4)
        return (time.perf_counter()-start)*1000

    def predict(self, image, prompt_id):
        if prompt_id not in PROMPTS: raise ValueError('Only the fixed developer prompt matrix is allowed')
        # Reconstruct pixels, discarding names, EXIF and other image metadata.
        image = Image.frombytes('RGB', image.size, image.convert('RGB').tobytes())
        pixel_sha = digest(image.tobytes())
        key = digest({'pixels': pixel_sha, 'size': image.size, 'model': self.identity, 'prompt': PROMPTS[prompt_id]})
        target = self.cache/'detections'/f'{key}.json'
        if target.exists(): return json.loads(target.read_text())
        init = self.load() if self.model is None else 0
        import torch
        start = time.perf_counter()
        text = ' . '.join(PROMPTS[prompt_id]) + ' .'
        inputs = self.processor(images=image, text=text, return_tensors='pt',
                  size={'shortest_edge': CONFIG['shortest_edge'], 'longest_edge': CONFIG['longest_edge']})
        with torch.inference_mode(): outputs = self.model(**inputs)
        output = self.processor.post_process_grounded_object_detection(outputs, inputs.input_ids,
                 threshold=CONFIG['box_threshold'], text_threshold=CONFIG['text_threshold'], target_sizes=[image.size[::-1]])[0]
        elapsed = (time.perf_counter()-start)*1000
        detections = [{'prompt': text, 'box': b.tolist(), 'score': float(s), 'image_pixel_sha256': pixel_sha,
                       'model_revision': REVISION, 'inference_ms': elapsed}
                      for b, s in zip(output['boxes'].cpu(), output['scores'].cpu())]
        kept = filter_boxes(detections, image.size)
        result = {'status': 'EVALUATED', 'key': key, 'identity': self.identity, 'prompt_id': prompt_id,
                  'prompt': text, 'detections': detections, 'kept': kept,
                  'runtime': {'initialization_ms': init, 'inference_ms': elapsed, 'warm': init == 0}}
        write_json(target, result)
        return result

    def refine(self, image, detection):
        """Cache every box independently; different prompt variants share identical boxes."""
        from scripts.vision_pretrained import run_sam
        prompts = sam_prompts(detection['kept']); stored = {}; pending = []
        for prompt in prompts:
            key = digest({'pixels': digest(image.convert('RGB').tobytes()), 'size': image.size,
                          'box': prompt['box'], 'sam': {k:v for k,v in self.identity.items() if k.startswith('sam')},
                          'version': CONFIG['version']})
            path = self.cache/'sam'/f'{key}.json'
            if path.exists(): stored[prompt['id']] = json.loads(path.read_text())
            else: pending.append((prompt, path))
        runtime = None
        if pending:
            result = run_sam(image, [p for p, _ in pending], None)
            if not result['ok']: raise RuntimeError(result.get('error', 'SAM failed'))
            runtime = {k:v for k,v in result.items() if k != 'masks'}
            by_id = {m['id']:m for m in result['masks']}
            for prompt, path in pending:
                item = {'mask': by_id[prompt['id']], 'runtime_batch': runtime,
                        'batch_id': digest([p['id'] for p, _ in pending]), 'batch_size': len(pending)}
                write_json(path, item); stored[prompt['id']] = item
        masks = [stored[p['id']]['mask'] for p in prompts]
        return {'masks': dedup_masks(masks, image.size), 'raw_masks': masks,
                'sam_batches': list({v['batch_id']:v['runtime_batch'] for v in stored.values()}.values()),
                'new_inference': runtime, 'cache_hits': len(prompts)-len(pending)}
