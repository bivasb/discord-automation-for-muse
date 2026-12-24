import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {initialState} from '../extension/core.mjs';

const [uiCode,coreCode,html]=await Promise.all([
  readFile(new URL('../extension/ui/popup.js',import.meta.url),'utf8'),
  readFile(new URL('../extension/core.mjs',import.meta.url),'utf8'),
  readFile(new URL('../extension/ui/popup.html',import.meta.url),'utf8')
]);
// A small event/DOM harness exercises the actual popup controller. This is not
// a layout engine; Chrome sizing and live composer behavior remain browser tests.
class Element extends EventTarget {
  constructor(tagName='DIV',fragment=false) {
    super(); Object.assign(this,{tagName,fragment,value:'',checked:false,textContent:'',dataset:{},children:[],disabled:false,hidden:false,className:''});
    this.classes=new Set(); this.classList={add:value=>this.classes.add(value)};
  }
  append(...nodes) { for(const node of nodes) this.children.push(...(node.fragment?node.children:[node])); }
  replaceChildren(...nodes) { this.children=[]; this.append(...nodes); }
  click() { this.dispatchEvent(new Event('click')); }
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function harness(store=initialState(), options={}) {
  const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>[match[1],new Element()]));
  nodes.get('mode').value='queue'; nodes.get('metadata').checked=true;
  const root=new Element('HTML');
  const document={
    documentElement:root,
    getElementById:id=>{assert.ok(nodes.has(id),`UI references missing element ${id}`);return nodes.get(id);},
    createElement:tag=>new Element(tag.toUpperCase()),
    createDocumentFragment:()=>new Element('FRAGMENT',true)
  };
  const messages=[]; const subscribers=[]; const windows=[];
  const chrome={
    runtime:{
      getURL:path=>'chrome-extension://test/'+path,
      sendMessage:async message=>{
        messages.push(structuredClone(message));
        if(message.type==='GET_STATE') return {ok:true,state:structuredClone(store)};
        if(message.type==='SET_CONFIG') {
          if(options.saveGate) await options.saveGate;
          if(options.failSave) return {ok:false,error:'Storage write failed'};
          for(const key of ['mode','includeMetadata']) if(key in message)store.config[key]=message[key];
          for(const key of ['inputSelector','sendSelector']) if(key in message)store.config.target[key]=message[key];
          store.revision++;
          for(const subscriber of subscribers) subscriber({museDiscordComms:{}});
          return {ok:true};
        }
        if(message.type==='DELIVER_NEXT') return {ok:true,outcome:{status:'pending',note:'The Muse composer already contains a draft.'}};
        if(message.type==='CHECK_TARGET') return {ok:true,diagnostic:options.diagnostic || {note:'Muse message box and Send button are ready.',composer:{element:'div',rawPreview:'\\u200b',draftCharacters:0}}};
        return {ok:true};
      }
    },
    storage:{onChanged:{addListener:fn=>subscribers.push(fn)}},
    windows:{create:async value=>{windows.push(value);}},
    tabs:{query:async()=>options.activeTab ? [options.activeTab] : []},
    permissions:{contains:async()=>true,request:async()=>true}
  };
  const timer=(fn,ms)=>{const handle=setTimeout(fn,ms);handle.unref();return handle;};
  let closed=false;
  const context=vm.createContext({document,chrome,URL,Blob,location:{href:'chrome-extension://test/ui/popup.html'+(options.dashboard?'?view=window':'')},
    window:{close:()=>{closed=true;}},setTimeout:timer,clearTimeout,confirm:()=>true,console});
  const core=new vm.SourceTextModule(coreCode,{context});
  const ui=new vm.SourceTextModule(uiCode,{context});
  await ui.link(()=>core); await ui.evaluate();
  for(let i=0;i<4;i++) await tick();
  return {store,nodes,messages,windows,subscribers,root,get closed(){return closed;},
    flush:async()=>{for(let i=0;i<6;i++)await tick();}};
}
test('changing delivery mode saves immediately without pressing Save or Start',async()=>{
  const h=await harness(); h.nodes.get('mode').value='send';h.nodes.get('mode').dispatchEvent(new Event('change'));await h.flush();
  assert.equal(h.store.config.mode,'send');
  assert.equal(h.messages.filter(x=>x.type==='SET_CONFIG').length,1);
  assert.match(h.nodes.get('settings-status').textContent,/Saved: Automatically/);
});
test('fill and send selections survive closing and reopening the popup',async()=>{
  for(const mode of ['fill','send']) {
    const store=initialState(); const h=await harness(store);
    h.nodes.get('mode').value=mode;h.nodes.get('mode').dispatchEvent(new Event('change'));await h.flush();
    const reopened=await harness(store);assert.equal(reopened.nodes.get('mode').value,mode);
  }
});
test('a storage refresh cannot reset a dropdown while its change is saving',async()=>{
  let release;
  const saveGate=new Promise(resolve=>{release=resolve;});
  const h=await harness(initialState(),{saveGate});
  h.nodes.get('mode').value='send';h.nodes.get('mode').dispatchEvent(new Event('change'));
  for(const subscriber of h.subscribers) subscriber({museDiscordComms:{}});
  await h.flush();assert.equal(h.nodes.get('mode').value,'send');
  release();await h.flush();assert.equal(h.store.config.mode,'send');assert.equal(h.nodes.get('mode').value,'send');
});
test('failed mode persistence is reported rather than labeled Saved',async()=>{
  const h=await harness(initialState(),{failSave:true});
  h.nodes.get('mode').value='send';h.nodes.get('mode').dispatchEvent(new Event('change'));await h.flush();
  assert.equal(h.store.config.mode,'queue');assert.match(h.nodes.get('settings-status').textContent,/failed/i);
  assert.match(h.nodes.get('notice').textContent,/Storage write failed/);
});
test('manual Send shows a blocking reason in the UI',async()=>{
  const h=await harness();h.nodes.get('send-next').click();await h.flush();
  assert.match(h.nodes.get('last-delivery').textContent,/contains a draft/);
  assert.match(h.nodes.get('notice').textContent,/contains a draft/);
});
test('larger window is requested with desktop-sized dimensions',async()=>{
  const h=await harness();h.nodes.get('open-window').click();await h.flush();
  assert.equal(h.windows[0].width,1080);assert.equal(h.windows[0].height,880);
  assert.match(h.windows[0].url,/view=window/);assert.equal(h.closed,true);
});
test('larger-window controls do not try to connect their own extension page',async()=>{
  const h=await harness(initialState(),{dashboard:true});
  assert.equal(h.nodes.get('connect-source').disabled,true);
  assert.equal(h.nodes.get('connect-target').disabled,true);
  assert.equal(h.root.classes.has('dashboard'),true);
});
test('connection check shows the exact detected composer preview',async()=>{
  const h=await harness();h.nodes.get('check-target').click();await h.flush();
  assert.equal(h.nodes.get('target-details').hidden,false);
  assert.match(h.nodes.get('target-details').textContent,/rawPreview/);
  assert.match(h.nodes.get('target-details').textContent,/200b/);
});

