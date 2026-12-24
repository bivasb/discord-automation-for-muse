import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {environment,Element,Textarea,discordRow} from './dom-harness.mjs';
import {initialState} from '../extension/core.mjs';

const sourceUrl = 'https://discord.com/channels/123/456';
const targetUrl = 'https://muse.ai/thread/example';
const idAt = (at, seq = 0) => (((BigInt(at) - 1420070400000n) << 22n) + BigInt(seq)).toString();
const [workerCode, coreCode] = await Promise.all([
  readFile(new URL('../extension/background.js', import.meta.url),'utf8'),
  readFile(new URL('../extension/core.mjs', import.meta.url),'utf8')
]);

async function harness(seed = null) {
  const storage = seed ? structuredClone(seed) : {};
  const messages = [];
  const scripts = new Map();
  const tabs = new Map([[1,{id:1,url:sourceUrl}],[2,{id:2,url:targetUrl}],[3,{id:3,url:'https://muse.ai/thread/other'}]]);
  const listeners = {};
  const receivers = new Map();
  let delivery = async () => ({status:'submitted', note:'Mock UI acknowledgment'});
  let baseline = [];
  let failNextSave = false;
  const event = name => ({addListener: fn => { listeners[name] = fn; }});
  const chrome = {
    runtime: {
      id:'test-extension', getURL:path => `chrome-extension://test-extension/${path}`,
      onMessage:event('message'), onInstalled:event('installed'), onStartup:event('startup')
    },
    storage:{local:{
      get:async key => ({[key]:structuredClone(storage[key])}),
      set:async value => {
        if (failNextSave) { failNextSave = false; throw new Error('Storage quota exceeded'); }
        Object.assign(storage,structuredClone(value));
      },
      setAccessLevel:async () => {}
    }},
    permissions:{contains:async () => true},
    scripting:{
      getRegisteredContentScripts:async ({ids}) => ids.filter(id => scripts.has(id)).map(id => scripts.get(id)),
      registerContentScripts:async entries => { for (const script of entries) scripts.set(script.id,script); },
      unregisterContentScripts:async ({ids}) => { for (const id of ids) scripts.delete(id); },
      executeScript:async () => []
    },
    tabs:{
      get:async id => { if (!tabs.has(id)) throw new Error('Tab closed'); return {...tabs.get(id)}; },
      sendMessage:async (tabId,message) => {
        messages.push({tabId,...structuredClone(message)});
        if (!tabs.has(tabId)) throw new Error('Tab closed');
        if (receivers.has(tabId)) return new Promise(resolve=>receivers.get(tabId)(message,{},resolve));
        if (message.type === 'SOURCE_BASELINE') return {ids:baseline,version:'0.3.0'};
        if (['SOURCE_PING','TARGET_PING','SOURCE_APPLY'].includes(message.type)) return {version:'0.3.0'};
        if (message.type === 'TARGET_INSPECT') return {ok:true, diagnostic:{composerFound:true, composerEmpty:true, sendFound:true, sendEnabled:true, busy:false, url:targetUrl, note:'Muse message box and Send button are ready.'}};
        if (message.type === 'DELIVER') return delivery(message);
        return {ok:true};
      }
    },
    alarms:{onAlarm:event('alarm'), create:async () => {}}
  };
  const context = vm.createContext({chrome, crypto:webcrypto, URL, setTimeout:(fn,ms)=>{const timer=setTimeout(fn,ms);if(ms>=2000)timer.unref();return timer;}, clearTimeout, structuredClone, console});
  const core = new vm.SourceTextModule(coreCode,{context});
  const worker = new vm.SourceTextModule(workerCode,{context});
  await worker.link(() => core); await worker.evaluate();
  const ui = {id:chrome.runtime.id,url:chrome.runtime.getURL('ui/popup.html')};
  const source = {id:chrome.runtime.id,url:sourceUrl,frameId:0,tab:{id:1}};
  async function request(message,sender=ui) {
    return new Promise(resolve => listeners.message(sender===source?{version:'0.3.0',...message}:message,sender,resolve));
  }
  async function command(message,sender=ui) {
    const result = await request(message,sender); assert.equal(result.ok,true,result.error); return result;
  }
  const state = async () => (await command({type:'GET_STATE'})).state;
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve,15));
    return state();
  };
  async function connect() {
    await command({type:'CONNECT',role:'source',tabId:1,url:sourceUrl});
    await command({type:'CONNECT',role:'target',tabId:2,url:targetUrl});
  }
  async function mode(value) {
    await command({type:'SET_CONFIG',mode:value,includeMetadata:false,inputSelector:'',sendSelector:''});
  }
  async function capture(text='Test message', seq=0) {
    const current=await state();
    const now=Date.now();
    const message={type:'CAPTURE',id:idAt(now,seq),text,author:'Test',epoch:current.session.epoch};
    const result=await command(message,source);
    await settle();
    return {result:result.result,id:message.id};
  }
  return {storage,messages,scripts,tabs,listeners,receivers,ui,source,request,command,state,settle,connect,mode,capture,
    setDelivery:fn=>{delivery=fn;},setBaseline:ids=>{baseline=ids;},failNextSave:()=>{failNextSave=true;}};
}

