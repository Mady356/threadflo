// This module only checks Claude Code status metadata. Claude handles sign-in.
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {lstatSync} from 'node:fs';
export const profile=join(homedir(),'.claude-threadflo-hq');
export function environment(provider,clean) {
 return provider==='claude'?{...clean,CLAUDE_CONFIG_DIR:profile}:clean;
}
export function profileSafe(){
 try{
  const s=lstatSync(profile);
  return s.isDirectory() && s.uid===process.getuid() && !(s.mode & 0o077);
 }catch{return false}
}
export function loginIssue(raw){
 let auth;
 try{auth=JSON.parse(raw)}catch{return 'Claude status unreadable. Run setup.sh again.'}
 if(typeof auth?.configDirectory!=='string'||resolve(auth.configDirectory)!==profile)
  return 'Cannot confirm the separate HQ profile. Update Claude Code and rerun setup.sh.';
 if(auth.loggedIn!==true)return 'Sign in to the HQ Claude profile using setup.sh.';
 if(auth.apiProvider==='bedrock')return 'Bedrock blocked. Use the HQ subscription profile.';
 if(auth.authMethod==='api_key'||auth.authMethod==='api_key_helper')
  return 'API key blocked. Use the Claude subscription login in setup.sh.';
 if(auth.authMethod!=='claude.ai'||auth.apiProvider!=='firstParty')
  return 'Claude provider or login type unconfirmed. Direct subscription login required.';
 return '';
}
