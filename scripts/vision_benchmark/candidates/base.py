"""Pixels-only boundary, versioned caching, and honest unavailable results."""
from dataclasses import asdict,dataclass
from typing import Protocol
from PIL import Image
from ..core import digest

@dataclass(frozen=True)
class CandidateCapabilities:
    foreground_masks: bool=False
    surface_masks: bool=False
    decorative_masks: bool=False
    open_vocab_boxes: bool=False
    concept_masks: bool=False
    embeddings: bool=False
    grouping: bool=False
    human_parsing: bool=False

@dataclass(frozen=True)
class Experiment:
    candidate: str
    model_version: str
    checkpoint_sha256: str
    pipeline_version: str='bakeoff-v1'
    prompt_version: str='fixed-v1'
    prompts: tuple[str,...]=()
    interaction: str='automatic'

    def __post_init__(self):
        if self.interaction not in ('automatic','exemplar_assisted'):raise ValueError('Invalid interaction')
        if any(p not in ('fabric','textile','garment','clothing','piece of fabric') for p in self.prompts):
            raise ValueError('Only fixed developer prompts allowed')

def cache_key(image: Image.Image, experiment: Experiment, exemplar_boxes=()):
    if exemplar_boxes and experiment.interaction!='exemplar_assisted':raise ValueError('Exemplars require assisted protocol')
    return digest({'pixels':digest(image.convert('RGB').tobytes()),'size':image.size,
                   'experiment':asdict(experiment),'exemplars':exemplar_boxes})

class Candidate(Protocol):
    capabilities: CandidateCapabilities
    def predict(self,image: Image.Image,experiment: Experiment,exemplar_boxes=()):...

def run_candidate(candidate,image,experiment,exemplar_boxes=()):
    """No manifest, ground truth, filename, category or PDF metadata parameter."""
    key=cache_key(image,experiment,exemplar_boxes)
    try:
        # Drop metadata even when callers supply an EXIF-bearing PIL image.
        pixels=Image.frombytes('RGB',image.size,image.convert('RGB').tobytes())
        result=candidate.predict(pixels,experiment,exemplar_boxes)
    except (ImportError,FileNotFoundError) as e:result={'status':'NOT_EVALUATED','reason':str(e)}
    except Exception as e:result={'status':'INFERENCE_FAILURE','reason':f'{type(e).__name__}: {e}'}
    return {**result,'cache_key':key,'experiment':asdict(experiment),'capabilities':asdict(candidate.capabilities)}
