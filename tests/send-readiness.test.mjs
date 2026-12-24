import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {Element,Textarea,environment} from './dom-harness.mjs';
const [domCode,targetCode,manifest]=await Promise.all([
  readFile(new URL('../extension/dom.js',import.meta.url),'utf8'),
  readFile(new URL('../extension/target.js',import.meta.url),'utf8'),
  readFile(new URL('../extension/manifest.json',import.meta.url),'utf8').then(JSON.parse)
]);
const url='https://muse.ai/thread/test';
const text='Message from Discord';
function icon(ready) {
  return new Element('svg',{},[new Element('path',{d:ready?'M 4 12 L 12 4 L 20 12':'M 12 2 C 8 2 8 16 12 16'})]);
}
// Model a real shared action: the DOM accepts insertion immediately, but
// the app's separate composer state and microphone/Send icon update later.
function harness(options={}) {
  const provider=options.provider || 'muse';
  const chatUrl={muse:url,chatgpt:'https://chatgpt.com/c/synthetic',claude:'https://claude.ai/chat/synthetic',grok:'https://grok.com/chat/synthetic'}[provider];
  let now=1800000000000, commitAt=Infinity, intended='', committed='', listener;
  let inserts=0, audioClicks=0, clicks=0, deliveredAt=0, insertedAt=0;
  const received=[];
  const input=new Textarea('',{id:'composer'});
  const button=new Element('button',{id:'action',type:'submit'});
  const originalGet=button.getAttribute.bind(button);
  const originalQuery=button.querySelectorAll.bind(button);
  function sync() {
    if (now>=commitAt && intended) committed=intended;
    const ready=!!committed;
    if (options.markerOnly) button.attributes['data-testid']=ready?'send-button':'voice-mode-button';
    if (!options.iconOnly && !options.markerOnly) button.attributes['aria-label']=options.staticLabel?'Send message':ready?(provider==='chatgpt'?'Send prompt':provider==='grok'?'Submit':'Send message'):'Start recording';
    if (button.children[0]?.getAttribute('data-test-state') !== String(ready)) {
      const svg=icon(ready);
      svg.attributes['data-test-state']=String(ready);
      button.childNodes=[];button.append(svg);
    }
  }
  button.getAttribute=name=>{sync();return originalGet(name);};
  button.querySelectorAll=selector=>{sync();return originalQuery(selector);};
  button.click=()=>{
    sync();clicks++;deliveredAt=now;
    if (!committed) { audioClicks++;return; }
    received.push(committed);committed='';intended='';input.value='';commitAt=Infinity;sync();
  };
  input.dispatchEvent=event=>{
    if(event.type!=='input')return;
    inserts++;insertedAt=now;intended=input.value;
    commitAt=now+(options.delay??1200);
  };
  const form=new Element(provider==='claude'?'div':'form',{},[input,button]);
  class Clock extends Date{static now(){return now;}}
  const context=vm.createContext({...environment(form),Date:Clock,location:{href:chatUrl},
    setTimeout:(fn,ms)=>{now+=ms;sync();return setImmediate(fn);},
    chrome:{runtime:{onMessage:{addListener:fn=>{listener=fn;}}}}});
  vm.runInContext(domCode,context);vm.runInContext(targetCode,context);
  const dom=context.__mdcDom;
  const request=message=>new Promise(resolve=>listener(message,{},resolve));
  const target={url:chatUrl,provider,inputSelector:'#composer',sendSelector:provider==='muse'?'#action':''};
  const deliver=(args={})=>request({type:'DELIVER',id:'one',mode:'send',text,target,version:manifest.version,...args});
  const calibration=()=>dom.controlInfo(new Element('button',{id:'action',type:'submit'},[icon(true)])).signature;
  return {dom,input,button,target,deliver,received,calibration,release(){commitAt=now;sync();},
    get inserts(){return inserts;},get audioClicks(){return audioClicks;},get clicks(){return clicks;},
    get elapsedToClick(){return deliveredAt-insertedAt;}};
}

