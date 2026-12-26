import fs from 'node:fs';
import {ciRelease,validateRelease} from './release.mjs';
fs.mkdirSync('.local',{recursive:true});fs.mkdirSync('.build',{recursive:true});
const lock=fs.openSync('.local/build.lock','wx');
try{
 if(process.argv.length>2)throw Error('Build-number overrides are retired. Only GitHub CI allocates numbers.');
 const baseline=JSON.parse(fs.readFileSync('release.json','utf8')),base=JSON.parse(fs.readFileSync('package.json','utf8')).version;
 let release;
 if(process.env.GITHUB_ACTIONS==='true')release=ciRelease(baseline,base,process.env);
 else{
  const file=process.env.RELEASE_METADATA_FILE||['.build/release.json','.build/api.json','release.json'].find(p=>fs.existsSync(p));
  release=validateRelease(JSON.parse(fs.readFileSync(file,'utf8')));
  if(release.version.slice(0,release.version.lastIndexOf('-'))!==base)throw Error('The release semantic version does not match package.json. Obtain its CI metadata first.');
 }
 fs.writeFileSync('.build/release.json',JSON.stringify(release,null,2));
 for(const component of ['ui','api'])fs.writeFileSync(`.build/${component}.json`,JSON.stringify({...release,component:`quiznest-${component}`},null,2));
 console.log(`${process.env.GITHUB_ACTIONS==='true'?'CI assigned':'Reusing'} QuizNest ${release.version} (${release.buildAt})`);
}finally{fs.closeSync(lock);fs.unlinkSync('.local/build.lock');}
