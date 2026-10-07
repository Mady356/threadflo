import type {Box} from './contracts';
import type {LabelState} from './surface-contract';
export const EVALUATION_TASKS=['surface_discovery','surface_color','decorative_region_discovery','motif_pattern','garment_category','garment_attribute','end_to_end'] as const;
export type EvaluationTask=typeof EVALUATION_TASKS[number];
export type SurfaceBenchmark={id:string;group:'MULTI_SURFACE_PARTIAL_GARMENT'|'SINGLE_SURFACE';productSplitKey:string;synthetic:boolean;cases:Array<{task:EvaluationTask;state:LabelState;targetId:string;expected:unknown;source:'human_visual_review';box?:Box}>};
export function boxIoU(a:Box,b:Box){const area=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));return area/Math.max(1e-9,a.width*a.height+b.width*b.height-area);}
/** Localization failure is reported independently and also fails the dependent task. */
export function evaluateSurfaceTasks(benchmark:SurfaceBenchmark,predictions:Array<{task:EvaluationTask;targetId:string;value:unknown;box?:Box}>){
 return EVALUATION_TASKS.map(task=>{const labels=benchmark.cases.filter(c=>c.task===task&&c.state==='KNOWN');let correct=0,localizationFailures=0;for(const label of labels){const p=predictions.find(p=>p.task===task&&p.targetId===label.targetId);const localized=!label.box||Boolean(p?.box&&boxIoU(label.box,p.box)>=.5);if(!localized)localizationFailures++;if(localized&&p&&JSON.stringify(label.expected)===JSON.stringify(p.value))correct++;}return {task,labeled:labels.length,correct,localizationFailures,accuracy:labels.length?correct/labels.length:null,synthetic:benchmark.synthetic};});
}
