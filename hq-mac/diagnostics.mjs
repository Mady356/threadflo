// CLI output may include user data. Return only fixed labels and numeric codes.
export function classify(detail,code){
 const text=String(detail).slice(-16384);
 for(const [pattern,label] of [
  [/workspace trust|trust (this|the) (folder|workspace)|--trust\b|untrusted workspace/i,'Workspace trust required'],
  [/unauthorized|unauthenticated|invalid api key|login required|not logged|please log in|\b401\b/i,'Check CLI login'],
  [/auth(?:entication)? (?:method|type)|re-authenticate|sign in with google|login with google/i,'Check CLI login'],
  // A subscription out of tokens (exhaustion.mjs has each CLI's exact text).
  [/you(?:'|\u2019)?ve hit your (?:usage |session |weekly |5-hour )?limit|usage limit reached|usage_limit_reached|QUOTA_EXHAUSTED|exhausted your daily quota|quota will reset after/i,'Out of tokens'],
  [/payment required|billing|credit balance|usage limit|out of credits|rate limit|\b(402|429)\b/i,'Check usage limits'],
  [/certificate|tls handshake|ssl error|self.signed|unable to verify the first/i,'TLS connection failed'],
  [/ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONN|network error|connection failed|fetch failed|unable to fetch|socket hang up/i,'Network or account lookup failed'],
  [/unknown option|unrecognized (argument|option)|invalid option|unexpected argument/i,'Unsupported CLI option'],
  [/sandbox/i,'Sandbox error'],
  [/forbidden|access denied|permission denied|\b403\b/i,'Access denied'],
  [/model (is )?(unavailable|not found)|no models available/i,'Model unavailable']
 ])if(pattern.test(text))return label;
 return Number.isInteger(code)&&code>0&&code<256?'CLI exited with code '+code:'CLI failed';
}
export function modelAccess(result){
 if(result.error?.code==='ETIMEDOUT')return 'Cursor model lookup timed out';
 if(result.error)return 'Cursor model lookup failed';
 if(result.status!==0)return classify(result.stderr+' '+result.stdout,result.status);
 const output=String(result.stdout||'').replace(/\x1b\[[0-9;]*m/g,'').trim();
 if(!output)return 'Empty model list';
 if(/^(error[: ]|failed to|unable to|no models|not logged|unauthorized)/im.test(output))return classify(output);
 return '';
}
export function safeReason(value){
 if(typeof value!=='string')return 'CLI failed';
 if(['Workspace trust required','Check CLI login','Out of tokens','Free-tier limit reached','Add a cloud model key first','Check usage limits','TLS connection failed','Network or account lookup failed','Unsupported CLI option','Sandbox error','Access denied','Model unavailable','CLI failed','CLI start failed','CLI stopped','CLI response too large','CLI timeout (120 s)','CLI timeout (300 s)','Model did not load','Invalid response format','Empty response'].includes(value))return value;
 return /^CLI exited with code [0-9]{1,3}$/.test(value)?value:'CLI failed';
}
