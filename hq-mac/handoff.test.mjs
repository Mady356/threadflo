import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync,symlinkSync,chmodSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {parse,clone,reference,gate,fingerprint} from './handoff.mjs';
test('founder routing is explicit, no self review or hidden third stage',()=>{
 const id=randomUUID(),brief={id,provider:'codex',component:'x'};
 assert.equal(parse({...brief,instructions:'build\nHQ V2: review with cursor'}),null);
 for(const instructions of ['HQ V2: review with codex\ntask','HQ V2: review with cursor','HQ V2: run more\ntask','HQ V2: review draft ../bad\nrequest'])
  assert.throws(()=>parse({...brief,instructions}));
 assert.throws(()=>parse({...brief,provider:'cursor',instructions:'HQ V2: draft\nwrite'}));
});
test('gates require both verified and enabled and explicit opt-in',()=>{
 const plan={builder:'codex',reviewer:'cursor'};
 assert.throws(()=>gate(plan,['codex','cursor'],{},false));
 assert.throws(()=>gate(plan,['codex','cursor'],{codex:{status:'Passed'},cursor:{status:'Blocked'}},true));
 assert.throws(()=>gate(plan,['codex'],{codex:{status:'Passed'}},true));
});