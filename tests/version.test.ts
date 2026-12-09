import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {nextReleaseBuildNumber} from '../scripts/next-release-build.mjs';
test('published release numbers progress from 1005 to 1006 across both image repositories',()=>{
 const app=['1.0.0-1004','1.0.0-1001','latest'],migration=['1.0.0-1003'];
 assert.equal(nextReleaseBuildNumber(app,migration),1005);
 // A partial push reserves its number even when the other image was not published.
 app.push('1.0.0-1005');assert.equal(nextReleaseBuildNumber(app,migration),1006);
 migration.push('1.1.0-1006');assert.equal(nextReleaseBuildNumber(app,migration),1007);
});
test('first corrected release starts at 1001 and ignores legacy run IDs and commit tags',()=>{
 assert.equal(nextReleaseBuildNumber([],[]),1001);
 assert.equal(nextReleaseBuildNumber(['1.0.0-4832652043301','9221d20','sha-9755c5b','latest','1.0.0-abc123','1.0.0-01005'],[]),1001);
 assert.equal(nextReleaseBuildNumber(['1.0.0-4832652043301','1.0.0-1005'],['2.0.0-1004']),1006);
});
test('registry input failures cannot silently reset the release sequence',()=>{
 for(const input of [null,{},'[]',[null],['1.0.0-1005',1006]])assert.throws(()=>nextReleaseBuildNumber(input));
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiznest-release-'));
 try{
  const script=path.resolve('scripts/next-release-build.mjs');
  fs.writeFileSync(path.join(directory,'tags.json'),'not JSON');
  assert.throws(()=>execFileSync(process.execPath,[script,'tags.json'],{cwd:directory,stdio:'pipe'}));
  assert.throws(()=>execFileSync(process.execPath,[script,'missing.json'],{cwd:directory,stdio:'pipe'}));
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('registry-allocated release numbers stamp the same UI and API version',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiznest-published-version-'));
 try{
  fs.writeFileSync(path.join(directory,'package.json'),JSON.stringify({version:'1.0.0'}));
  const published=['1.0.0-1004'];
  for(const expected of ['1.0.0-1005','1.0.0-1006']){
   execFileSync(process.execPath,[path.resolve('scripts/version.mjs'),String(nextReleaseBuildNumber(published,[]))],{cwd:directory});
   const ui=JSON.parse(fs.readFileSync(path.join(directory,'.build/ui.json'),'utf8')),api=JSON.parse(fs.readFileSync(path.join(directory,'.build/api.json'),'utf8'));
   assert.equal(ui.version,expected);assert.equal(api.version,expected);assert.equal(api.buildNumber,Number(expected.split('-')[1]));assert.equal(ui.buildAt,api.buildAt);assert.equal(new Date(api.buildAt).toISOString(),api.buildAt);
   published.push(expected);
  }
  assert.throws(()=>execFileSync(process.execPath,[path.resolve('scripts/version.mjs'),'9221d20'],{cwd:directory,stdio:'pipe'}));
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('build metadata starts at 1001, increments, and agrees across components',()=>{const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quiznest-version-'));try{fs.writeFileSync(path.join(directory,'package.json'),JSON.stringify({version:'1.0.0'}));const script=path.resolve('scripts/version.mjs');execFileSync(process.execPath,[script],{cwd:directory});let ui=JSON.parse(fs.readFileSync(path.join(directory,'.build/ui.json'),'utf8'));const api=JSON.parse(fs.readFileSync(path.join(directory,'.build/api.json'),'utf8'));assert.equal(ui.version,'1.0.0-1001');assert.equal(api.version,ui.version);assert.equal(ui.buildAt,api.buildAt);assert.equal(new Date(ui.buildAt).toISOString(),ui.buildAt);execFileSync(process.execPath,[script],{cwd:directory});ui=JSON.parse(fs.readFileSync(path.join(directory,'.build/ui.json'),'utf8'));assert.equal(ui.version,'1.0.0-1002');assert.throws(()=>execFileSync(process.execPath,[script,'1001'],{cwd:directory,stdio:'pipe'}));}finally{fs.rmSync(directory,{recursive:true,force:true});}});
