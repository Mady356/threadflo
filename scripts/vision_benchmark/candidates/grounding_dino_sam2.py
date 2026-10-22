"""Existing Candidate/Experiment contract for the benchmark-only grounded stack."""
from .grounded import GroundedSAM2,PROMPTS,REVISION
from .base import Experiment
from ..core import digest

class GroundingDinoSAM2Candidate:
    capabilities=GroundedSAM2.capabilities

    def __init__(self,engine=None):
        self.engine=engine

    def experiment(self,prompts):
        if self.engine is None:self.engine=GroundedSAM2()
        return Experiment('grounding_dino_sam2',REVISION,self.engine.identity['checkpoint_sha256'],
                          pipeline_version=digest(self.engine.identity),prompt_version='grounded-seven-v2',prompts=tuple(prompts))

    def predict(self,image,experiment,exemplar_boxes=()):
        if exemplar_boxes or experiment.interaction!='automatic':
            raise ValueError('This candidate is automatic; human exemplars are not accepted')
        if experiment.candidate!='grounding_dino_sam2':raise ValueError('Wrong candidate identity')
        prompt_id=next((key for key,value in PROMPTS.items() if tuple(experiment.prompts)==value),None)
        if prompt_id is None:raise ValueError('Unknown developer prompt configuration')
        if self.engine is None:self.engine=GroundedSAM2()
        if experiment.model_version!=REVISION or experiment.checkpoint_sha256!=self.engine.identity['checkpoint_sha256']:
            raise ValueError('Experiment must match the provisioned pinned checkpoint')
        if experiment.pipeline_version!=digest(self.engine.identity):raise ValueError('Experiment must include the full SAM/model/config identity')
        detection=self.engine.predict(image,prompt_id)
        refinement=self.engine.refine(image,detection)
        return {'status':'EVALUATED','candidate':'grounding_dino_sam2','width':image.width,'height':image.height,
                'detection':detection,'refinement':refinement,'interaction':'automatic'}
