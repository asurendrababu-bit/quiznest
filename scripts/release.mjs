export function validateRelease(value){
 if(!value||typeof value!=='object')throw Error('Release metadata must be an object.');
 const match=/^(\d+\.\d+\.\d+)-([1-9]\d*)$/.exec(value.version||'');
 if(!match||!Number.isSafeInteger(value.buildNumber)||value.buildNumber<1015||Number(match[2])!==value.buildNumber)throw Error('Invalid release version/build number.');
 if(typeof value.buildAt!=='string'||!Number.isFinite(Date.parse(value.buildAt))||!value.buildAt.endsWith('Z'))throw Error('Release buildAt must be a UTC timestamp.');
 if(value.sourceCommit!==undefined&&!/^[a-f0-9]{40}$/.test(value.sourceCommit))throw Error('Invalid release source commit.');
 if(value.ciRunId!==undefined&&!/^[1-9]\d*$/.test(String(value.ciRunId)))throw Error('Invalid CI run ID.');
 if(value.ciRunNumber!==undefined&&(!Number.isSafeInteger(value.ciRunNumber)||value.ciRunNumber<1))throw Error('Invalid CI run number.');
 return {version:value.version,buildNumber:value.buildNumber,buildAt:value.buildAt,...(value.sourceCommit?{sourceCommit:value.sourceCommit}:{}),...(value.ciRunId?{ciRunId:String(value.ciRunId),ciRunNumber:value.ciRunNumber}:{})};
}
export function ciRelease(baseline,base,env){
 if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_WORKFLOW!=='QuizNest checks')throw Error('Only the QuizNest checks CI workflow may allocate a build number.');
 const run=Number(env.GITHUB_RUN_NUMBER);
 if(!Number.isSafeInteger(run)||run<=baseline.ciBaselineRun||!Number.isSafeInteger(baseline.ciBaselineRun)||baseline.ciBaselineBuild!==1015)throw Error('Invalid CI numbering baseline/run.');
 const buildNumber=baseline.ciBaselineBuild+run-baseline.ciBaselineRun;
 if(!/^\d+\.\d+\.\d+$/.test(base))throw Error('Invalid package semantic version.');
 if(!env.GITHUB_SHA||!env.GITHUB_RUN_ID||!env.CI_BUILD_AT)throw Error('CI commit, run ID and original run timestamp are required.');
 return validateRelease({version:`${base}-${buildNumber}`,buildNumber,buildAt:new Date(env.CI_BUILD_AT).toISOString(),sourceCommit:env.GITHUB_SHA,ciRunId:env.GITHUB_RUN_ID,ciRunNumber:run});
}

export function verifyCiRelease(value,baseline,base,sha,runId){
 const release=validateRelease(value);
 if(release.sourceCommit!==sha||release.ciRunId!==String(runId)||!Number.isSafeInteger(release.ciRunNumber)||release.ciRunNumber<=baseline.ciBaselineRun)throw Error('CI release provenance does not match the tested run/commit.');
 const expected=baseline.ciBaselineBuild+release.ciRunNumber-baseline.ciBaselineRun;
 if(release.buildNumber!==expected||release.version!==`${base}-${expected}`)throw Error('CI release numbering does not match its run.');
 return release;
}
