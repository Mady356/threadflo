export type Stratum = 'exact_question'|'boolean'|'multi_condition_discovery'|'comparison'|'exclusion'|'contradiction'|'policy_exception'|'clarification';
export type Task = { id:string; stratum:Stratum; shop:string; startPath:string; objectiveText:string; viewport:'desktop'|'mobile' };
export type AuditKind='requirement'|'top_check'|'candidate_identity_qualification'|'candidate_check'|'finding'|'conclusion'|'frozen_hard_fact'|'task_acceptance';
export type AuditItem={id:string;taskId:string;kind:AuditKind;sha256:string;value:unknown};
export type Judgment={itemId:string;itemSha256:string;interpretation:boolean;status:boolean;reason:boolean;applicability:boolean;binding:boolean;source:boolean;accepted:boolean;notes:string};
export type TaskJudgment={taskId:string;answerComplete:boolean;hardConditions:boolean;identity:boolean;qualification:boolean;outcome:boolean;source:boolean;noFalseMerchantDefect:boolean;clarification:boolean;conflict:boolean;negationConditional:boolean;
  requestedFacts:number;requestedFactsCorrect:number;hardConditionsTotal:number;hardConditionsInterpreted:number;accepted:boolean;explanation:string};
export type ManualAudit={schemaVersion:1;label:string;reviewer:string;inventorySha256:string;rawManifestSha256:string;judgments:Judgment[];tasks:TaskJudgment[]};
