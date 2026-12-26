import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ciRelease,validateRelease,verifyCiRelease} from '../scripts/release.mjs';
const baseline=JSON.parse(fs.readFileSync('release.json','utf8'));
const env={GITHUB_ACTIONS:'true',GITHUB_WORKFLOW:'QuizNest checks',GITHUB_RUN_NUMBER:'58',GITHUB_RUN_ID:'12345',GITHUB_SHA:'a'.repeat(40),CI_BUILD_AT:'2026-12-26T18:00:00Z'};

test('only CI allocates: run 58 gets 1016, run 59 gets 1017 and retries reuse the number/time',()=>{
 const first=ciRelease(baseline,'1.0.0',env);assert.equal(first.version,'1.0.0-1016');assert.deepEqual(ciRelease(baseline,'1.0.0',{...env,GITHUB_RUN_ATTEMPT:'2'}),first);
 assert.equal(first.buildAt,'2026-12-26T18:00:00.000Z');assert.equal(new Date(first.buildAt).toISOString(),first.buildAt);
 assert.equal(ciRelease(baseline,'1.0.0',{...env,GITHUB_RUN_NUMBER:'59'}).version,'1.0.0-1017');assert.equal(ciRelease(baseline,'1.1.0',{...env,GITHUB_RUN_NUMBER:'60'}).version,'1.1.0-1018');
 for(const bad of [{GITHUB_ACTIONS:''},{GITHUB_WORKFLOW:'Deploy QuizNest to Azure'},{GITHUB_RUN_NUMBER:'57'},{GITHUB_RUN_NUMBER:'NaN'},{GITHUB_SHA:''},{CI_BUILD_AT:''},{GITHUB_RUN_ID:''}])assert.throws(()=>ciRelease(baseline,'1.0.0',{...env,...bad}));
});

test('metadata rejects inconsistent versions, non-UTC timestamps and malformed provenance',()=>{
 for(const bad of [{buildNumber:1004},{version:'1.0.0-1016'},{buildAt:'yesterday'},{buildAt:'2026-12-26T10:00:00+01:00'},{sourceCommit:'other'},{ciRunId:'bad'},{ciRunNumber:NaN}])assert.throws(()=>validateRelease({...baseline,...bad}));
 assert.equal(validateRelease(baseline).version,'1.0.0-1015');
});

test('deployment requires metadata from the exact tested CI run, SHA and assigned number',()=>{
 const release=ciRelease(baseline,'1.0.0',env);assert.deepEqual(verifyCiRelease(release,baseline,'1.0.0',env.GITHUB_SHA,env.GITHUB_RUN_ID),release);
 for(const change of [{sourceCommit:'b'.repeat(40)},{ciRunId:'999'},{ciRunNumber:59},{buildNumber:1017,version:'1.0.0-1017'}])assert.throws(()=>verifyCiRelease({...release,...change},baseline,'1.0.0',env.GITHUB_SHA,env.GITHUB_RUN_ID));
 assert.throws(()=>verifyCiRelease(release,baseline,'1.1.0',env.GITHUB_SHA,env.GITHUB_RUN_ID));
});

function workspace(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'quiznest-version-'));fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({version:'1.0.0'}));fs.writeFileSync(path.join(dir,'release.json'),JSON.stringify(baseline));return dir;}
const script=path.resolve('scripts/version.mjs');
const localEnv={...process.env,GITHUB_ACTIONS:'',RELEASE_METADATA_FILE:'',BUILD_NUMBER:'9999'};
test('repeated local stamps stay on 1015 and preserve UTC buildAt; old counters cannot increment it',()=>{
 const dir=workspace();try{
  fs.mkdirSync(path.join(dir,'.local'));fs.writeFileSync(path.join(dir,'.local/build-number'),'9000');
  for(let i=0;i<2;i++)execFileSync(process.execPath,[script],{cwd:dir,env:localEnv,stdio:'pipe'});
  const api=JSON.parse(fs.readFileSync(path.join(dir,'.build/api.json'),'utf8')),ui=JSON.parse(fs.readFileSync(path.join(dir,'.build/ui.json'),'utf8'));
  assert.equal(api.version,'1.0.0-1015');assert.equal(api.buildAt,baseline.buildAt);assert.equal(ui.version,api.version);assert.equal(ui.buildAt,api.buildAt);assert.equal(fs.readFileSync(path.join(dir,'.local/build-number'),'utf8'),'9000');
  assert.throws(()=>execFileSync(process.execPath,[script,'1016'],{cwd:dir,env:localEnv,stdio:'pipe'}));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('CI stamps and imported local metadata share the exact assigned release without new allocation',()=>{
 const dir=workspace();try{
  execFileSync(process.execPath,[script],{cwd:dir,env:{...process.env,...env},stdio:'pipe'});
  const expected=JSON.parse(fs.readFileSync(path.join(dir,'.build/release.json'),'utf8'));assert.equal(expected.version,'1.0.0-1016');
  execFileSync(process.execPath,[script],{cwd:dir,env:localEnv,stdio:'pipe'});assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'.build/release.json'),'utf8')),expected);
  fs.writeFileSync(path.join(dir,'import.json'),JSON.stringify(expected));execFileSync(process.execPath,[script],{cwd:dir,env:{...localEnv,RELEASE_METADATA_FILE:'import.json'},stdio:'pipe'});assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'.build/release.json'),'utf8')),expected);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
