import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

// Retired run-ID-based builds have ten or more digits. Keep their images for
// rollback, but exclude those legacy tags from the human-readable sequence.
const legacyBuildMinimum=1_000_000_000;
export function nextReleaseBuildNumber(...repositories){
 let previous=1000;
 for(const tags of repositories){
  if(!Array.isArray(tags)||tags.some(tag=>typeof tag!=='string'))throw Error('Registry tags must be a JSON array of strings.');
  for(const tag of tags){
   const match=/^\d+\.\d+\.\d+-([1-9]\d*)$/.exec(tag);
   if(!match)continue;
   const number=Number(match[1]);
   if(Number.isSafeInteger(number)&&number>=1001&&number<legacyBuildMinimum)previous=Math.max(previous,number);
  }
 }
 if(previous+1>=legacyBuildMinimum)throw Error('Release sequence has reached the reserved legacy range.');
 return previous+1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length<3)throw Error('Provide registry tag JSON files; do not reset the sequence when a registry query fails.');
 console.log(nextReleaseBuildNumber(...process.argv.slice(2).map(file=>JSON.parse(fs.readFileSync(file,'utf8')))));
}
