import fs from 'node:fs';
import {verifyCiRelease} from './release.mjs';
const [file,sha,runId]=process.argv.slice(2);
const release=verifyCiRelease(JSON.parse(fs.readFileSync(file,'utf8')),JSON.parse(fs.readFileSync('release.json','utf8')),JSON.parse(fs.readFileSync('package.json','utf8')).version,sha,runId);
console.log(release.version);
