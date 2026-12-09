import fs from 'node:fs';
fs.mkdirSync('.local',{recursive:true});fs.mkdirSync('.build',{recursive:true});
const lock=fs.openSync('.local/build.lock','wx');
try {
 const supplied=process.argv[2]||process.env.BUILD_NUMBER;
 const previous=fs.existsSync('.local/build-number')?Number(fs.readFileSync('.local/build-number','utf8')):1000;
 const number=supplied?Number(supplied):previous+1;
 if(!Number.isSafeInteger(number)||number<1001||number<=previous)throw Error('Build number must be >=1001 and greater than the previous build.');
 const base=JSON.parse(fs.readFileSync('package.json','utf8')).version;
 if(!/^\d+\.\d+\.\d+$/.test(base))throw Error('Package version must be major.minor.patch');
 const release={version:`${base}-${number}`,buildNumber:number,buildAt:new Date().toISOString()};
 for(const component of ['ui','api'])fs.writeFileSync(`.build/${component}.json`,JSON.stringify({...release,component:`quiznest-${component}`},null,2));
 fs.writeFileSync('.local/build-number',String(number));console.log(`Allocated QuizNest ${release.version} (${release.buildAt})`);
} finally {fs.closeSync(lock);fs.unlinkSync('.local/build.lock');}