test('mode change posts only the mode field and cannot overwrite picked selectors',async()=>{
  const store=initialState();const h=await harness(store);
  store.config.target.inputSelector='#picked-after-open';store.config.target.sendSelector='#send-after-open';
  h.nodes.get('mode').value='send';h.nodes.get('mode').dispatchEvent(new Event('change'));await h.flush();
  const patch=h.messages.find(x=>x.type==='SET_CONFIG');
  assert.deepEqual(Object.keys(patch).sort(),['mode','type']);
  assert.equal(store.config.target.inputSelector,'#picked-after-open');
  assert.equal(store.config.target.sendSelector,'#send-after-open');
});
test('checking Muse or manually sending does not resave a stale mode',async()=>{
  const store=initialState(),h=await harness(store);
  store.config.mode='send';h.nodes.get('check-target').click();await h.flush();
  h.nodes.get('send-next').click();await h.flush();
  assert.equal(store.config.mode,'send');assert.equal(h.messages.filter(x=>x.type==='SET_CONFIG').length,0);
});

test('both selector buttons independently turn green from saved calibration and survive reopening',async()=>{
  const store=initialState();
  Object.assign(store.config.target,{url:'https://chatgpt.com/c/synthetic',provider:'chatgpt',tabId:2,inputSelector:'#prompt',sendSelector:'',sendSignature:''});
  const h=await harness(store);
  assert.equal(h.nodes.get('pick-input').dataset.connection,'saved');
  assert.match(h.nodes.get('pick-input').textContent,/✓.*selected/);
  assert.equal(h.nodes.get('pick-send').dataset.connection,'unselected');
  Object.assign(store.config.target,{sendSelector:'#send',sendSignature:'calibrated'});
  store.revision++;
  for(const fn of h.subscribers)fn({museDiscordComms:{newValue:structuredClone(store)}});
  await h.flush();
  assert.equal(h.nodes.get('pick-send').dataset.connection,'saved');
  const reopened=await harness(store);
  assert.equal(reopened.nodes.get('pick-send').dataset.connection,'saved');
  assert.equal(reopened.nodes.get('pick-input').dataset.connection,'saved');
});
test('an uncalibrated Send selector or a switched/disconnected destination cannot look connected',async()=>{
  const store=initialState();
  Object.assign(store.config.target,{url:'https://claude.ai/chat/synthetic',provider:'claude',tabId:2,inputSelector:'#input',sendSelector:'#send',sendSignature:''});
  const h=await harness(store);
  assert.equal(h.nodes.get('pick-input').dataset.connection,'saved');
  assert.equal(h.nodes.get('pick-send').dataset.connection,'unselected');
  Object.assign(store.config.target,{url:'https://grok.com/chat/synthetic',provider:'grok',tabId:3,inputSelector:'',sendSelector:'',sendSignature:''});
  store.revision++;
  for(const fn of h.subscribers)fn({museDiscordComms:{newValue:structuredClone(store)}});
  await h.flush();
  assert.equal(h.nodes.get('pick-input').dataset.connection,'unselected');
  assert.equal(h.nodes.get('pick-send').dataset.connection,'unselected');
  assert.match(h.nodes.get('pick-input').textContent,/Select Grok/);
});