test('shared microphone is not clicked before the application has committed the inserted text',async()=>{
  const h=harness({delay:1200});
  const result=await h.deliver();
  assert.equal(h.audioClicks,0,'old bug: click landed on active microphone');
  assert.equal(result.status,'submitted',result.note);
  assert.equal(h.inserts,1);
  assert.deepEqual(h.received,[text]);
  assert.ok(h.elapsedToClick>=1200);
});
test('a microphone that never becomes Send is never clicked and text stays staged',async()=>{
  const h=harness({delay:Infinity});
  const result=await h.deliver();
  assert.equal(result.status,'staged',result.note);assert.match(result.note,/No control clicked/);
  assert.equal(h.input.value,text);assert.equal(h.inserts,1);assert.equal(h.clicks,0);
  h.release();
  const sent=await h.deliver({resumeStaged:true,emptySignatures:result.emptySignatures});
  assert.equal(sent.status,'submitted',sent.note);assert.equal(h.inserts,1);assert.equal(h.clicks,1);
  assert.deepEqual(h.received,[text]);
});
test('an enabled control labelled Send even while empty is not clicked until its icon changes',async()=>{
  const h=harness({staticLabel:true,delay:1500});
  const result=await h.deliver();
  assert.equal(result.status,'submitted',result.note);
  assert.equal(h.audioClicks,0);assert.ok(h.elapsedToClick>=1500);
});
test('an enabled empty-composer control which keeps the same label and icon is never clicked',async()=>{
  const h=harness({staticLabel:true,delay:Infinity});
  const result=await h.deliver();
  assert.equal(result.status,'staged',result.note);assert.equal(h.clicks,0);
  assert.match(result.note,/empty-composer state/);
});
test('an icon-only shared control must be recognized or calibrated before clicking',async()=>{
  const unknown=harness({iconOnly:true});
  assert.equal((await unknown.deliver()).status,'staged');assert.equal(unknown.clicks,0);
  const known=harness({iconOnly:true});
  const result=await known.deliver({target:{...known.target,sendSignature:known.calibration()}});
  assert.equal(result.status,'submitted',result.note);assert.equal(known.audioClicks,0);
  assert.equal(known.inserts,1);assert.deepEqual(known.received,[text]);
});
test('an arbitrary microphone fingerprint selected with no true mode change cannot enable sending',async()=>{
  const h=harness({iconOnly:true,delay:Infinity});
  const mic=h.dom.controlInfo(h.button).signature;
  const result=await h.deliver({target:{...h.target,sendSignature:mic}});
  assert.equal(result.status,'staged',result.note);assert.equal(h.clicks,0);
});
test('old selector points to the audio label, then the actual Send label is detected',async()=>{
  const h=harness();
  const result=await h.deliver({target:{...h.target,sendSelector:'button[aria-label="Start recording"]'}});
  assert.equal(result.status,'submitted',result.note);assert.equal(h.audioClicks,0);
});
test('empty delivery text cannot activate a microphone or fill the composer',async()=>{
  const h=harness();
  const result=await h.deliver({text:' \n '});
  assert.equal(result.status,'blocked',result.note);assert.equal(h.inserts,0);assert.equal(h.clicks,0);
});
test('a button with an explicit audio title is rejected even if its label says Send',()=>{
  const h=harness();
  const mic=new Element('button',{'aria-label':'Send message',title:'Start audio recording'});
  assert.equal(h.dom.controlInfo(mic).voice,true);
  assert.equal(h.dom.controlInfo(mic).send,false);
});

test('each new provider runs the real target controller and waits for its delayed Send state',async()=>{
  for(const provider of ['chatgpt','claude','grok']){
    const h=harness({provider,delay:1200});
    const result=await h.deliver();
    assert.equal(result.status,'submitted',provider+': '+result.note);
    assert.equal(h.audioClicks,0);assert.equal(h.inserts,1);assert.equal(h.clicks,1);
    assert.ok(h.elapsedToClick>=1200);assert.deepEqual(h.received,[text]);
    assert.equal((await h.deliver()).status,'submitted');assert.equal(h.clicks,1);
  }
});

test('ChatGPT auto-sends with a new marker and stale calibration, without a second insertion',async()=>{
  const h=harness({provider:'chatgpt',markerOnly:true,delay:1200});
  const result=await h.deliver({target:{...h.target,sendSelector:'#old-svg',sendSignature:'stale'}});
  assert.equal(result.status,'submitted',result.note);
  assert.equal(h.audioClicks,0);assert.equal(h.clicks,1);assert.equal(h.inserts,1);
  assert.ok(h.elapsedToClick>=1200);assert.deepEqual(h.received,[text]);
});
test('ChatGPT resumes an existing staged message using dynamic Send discovery',async()=>{
  const h=harness({provider:'chatgpt',markerOnly:true,delay:Infinity});
  const staged=await h.deliver({target:{...h.target,sendSelector:'#old-svg',sendSignature:'stale'}});
  assert.equal(staged.status,'staged',staged.note);assert.equal(h.clicks,0);
  h.release();
  const sent=await h.deliver({resumeStaged:true,emptySignatures:staged.emptySignatures});
  assert.equal(sent.status,'submitted',sent.note);
  assert.equal(h.inserts,1);assert.equal(h.audioClicks,0);assert.equal(h.clicks,1);
});
