import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateMonitorEvents} from '../src/server/monitoring.js';
const start=Date.parse('2026-12-09T12:00:00Z'),end=start+60000;
const event={id:'12345678-1234-1234-1234-123456789abc',kind:'visibility_visible',observedAt:new Date(start+1000).toISOString(),hidden:false,fullscreen:false,offscreenMs:1000};
test('monitoring accepts a bounded observation and tolerates clock rounding at deadline',()=>{
 assert.equal(validateMonitorEvents([event],start,end)[0].offscreenMs,1000);
 assert.equal(validateMonitorEvents([{...event,observedAt:new Date(end+500).toISOString()}],start,end)[0].observedAt,new Date(end).toISOString());
});
test('monitoring rejects invalid batches, IDs, timestamps, states and durations',()=>{
 for(const value of [[],null,Array(51).fill(event),[{...event,id:'bad'}],[{...event,kind:'fail_student'}],[{...event,hidden:'yes'}],[{...event,observedAt:new Date(start-1).toISOString()}],[{...event,observedAt:new Date(end+3000).toISOString()}],[{...event,offscreenMs:-1}],[{...event,offscreenMs:60001}]])assert.throws(()=>validateMonitorEvents(value,start,end));
});
test('monitoring accepts the proctoring event kinds',()=>{
 for(const kind of ['leaving_hidden','focus_lost','focus_returned','split_screen','second_screen','copy_blocked','paste_blocked','menu_blocked','print_blocked','shortcut_blocked'])assert.equal(validateMonitorEvents([{...event,kind}],start,end)[0].kind,kind);
});
