export type UploadDiagnostic = {
  at: string;
  stage: 'read-bytes' | 'reserve' | 'upload' | 'verify' | 'renew' | 'start-reading';
  outcome: 'ok' | 'error';
  status: number | null;
  kind: 'http' | 'timeout' | 'network-or-client' | 'ok';
  code?: string;
  assetId?: string;
};

/** Allowlisted fields only. Never copy arbitrary SDK messages or URLs. */
export function uploadDiagnostic(stage: UploadDiagnostic['stage'], error?: unknown, assetId?: unknown): UploadDiagnostic {
  const value=error&&typeof error==='object'?error as Record<string,unknown>:{};
  let status=Number(value.status)||Number(value.statusCode);
  const codes=['AccessDenied','InvalidJWT','InvalidSignature','SignatureDoesNotMatch','ExpiredToken','EntityTooLarge','InvalidMimeType','InvalidRequest','NoSuchBucket','NoSuchKey','KeyAlreadyExists','ResourceAlreadyExists','DatabaseError','InternalError','SlowDown'];
  const code=[value.code,value.statusCode].find(value=>typeof value==='string'&&codes.includes(value));
  // TUS wraps the HTTP response rather than exposing statusCode.
  const response=value.originalResponse as {getStatus?:()=>number}|undefined;
  try {if(!status&&typeof response?.getStatus==='function')status=response.getStatus();}catch{}
  const validStatus=Number.isInteger(status)&&status>=100&&status<=599?status:null;
  return {at:new Date().toISOString(),stage,outcome:error?'error':'ok',status:validStatus,
    kind:!error?'ok':validStatus?'http':value.name==='AbortError'||value.name==='TimeoutError'?'timeout':'network-or-client',
    ...(typeof assetId==='string'&&/^[a-f0-9-]{36}$/i.test(assetId)?{assetId}:{}),
    ...(typeof code==='string'?{code}:{}),
  };
}

export function formatUploadDiagnostics(row:{id:string;invoiceFiles?:File[];invoiceDiagnostics?:UploadDiagnostic[]}) {
  return JSON.stringify({version:1,reference:row.id,
    online:typeof navigator==='undefined'?null:navigator.onLine,
    files:row.invoiceFiles?.map(file=>({bytes:file.size,type:['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type)?file.type:'other'})),
    events:row.invoiceDiagnostics||[],
    note:row.invoiceDiagnostics?.length?'No invoice contents or credentials included.':'No diagnostic events retained. Retry once on the updated app.',
  },null,2);
}
