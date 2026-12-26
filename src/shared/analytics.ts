export type AnalyticsFilters={from:string;to:string;subjectId:string;qbankId:string;studentIds:string;attempts:'latest'|'first'|'all';bucket:'day'|'week'|'month'};
export type Accuracy={correct:number;total:number;accuracy:number;attempts:number};
export type AnalyticsData={
 filters:AnalyticsFilters;
 options:{subjects:{id:string;name:string}[];qbanks:{id:string;name:string}[];students:{id:string;name:string;employeeId:string|null}[]};
 summary:{completedAttempts:number;includedAttempts:number;learners:number;correct:number;total:number;accuracy:number|null;unmappedQuestions:number};
 trend:{period:string;subjectId:string;subjectName:string;score:number;attempts:number;correct:number;total:number}[];
 results:{id:string;userId:string;name:string;employeeId:string|null;qbankId:string;qbankName:string;completedAt:string;status:string;correct:number;total:number;score:number;subjects:{id:string;name:string}[]}[];
 topics:(Accuracy&{id:string;subjectId:string;subjectName:string;topic:string})[];
 learners:{id:string;name:string;employeeId:string|null;cells:Record<string,Accuracy&{lastAttemptId:string}>}[];
 generatedAt:string;
};
