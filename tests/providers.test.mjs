import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {targetProvider,initialState,migrateState,VERSION} from '../extension/core.mjs';
import {Element,Textarea,environment} from './dom-harness.mjs';
const domCode=await readFile(new URL('../extension/dom.js',import.meta.url),'utf8');
const adapter=(...roots)=>{const context=vm.createContext(environment(...roots));vm.runInContext(domCode,context);return context.__mdcDom;};
test('recognizes exact supported conversation routes, not homepages or lookalike hosts',()=>{
  for(const [url,provider] of [
    ['https://muse.ai/thread/existing','muse'],
    ['https://chatgpt.com/c/abc-123','chatgpt'],
    ['https://chatgpt.com/g/g-example/c/abc-123','chatgpt'],
    ['https://chat.openai.com/c/abc-123','chatgpt'],
    ['https://claude.ai/chat/abc-123','claude'],
    ['https://grok.com/chat/abc-123','grok'],
    ['https://grok.com/c/abc-123','grok'],
    ['http://localhost:8765/fixtures/claude.html','claude'],
  ])assert.equal(targetProvider(url),provider,url);
  for(const url of ['https://chatgpt.com/','https://claude.ai/new','https://grok.com/','https://x.com/i/grok','https://chatgpt.com.evil.test/c/123','https://grok.com:444/chat/123','http://claude.ai/chat/123','https://user:secret@chatgpt.com/c/123','https://chatgpt.com/share/abc','https://claude.ai/chat/abc/other'])
    assert.equal(targetProvider(url),null,url);
});
test('upgrade retains existing Muse connection, mode, queue and selectors, but pauses sending',()=>{
  const state=initialState();state.extensionVersion='0.2.1';
  Object.assign(state.config,{enabled:true,mode:'send',target:{url:'https://muse.ai/thread/a',tabId:8,inputSelector:'#input',sendSelector:'#send',sendSignature:'calibrated'}});
  state.queue.push({id:'100',status:'pending',text:'Synthetic queued text'});
  const updated=migrateState(state);
  assert.equal(updated.extensionVersion,VERSION);assert.equal(updated.config.enabled,false);
  assert.equal(updated.config.mode,'send');assert.equal(updated.config.target.provider,'muse');
  assert.equal(updated.config.target.sendSignature,'calibrated');assert.equal(updated.queue.length,1);
});
test('ChatGPT uses its prompt textarea ahead of an unrelated editor',()=>{
  const input=new Element('div',{id:'prompt-textarea',contenteditable:'true'},[]);
  const unrelated=new Textarea('',{id:'search'});
  const dom=adapter(input,unrelated);
  assert.equal(dom.composer('','chatgpt'),input);
});
test('Claude uses the chat-input hint when unrelated textarea is present',()=>{
  const input=new Element('div',{'data-testid':'chat-input',contenteditable:'true'},[]);
  const dom=adapter(input,new Textarea('',{id:'search'}));
  assert.equal(dom.composer('','claude'),input);
});
test('Grok detects its chat input and never chooses an ambiguous editor',()=>{
  const input=new Textarea('',{'data-testid':'chat-input'});
  assert.equal(adapter(input,new Textarea('')).composer('','grok'),input);
  assert.throws(()=>adapter(new Textarea(''),new Textarea('')).composer('','grok'),/2 possible/);
});
test('provider forms reject unrelated send controls and accept the actual verified send only',()=>{
  for(const provider of ['chatgpt','claude','grok']){
    const input=new Textarea('Synthetic text');
    const send=new Element('button',{'aria-label':provider==='chatgpt'?'Send prompt':provider==='grok'?'Submit':'Send message'});
    const editSend=new Element('button',{'aria-label':'Send message'});
    const form=new Element('form',{},[input,send]);
    const dom=adapter(form,editSend);
    assert.equal(dom.sendButton('',input,'',[],provider),send);
    send.attributes['aria-label']='Start recording';
    assert.throws(()=>dom.sendButton('',input,'',[],provider),/verified Send/);
  }
});
test('non-Muse editor will not auto-click an unrelated global Send control',()=>{
  const input=new Textarea('Synthetic text');
  const unrelated=new Element('button',{'aria-label':'Send message'});
  const dom=adapter(input,unrelated);
  assert.throws(()=>dom.sendButton('',input,'',[],'claude'),/verified Send/);
});
test('an attached file in the provider composer blocks delivery',()=>{
  const input=new Textarea('');
  const attachment=new Element('div',{'data-testid':'attachment-preview'});
  const form=new Element('form',{},[input,attachment]);
  const dom=adapter(form);
  assert.equal(dom.hasAttachments(input,'chatgpt'),true);
  assert.equal(dom.hasAttachments(input,'muse'),false);
  attachment.attributes.hidden='';assert.equal(dom.hasAttachments(input,'chatgpt'),false);
});
test('provider Stop control prevents delivery while generation is active',()=>{
  const stop=new Element('button',{'data-testid':'stop-button'});
  assert.equal(adapter(stop).busy(),true);
  stop.attributes.hidden='';assert.equal(adapter(stop).busy(),false);
});

test('ChatGPT resolves its live Send marker despite stale selector and changed calibration',()=>{
  const input=new Textarea('Synthetic text',{id:'prompt-textarea'});
  const microphone=new Element('button',{'data-testid':'voice-mode-button',id:'old-voice'});
  const send=new Element('button',{'data-testid':'send-button',id:'composer-submit-button'},
    [new Element('svg',{},[new Element('path',{d:'changed arrow'})])]);
  const unrelated=new Element('button',{'data-testid':'send-button',id:'another-send'});
  const dom=adapter(new Element('form',{},[input,microphone,send]),unrelated);
  assert.equal(dom.sendButton('#old-voice',input,'old-icon-fingerprint',[],'chatgpt'),send);
  assert.equal(dom.describeControl('#old-voice',input,'old-icon-fingerprint','chatgpt').state,'send');
  assert.equal(dom.sendButton('#another-send',input,'obsolete',[],'chatgpt'),send);
});
test('ChatGPT never trusts the shared submit ID or a calibrated voice control',()=>{
  const input=new Textarea('Synthetic text',{id:'prompt-textarea'});
  const voice=new Element('button',{id:'composer-submit-button','data-testid':'voice-mode-button'});
  const dom=adapter(new Element('form',{},[input,voice]));
  assert.throws(()=>dom.sendButton('#composer-submit-button',input,dom.controlInfo(voice).signature,[],'chatgpt'),/verified Send/);
  voice.attributes['data-testid']='send-button';voice.attributes['aria-label']='Start voice mode';
  assert.throws(()=>dom.sendButton('',input,'',[],'chatgpt'),/verified Send/);
});
test('ChatGPT refuses two canonical Send controls and a previously enabled empty Send',()=>{
  const input=new Textarea('');
  const send=new Element('button',{'data-testid':'send-button'});
  const form=new Element('form',{},[input,send]);
  const dom=adapter(form);
  const empty=dom.emptySendSignatures('',input,'chatgpt');
  input.value='Synthetic text';
  assert.throws(()=>dom.sendButton('',input,'',empty,'chatgpt'),/empty-composer state/);
  form.append(new Element('button',{'data-testid':'send-button'}));
  assert.throws(()=>dom.sendButton('',input,'',[],'chatgpt'),/Multiple ChatGPT Send/);
});