test('worker only accepts connection changes from its extension UI', async () => {
  const h=await harness();
  const result=await h.request({type:'CONNECT',role:'source',tabId:1,url:sourceUrl},h.source);
  assert.equal(result.ok,false); assert.match(result.error,/extension controls/);
});
test('worker binds two exact tabs and registers scripts for their sites', async () => {
  const h=await harness(); await h.connect(); const s=await h.state();
  assert.equal(s.config.enabled,false); assert.equal(s.config.source.url,sourceUrl); assert.equal(s.config.target.url,targetUrl);
  assert.equal(h.scripts.get('mdc-source').matches[0],'https://discord.com/*');
  assert.equal(h.scripts.get('mdc-target').matches[0],'https://muse.ai/*');
});
test('worker saves queue-only captures before any delivery attempt', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); const {result,id}=await h.capture();
  assert.equal(result.accepted,true); assert.equal(h.storage.museDiscordComms.queue[0].id,id);
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,0);
});
test('a failed storage write does not mark an unsaved post as a duplicate', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); const s=await h.state();
  const payload={type:'CAPTURE',id:idAt(Date.now()),text:'Must survive quota failure',author:'Test',epoch:s.session.epoch};
  h.failNextSave(); const failed=await h.request(payload,h.source);
  assert.equal(failed.ok,false); assert.match(failed.error,/quota/);
  assert.equal((await h.state()).queue.length,0);
  const retry=await h.command(payload,h.source); assert.equal(retry.result.accepted,true);
  assert.equal(h.storage.museDiscordComms.queue[0].text,payload.text);
});
test('worker rejects captures from another tab or another channel', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); const s=await h.state();
  const message={type:'CAPTURE',id:idAt(Date.now()),text:'Wrong source',epoch:s.session.epoch};
  const tab=await h.request(message,{...h.source,tab:{id:3}});
  const route=await h.request(message,{...h.source,url:'https://discord.com/channels/123/999'});
  assert.equal(tab.ok,false); assert.equal(route.ok,false); assert.equal((await h.state()).queue.length,0);
});
test('worker delivers only after the message is persisted as dispatching', async () => {
  const h=await harness(); await h.connect(); await h.mode('send'); await h.command({type:'START'});
  h.setDelivery(async message => {
    assert.equal(h.storage.museDiscordComms.queue[0].status,'dispatching');
    assert.equal(message.text,'Text forwarded unchanged'); assert.equal(message.target.url,targetUrl);
    return {status:'submitted'};
  });
  await h.capture('Text forwarded unchanged');
  assert.equal((await h.state()).queue[0].status,'submitted');
});
test('a blocked composer keeps a pending queue item for a later attempt', async () => {
  const h=await harness(); await h.connect(); await h.mode('send'); await h.command({type:'START'});
  h.setDelivery(async()=>({status:'blocked',note:'The Muse composer already contains a draft.'}));
  await h.capture(); const s=await h.state();
  assert.equal(s.queue[0].status,'pending'); assert.match(s.queue[0].note,/draft/);
  const reply=await h.command({type:'DELIVER_NEXT',mode:'send'});
  assert.equal(reply.outcome.status,'pending'); assert.match(reply.outcome.note,/draft/);
});
test('changing the destination page prevents any delivery call', async () => {
  const h=await harness(); await h.connect(); await h.mode('send'); await h.command({type:'START'});
  h.tabs.get(2).url='https://muse.ai/thread/other'; await h.capture();
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,0);
  assert.match((await h.state()).queue[0].note,/another page/);
});
test('missing, discarded, and frozen target tabs do not receive messages', async () => {
  for (const condition of ['discarded','frozen','missing']) {
    const h=await harness(); await h.connect(); await h.mode('send'); await h.command({type:'START'});
    if(condition==='missing') h.tabs.delete(2); else h.tabs.get(2)[condition]=true;
    await h.capture(); assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,0,condition);
    assert.equal((await h.state()).queue[0].status,'pending');
  }
});
test('an uncertain delivery halts subsequent automatic and manual sends', async () => {
  const h=await harness(); await h.connect(); await h.mode('send'); await h.command({type:'START'});
  h.setDelivery(async()=>({status:'review',note:'No confirmation after Send.'}));
  await h.capture('First'); await h.capture('Second',1);
  const reply=await h.command({type:'DELIVER_NEXT',mode:'send'});
  assert.equal(reply.outcome.status,'held'); assert.match(reply.outcome.note,/review/);
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,1);
  assert.deepEqual(Array.from((await h.state()).queue,x=>x.status),['review','pending']);
});
test('a staged fill can be submitted without refilling it or sending the next item',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});
  const first=await h.capture('First');await h.capture('Second',1);
  h.setDelivery(async()=>({status:'staged',note:'Filled.'}));
  await h.command({type:'DELIVER_NEXT',mode:'fill'});
  const filledText=(await h.state()).queue[0].stagedText;
  await h.command({type:'SET_CONFIG',includeMetadata:false});
  h.setDelivery(async message=>{assert.equal(message.id,first.id);assert.equal(message.resumeStaged,true);assert.equal(message.text,filledText);return {status:'submitted'};});
  const submitted=await h.command({type:'DELIVER_NEXT',mode:'send',expectedId:first.id});assert.equal(submitted.outcome.status,'submitted',submitted.outcome.note);
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,2);
  assert.deepEqual(Array.from((await h.state()).queue,x=>x.status),['submitted','pending']);
});
test('legacy staged text cannot be blindly sent',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});const first=await h.capture('Old fill');
  const seed=structuredClone(h.storage);seed.museDiscordComms.queue[0].status='staged';
  const old=await harness(seed);const result=await old.command({type:'DELIVER_NEXT',mode:'send'});
  assert.equal(result.outcome.status,'held');assert.equal(old.messages.filter(x=>x.type==='DELIVER').length,0);
  await old.command({type:'ITEM_ACTION',id:first.id,action:'complete'});
});
test('worker reload recovers in-flight items as review, and retains pending text', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); await h.capture('Keep me');
  const seed=structuredClone(h.storage); seed.museDiscordComms.queue[0].status='dispatching';
  const resumed=await harness(seed); const s=await resumed.state();
  assert.equal(s.queue[0].status,'review'); assert.equal(s.queue[0].text,'Keep me');
});
test('full browser startup pauses capture without deleting its queue', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); await h.capture('Retain this');
  h.listeners.startup(); await h.settle(); const s=await h.state();
  assert.equal(s.config.enabled,false); assert.equal(s.queue[0].text,'Retain this');
});
test('a manual send returns its visible result to the UI', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); const {id}=await h.capture('One pending post');
  const reply=await h.command({type:'DELIVER_NEXT',mode:'send',expectedId:id});
  assert.equal(reply.outcome.id,id); assert.equal(reply.outcome.status,'submitted'); assert.match(reply.outcome.note,/acknowledgment/);
});
test('a stale per-message Send action cannot send a different queue item', async () => {
  const h=await harness(); await h.connect(); await h.command({type:'START'}); await h.capture('One pending post');
  const reply=await h.request({type:'DELIVER_NEXT',mode:'send',expectedId:'another-message'});
  assert.equal(reply.ok,false); assert.match(reply.error,/changed/);
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,0);
});
test('checking Muse returns diagnostics without filling or sending a message', async () => {
  const h=await harness(); await h.connect(); const reply=await h.command({type:'CHECK_TARGET'});
  assert.equal(reply.diagnostic.composerFound,true);
  assert.equal(h.messages.filter(x=>x.type==='DELIVER').length,0);
});
test('manual Send on an empty queue explains that no message was sent', async () => {
  const h=await harness(); const reply=await h.command({type:'DELIVER_NEXT',mode:'send'});
  assert.equal(reply.outcome.status,'empty'); assert.match(reply.outcome.note,/no pending/i);
});

