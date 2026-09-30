// Public diagnostics classify actual worker failures without leaking tracebacks,
// checkpoint paths, environment values or provider response bodies.
export function runtimeFailure(error:string){
 if(/timed? out|timeout/i.test(error))return {code:'model_timeout',message:'Model execution timed out; saved basic results remain available.'};
 if(/checkpoint.*(missing|checksum)|weights are not installed/i.test(error))return {code:'checkpoint_unavailable',message:'The worker checked its model files: checkpoint missing or invalid.'};
 if(/ENOENT|No module named|runtime is not installed|ModuleNotFound/i.test(error))return {code:'runtime_unavailable',message:'The worker runtime or a required dependency is unavailable.'};
 if(/JSON|vocabulary attribute/i.test(error))return {code:'invalid_model_output',message:'The model returned unusable attributes; no unsupported values were imported.'};
 return {code:'model_execution_failed',message:'The model could not complete on this worker.'};
}
