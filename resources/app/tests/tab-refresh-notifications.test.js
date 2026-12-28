const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
function extract(text,a,b){return text.slice(text.indexOf(a),text.indexOf(b,text.indexOf(a)));}
test('independent refresh interval and target, same URL and partition',()=>{
  let now=1000; const counts=[0,0,0]; const tabs=counts.map((_,i)=>({id:String(i),url:'https://same.test',partition:'same',webview:{reload(){counts[i]++;}}}));
  const state={tabs,activeTabId:'0'}; const ctx=vm.createContext({state,Date:{now:()=>now},autoRefreshTargetTabId:'0',getActiveTab:()=>tabs.find(t=>t.id===state.activeTabId),els:{btnAutoRefresh:{classList:{toggle(){}}},autoRefreshBadge:{classList:{add(){},remove(){}}},arStatusText:{}},hideAutoRefreshPopover(){ctx.autoRefreshTargetTabId=null;},renderTabs(){},showToast(){}});
  vm.runInContext(extract(source,'function setActiveTabAutoRefresh(', 'async function toggleCertPopover('),ctx);
  assert.equal(ctx.setActiveTabAutoRefresh(1),true);
  state.activeTabId='1';ctx.autoRefreshTargetTabId='1';assert.equal(ctx.setActiveTabAutoRefresh(120),true);
  ctx.autoRefreshTargetTabId='0';assert.equal(ctx.setActiveTabAutoRefresh(0),false);
  now+=60000;ctx.tickEnabledTabAutoRefresh();assert.deepEqual(counts,[1,0,0]);
  now+=7190000; tabs[1].isLoading=true;ctx.tickEnabledTabAutoRefresh();assert.deepEqual(counts,[2,0,0]);
  tabs[1].isLoading=false;now+=10000;ctx.tickEnabledTabAutoRefresh();assert.deepEqual(counts,[2,1,0]);
  state.activeTabId='0';ctx.autoRefreshTargetTabId='0';ctx.setActiveTabAutoRefresh(0);assert.equal(tabs[0].autoRefreshMin,0);assert.equal(tabs[1].autoRefreshMin,120);assert.equal(tabs[2].autoRefreshMin,undefined);
  assert.match(source,/setInterval\(tickEnabledTabAutoRefresh, 1000\)/);
});
test('update discovery coalesces, deduplicates, preserves pending patch on network failure',async()=>{
  let calls=0,toasts=0;const list=[];let result={ok:true,hasUpdate:true,remoteVersion:'1.0.3.10'};const ctx=vm.createContext({state:{isIncognito:false},api:{async checkTeamPatch(){calls++;if(result instanceof Error)throw result;return result;}},availableProgramPatch:null,programPatchPending:null,lastProgramPatchCheckAt:0,window:{},Date,loadOrbitNotifications:()=>list,addOrbitNotification(n){if(!list.some(x=>x.dedupKey===n.dedupKey))list.push(n);},updateNotifBadge(){},showToast(){toasts++;}});
  vm.runInContext(extract(source,'async function checkProgramUpdate(', 'function renderNotificationsPopover('),ctx);
  await Promise.all([ctx.checkProgramUpdate({force:true}),ctx.checkProgramUpdate({force:true})]);assert.equal(calls,1);assert.equal(list.length,1);assert.equal(toasts,1);
  await ctx.checkProgramUpdate({force:true});assert.equal(list.length,1);assert.equal(toasts,1);
  result=new Error('offline');assert.equal((await ctx.checkProgramUpdate({force:true})).ok,false);assert.equal(ctx.availableProgramPatch.remoteVersion,'1.0.3.10');
  result={ok:true,hasUpdate:false};await ctx.checkProgramUpdate({force:true});assert.equal(ctx.availableProgramPatch,null);
});
test('team requests retry only read-only timeouts and report readable error',async()=>{
  let calls=0;const ctx=vm.createContext({normalizeTeamServerUrl:x=>x,AbortController,setTimeout,clearTimeout,fetch:async()=>{calls++;const e=new Error('aborted');e.name='AbortError';throw e;}});
  vm.runInContext(extract(main,'async function teamApiFetch(', 'function buildTeamStatusPayload('),ctx);
  await assert.rejects(ctx.teamApiFetch('https://example.test','/api/admin/devices'),/https:\/\/example.test/);assert.equal(calls,2);
  calls=0;await assert.rejects(ctx.teamApiFetch('https://example.test','/mutate',{method:'POST'}),/https:\/\/example.test/);assert.equal(calls,1);
});
