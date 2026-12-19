// CLI accounting is partial. No provider balance, invoice or billing inference.
export function usageReport(ledger){
 let usd=0,priced=0,input=0,output=0,tokens=0;
 for(const {usage:u} of ledger){
  if(Number.isFinite(u?.usd)&&u.usd>=0){usd+=u.usd;priced++}
  if([u?.input,u?.output].every(n=>Number.isSafeInteger(n)&&n>=0)){input+=u.input;output+=u.output;tokens++}
 }
 return ['Estimated compute value · '+(priced?'$'+usd.toFixed(4):'unavailable')+' · '+priced+'/'+ledger.length+' starts priced',
  'Reported tokens · '+(tokens?input+' in / '+output+' out':'unavailable')+' · '+tokens+'/'+ledger.length+' starts reporting',
  'Subscription allowance used · unknown. Additional charges · unverified. Check provider usage records.'].join('\n');
}