test('read-only connection check marks detected controls without claiming they are saved',async()=>{
  const store=initialState();
  Object.assign(store.config.target,{url:'https://chatgpt.com/c/synthetic',provider:'chatgpt',tabId:2});
  const h=await harness(store,{diagnostic:{composerFound:true,sendFound:true,note:'Found'}});
  h.nodes.get('check-target').click();await h.flush();
  assert.equal(h.nodes.get('pick-input').dataset.connection,'detected');
  assert.equal(h.nodes.get('pick-send').dataset.connection,'detected');
  assert.match(h.nodes.get('pick-send').textContent,/✓.*detected/);
  assert.equal(store.config.target.sendSignature,'');
});

test('ChatGPT homepage proactively displays specific conversation instructions before connection',async()=>{
  const h=await harness(initialState(),{activeTab:{id:2,url:'https://chatgpt.com/'}});
  const warning=h.nodes.get('conversation-hint');
  assert.equal(warning.hidden,false);assert.match(warning.textContent,/sidebar/);assert.match(warning.textContent,/chatgpt.com\/c\//);
  h.nodes.get('connect-target').click();await h.flush();
  assert.match(h.nodes.get('notice').textContent,/Open an existing conversation from the ChatGPT sidebar/);
  assert.equal(h.messages.some(x=>x.type==='CONNECT'),false);
});
test('existing ChatGPT conversation hides the homepage warning and can connect normally',async()=>{
  const h=await harness(initialState(),{activeTab:{id:2,url:'https://chatgpt.com/c/synthetic'}});
  assert.equal(h.nodes.get('conversation-hint').hidden,true);
  h.nodes.get('connect-target').click();await h.flush();
  assert.equal(h.messages.some(x=>x.type==='CONNECT'&&x.role==='target'),true);
});

test('ChatGPT connection explicitly explains automatic Send detection instead of requiring calibration',async()=>{
  const state=initialState();Object.assign(state.config.target,{tabId:5,url:'https://chatgpt.com/c/synthetic',provider:'chatgpt'});
  const h=await harness(state);
  assert.match(h.nodes.get('calibration-help').textContent,/automatically after text is filled/);
  assert.match(h.nodes.get('calibration-help').textContent,/Manual Send selection is optional/);
});