test('simultaneous requests for one Discord ID produce exactly one durable item',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});
  const epoch=(await h.state()).session.epoch;
  const payload={type:'CAPTURE',id:idAt(Date.now()),text:'Unique',author:'Alice',epoch};
  const replies=await Promise.all(Array.from({length:50},()=>h.command(payload,h.source)));
  assert.equal(replies.filter(x=>x.result.accepted).length,1);
  assert.equal((await h.state()).queue.length,1);
});
test('upgrade repairs old pending aliases of submitted messages, preserving mode and distinct backlog',async()=>{
  const state=initialState();state.version=1;state.config.mode='send';state.config.enabled=true;
  const now=Date.now();const row=(seq,text,status,author='Unknown author')=>({id:idAt(now,seq),sourceUrl,createdAt:now,capturedAt:now,text,status,author,note:''});
  state.queue=[row(1,'Same text','pending'),row(2,'Same text','submitted','Alice'),row(3,'Same text','pending'),row(4,'New text','pending'),row(5,'Uncertain','dispatching')];
  const h=await harness({museDiscordComms:state});const upgraded=await h.state();
  assert.equal(upgraded.version,2);assert.equal(upgraded.config.mode,'send');assert.equal(upgraded.config.enabled,false);
  assert.equal(upgraded.duplicatesSuppressed,2);
  assert.deepEqual(Array.from(upgraded.queue,x=>x.status),['skipped','submitted','skipped','pending','review']);
  assert.equal((await h.command({type:'REPAIR_QUEUE'})).count,0);
});
test('capture remains responsive during an unresolved Muse send and drains the backlog without another post',async()=>{
  const h=await harness();await h.connect();await h.mode('send');await h.command({type:'START'});
  let release;const gate=new Promise(resolve=>{release=resolve;});
  let attempts=0;
  h.setDelivery(async()=>{if(++attempts===1)await gate;return {status:'submitted'};});
  try {
    await h.capture('First');
    const epoch=(await h.state()).session.epoch;
    const burst=await Promise.race([Promise.all(Array.from({length:25},(_,i)=>h.command({type:'CAPTURE',id:idAt(Date.now(),i+1),text:'Burst '+i,epoch,author:'Alice'},h.source))),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Capture waited for Muse')),500))]);
    assert.equal(burst.filter(x=>x.result.accepted).length,25);
    const before=await h.state();assert.equal(before.queue.length,26);assert.equal(before.queue[0].status,'dispatching');
    assert.equal((await h.command({type:'DELIVER_NEXT',mode:'send'})).outcome.status,'held');
    await h.command({type:'SET_CONFIG',includeMetadata:true});assert.equal((await h.state()).config.mode,'send');
  } finally {release();}
  const deadline=Date.now()+2000;
  while(Date.now()<deadline&&(await h.state()).queue.some(x=>x.status!=='submitted'))await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(attempts,26);assert.equal((await h.state()).queue.filter(x=>x.status==='submitted').length,26);
});
test('skip backlog retires pending only, preserving submitted and uncertain records',async()=>{
  const s=initialState();s.queue=['pending','pending','submitted','review','staged'].map((status,i)=>({id:idAt(Date.now(),i),status,text:'Message '+i,createdAt:Date.now(),sourceUrl}));
  const h=await harness({museDiscordComms:s});assert.equal((await h.command({type:'SKIP_PENDING'})).count,2);
  assert.deepEqual(Array.from((await h.state()).queue,x=>x.status),['skipped','skipped','submitted','review','staged']);
});
test('failed setting writes do not change the stored or in-memory delivery mode',async()=>{
  const h=await harness();await h.state();h.failNextSave();
  assert.equal((await h.request({type:'SET_CONFIG',mode:'send'})).ok,false);
  assert.equal((await h.state()).config.mode,'queue');assert.equal(h.storage.museDiscordComms.config.mode,'queue');
});
test('partial config updates cannot reset another setting from a stale window',async()=>{
  const h=await harness();await h.connect();
  await h.command({type:'SET_CONFIG',mode:'send'});
  await h.command({type:'SET_CONFIG',inputSelector:'#new'});
  await h.command({type:'SET_CONFIG',includeMetadata:false});
  const s=await h.state();assert.equal(s.config.mode,'send');assert.equal(s.config.target.inputSelector,'#new');assert.equal(s.config.includeMetadata,false);
});
test('old source script versions are rejected rather than allowed to reintroduce duplicate captures',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});
  const result=await h.request({type:'CAPTURE',version:'0.1.2',id:idAt(Date.now()),text:'Old',epoch:(await h.state()).session.epoch},h.source);
  assert.equal(result.ok,false);assert.equal((await h.state()).queue.length,0);
});
test('repeated start does not reset the active capture baseline',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});const old=(await h.state()).session.epoch;
  await h.command({type:'START'});assert.equal((await h.state()).session.epoch,old);
});
test('full relay: actual extractor, observer, worker, textarea adapter and target controller suppress nested and alternate IDs',async()=>{
  const h=await harness();await h.connect();await h.mode('send');
  const [domCode,sourceCode,targetCode]=await Promise.all(['dom.js','source.js','target.js'].map(name=>readFile(new URL('../extension/'+name,import.meta.url),'utf8')));
  const list=new Element('ol');let notifyMutation;
  class Observer{constructor(callback){this.callback=callback;}observe(){notifyMutation=this.callback;}disconnect(){if(notifyMutation===this.callback)notifyMutation=null;}}
  const sourceContext=vm.createContext({...environment(list),location:{href:sourceUrl},MutationObserver:Observer,
    setTimeout,clearTimeout,setInterval:(fn,ms)=>{const handle=setInterval(fn,ms);handle.unref();return handle;},clearInterval,
    chrome:{runtime:{id:'test-extension',sendMessage:message=>h.request(message,h.source),onMessage:{addListener:fn=>h.receivers.set(1,fn),removeListener:()=>h.receivers.delete(1)}}}});
  vm.runInContext(domCode,sourceContext);
  vm.runInContext(sourceCode,sourceContext);
  const input=new Textarea('',{id:'composer'});
  const send=new Element('button',{'aria-label':'Start recording'});
  const received=[];let committed='',audioClicks=0;
  input.dispatchEvent=event=>{
    if(event.type!=='input')return;
    // Model application state separately from the native DOM value.
    const intended=input.value;
    setTimeout(()=>{committed=intended;send.attributes['aria-label']='Send message';},250);
  };
  send.click=()=>{
    if(!committed){audioClicks++;return;}
    received.push(committed);committed='';input.value='';send.attributes['aria-label']='Start recording';
  };
  const form=new Element('form',{},[input,send]);
  const targetContext=vm.createContext({...environment(form),location:{href:targetUrl},setTimeout,clearTimeout,
    chrome:{runtime:{onMessage:{addListener:fn=>h.receivers.set(2,fn)}}}});
  vm.runInContext(domCode,targetContext);vm.runInContext(targetCode,targetContext);
  try{
    await h.command({type:'START'});
    const now=Date.now();
    function mutate(...rows){for(const row of rows)list.append(row);notifyMutation([{target:list,addedNodes:rows,removedNodes:[]}]);}
    const real=discordRow(idAt(now,1),'Alert one','Alice');
    const wrapper=discordRow(idAt(now,2),null,'');wrapper.append(real);
    const clone=discordRow(idAt(now,1),'Alert one','Alice');
    const alias=discordRow(idAt(now,3),'Alert one','');
    const fresh=discordRow(idAt(now,4),'Alert two','Alice');
    mutate(wrapper,clone,alias,fresh);
    const deadline=Date.now()+3000;
    while(received.length<2&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
    assert.deepEqual(received,['Alert one','Alert two']);
    assert.equal(audioClicks,0);
    await new Promise(resolve=>setTimeout(resolve,150));
    const state=await h.state();
    assert.equal(state.queue.length,2);
    assert.equal(state.queue.every(x=>x.status==='submitted'),true);
    assert.equal(state.duplicatesSuppressed,1);
    // Re-render existing rows and mutate an already captured message.
    mutate(discordRow(idAt(now,1),'Edited alert','Alice'),discordRow(idAt(now,4),'Alert two','Alice'));
    await new Promise(resolve=>setTimeout(resolve,450));
    assert.deepEqual(received,['Alert one','Alert two']);
    assert.equal(audioClicks,0);
  } finally {sourceContext.__mdcSource.dispose();}
});

test('one extension accepts every provider and routes only to its exact connected conversation',async()=>{
  for(const [provider,url] of [['chatgpt','https://chatgpt.com/c/synthetic'],['claude','https://claude.ai/chat/synthetic'],['grok','https://grok.com/chat/synthetic']]){
    const h=await harness();await h.connect();await h.command({type:'START'});
    await h.capture('Synthetic provider example');
    h.tabs.set(3,{id:3,url});
    await h.command({type:'CONNECT',role:'target',tabId:3,url});
    const s=await h.state();assert.equal(s.config.target.provider,provider);
    assert.equal(s.config.enabled,false);
    assert.equal(s.config.target.inputSelector,'');assert.equal(s.config.target.sendSignature,'');
    await h.command({type:'DELIVER_NEXT',mode:'send'});
    const delivered=h.messages.filter(x=>x.type==='DELIVER');
    assert.equal(delivered.length,1);assert.equal(delivered[0].tabId,3);
    assert.equal(delivered[0].target.provider,provider);
    assert.equal((await h.state()).queue[0].deliveryProvider,provider);
  }
});
test('provider switch cannot silently redirect staged or uncertain messages',async()=>{
  const h=await harness();await h.connect();await h.command({type:'START'});
  await h.capture();
  h.setDelivery(async()=>({status:'staged',emptySignatures:[]}));
  await h.command({type:'DELIVER_NEXT',mode:'fill'});
  const url='https://claude.ai/chat/synthetic';h.tabs.set(3,{id:3,url});
  const reply=await h.request({type:'CONNECT',role:'target',tabId:3,url});
  assert.equal(reply.ok,false);assert.match(reply.error,/Resolve the staged/);
  assert.equal((await h.state()).config.target.url,targetUrl);
});
test('unsaved selector edits from an old destination cannot affect another provider',async()=>{
  const h=await harness();await h.connect();
  const url='https://grok.com/chat/synthetic';h.tabs.set(3,{id:3,url});
  await h.command({type:'CONNECT',role:'target',tabId:3,url});
  const reply=await h.request({type:'SET_CONFIG',inputSelector:'#old',expectedTargetUrl:targetUrl});
  assert.equal(reply.ok,false);assert.equal((await h.state()).config.target.inputSelector,'');
});
