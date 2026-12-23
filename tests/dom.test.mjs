import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const code=await readFile(new URL('../extension/dom.js',import.meta.url),'utf8');
import {Element,Textarea,Input,environment,idAt,discordRow} from './dom-harness.mjs';
const editable=(children=[],attributes={})=>new Element('div',{id:'composer',contenteditable:'true',role:'textbox',...attributes},children);
function load(...roots){
  const context=vm.createContext(environment(...roots));
  vm.runInContext(code,context);return context.__mdcDom;
}
test('formatting sentinels in an otherwise empty editor are not draft text',()=>{
  const el=editable(['\u200B\u2060\uFEFF']);const dom=load(el);
  assert.equal(dom.readInput(el),'');assert.equal(dom.inputState(el).hasRichContent,false);
  assert.match(dom.describeInput(el).rawPreview,/\\u200b/);
});
test('Slate placeholder and zero-width nodes are excluded from draft text',()=>{
  const el=editable([new Element('span',{'data-slate-placeholder':'true',contenteditable:'false'},['Message Muse']),
    new Element('span',{'data-slate-zero-width':'z'},['\uFEFF',new Element('br')])]);
  const dom=load(el);assert.equal(dom.readInput(el),'');
  assert.equal(dom.inputState(el).ignoredMarkers.length,2);
});
test('Lexical placeholder markup is excluded while actual typed text is retained',()=>{
  const el=editable([new Element('span',{'data-lexical-placeholder':'true'},['Ask Muse']),new Element('p',{},['A real draft'])]);
  const dom=load(el);assert.equal(dom.readInput(el),'A real draft');
});
test('a data-placeholder attribute on a normal paragraph does not erase user text',()=>{
  const el=editable([new Element('p',{'data-placeholder':'Message Muse'},['Message Muse'])]);
  assert.equal(load(el).readInput(el),'Message Muse');
});
test('draft text identical to the placeholder remains a genuine draft',()=>{
  const el=new Textarea('Message Muse',{id:'composer',placeholder:'Message Muse'});
  assert.equal(load(el).readInput(el),'Message Muse');
});
test('empty form controls read their value rather than placeholder text',()=>{
  const el=new Textarea('',{id:'composer',placeholder:'Message Muse'});
  assert.equal(load(el).readInput(el),'');
});
test('hidden and decorative labels are omitted without removing a real message',()=>{
  const el=editable([new Element('span',{'aria-hidden':'true'},['Decorative label']),new Element('span',{hidden:''},['Hidden label']),'Actual text']);
  assert.equal(load(el).readInput(el),'Actual text');
});
test('paragraph boundaries and explicit line breaks are preserved',()=>{
  const el=editable([new Element('p',{},['First',new Element('br'),'second']),new Element('p',{},['Third'])]);
  assert.equal(load(el).readInput(el),'First\nsecond\nThird');
});
test('a leading text node followed by an editor block keeps its line break',()=>{
  const el=editable(['First',new Element('div',{},['Second'])]);assert.equal(load(el).readInput(el),'First\nSecond');
});
test('an empty editor paragraph represents one empty line',()=>{
  const el=editable([new Element('p',{},['First']),new Element('p',{},[new Element('br')]),new Element('p',{},['Third'])]);
  assert.equal(load(el).readInput(el),'First\n\nThird');
});
test('emoji joiners and language-significant joiners remain in real drafts',()=>{
  const text='👩\u200D💻 ক্\u200Dষ a\u200Cb';const el=editable([text]);
  assert.equal(load(el).readInput(el),text);
});
test('media-only and mention drafts remain distinguishable from an empty editor',()=>{
  const media=editable([new Element('img',{alt:''})]);assert.equal(load(media).inputState(media).hasRichContent,true);
  const mention=editable([new Element('span',{'data-mention':'user',contenteditable:'false'},['Alice'])]);
  const dom=load(mention);assert.equal(dom.readInput(mention),'Alice');assert.equal(dom.inputState(mention).hasRichContent,true);
});
test('selecting a wrapper resolves the actual editor, excluding unrelated wrapper text',()=>{
  const el=editable([]);const wrapper=new Element('div',{id:'wrapper'},['Earlier chat messages',el]);
  const dom=load(wrapper);assert.equal(dom.composer('#wrapper'),el);assert.equal(dom.readInput(dom.composer('#wrapper')),'');
});
test('selecting an inherited editable child resolves the editing root',()=>{
  const child=new Element('p',{id:'paragraph'},[]);const el=editable([child]);
  assert.equal(load(el).composer('#paragraph'),el);
});
test('ambiguous wrappers and non-editable elements are rejected',()=>{
  const wrapper=new Element('div',{id:'wrapper'},[editable([], {id:'one'}),editable([], {id:'two'})]);
  assert.throws(()=>load(wrapper).composer('#wrapper'),/2 possible/);
  const label=new Element('div',{id:'label'},['Message Muse']);assert.throws(()=>load(label).composer('#label'),/0 possible/);
});
test('plaintext-only editors are recognized',()=>{
  const el=editable([], {contenteditable:'plaintext-only'});assert.equal(load(el).composer(),el);
});
test('diagnostics distinguish raw display text from actual editable content',()=>{
  const el=editable([]);el.rawTextOverride='Message Muse';const dom=load(el);
  const info=dom.describeInput(el);assert.equal(info.rawCharacters,12);assert.equal(info.draftCharacters,0);
  assert.equal(info.rawPreview,'Message Muse');assert.equal(info.draftPreview,'');assert.equal(info.selector,'#composer');
});

const stamp=1800000000000;
test('a nested canonical message is never captured under its enclosing row ID',()=>{
  const real=discordRow(idAt(stamp,1),'Alert','Alice');
  const wrapper=discordRow(idAt(stamp,2),null,'');
  wrapper.append(real);
  const dom=load(wrapper);
  assert.equal(dom.extract(wrapper).text,'');
  assert.equal(dom.extract(real).text,'Alert');
  assert.deepEqual(Array.from(dom.rows().filter(x=>x.item.text),x=>x.item.id),[idAt(stamp,1)]);
});
test('mismatched message-content IDs cannot be borrowed by unrelated rows',()=>{
  const row=discordRow(idAt(stamp,1),null,'');
  row.append(new Element('div',{id:'message-content-'+idAt(stamp,2)},['Wrong content']));
  assert.equal(load(row).extract(row).text,'');
});
test('a conflicting data-list ID and element ID cause rejection',()=>{
  const row=discordRow(idAt(stamp,1),'Message');
  row.attributes['data-list-item-id']='chat-messages___'+idAt(stamp,2);
  assert.equal(load(row).extract(row),null);
});
test('arbitrary message-row suffixes do not create a canonical identity',()=>{
  const row=new Element('div',{id:'chat-messages-arbitrary-'+idAt(stamp)},[new Element('div',{id:'message-content-'+idAt(stamp)},['Message'])]);
  assert.equal(load(row).extract(row),null);
});
test('canonical list ID works without a DOM element ID',()=>{
  const id=idAt(stamp);
  const row=new Element('li',{'data-list-item-id':'chat-messages___chat-messages-100000000000000000-'+id},[
    new Element('div',{id:'message-content-'+id},['Caption'])
  ]);
  assert.equal(load(row).extract(row).text,'Caption');
});
test('duplicate DOM clones share one identity and an empty clone cannot erase a caption',()=>{
  const id=idAt(stamp);const full=discordRow(id,'Caption','Alice');const empty=discordRow(id,'','');
  const dom=load(full,empty);
  assert.equal(dom.rows().length,1);assert.equal(dom.rows()[0].item.text,'Caption');
});
test('an embedded message contributes text to only its owning message',()=>{
  const parent=discordRow(idAt(stamp,1),null,'');
  const child=discordRow(idAt(stamp,2),null,'Bob',{embed:'Embed title and alert'});
  parent.append(child);
  const dom=load(parent);assert.equal(dom.extract(parent).text,'');assert.equal(dom.extract(child).text,'Embed title and alert');
});
test('snapshot includes a removed row root instead of requiring it in the live document',()=>{
  const row=discordRow(idAt(stamp),'Removed immediately');
  assert.equal(load().rows(row)[0].item.text,'Removed immediately');
});
test('caption and image extraction exclude attachments and use grouped author',()=>{
  const row1=discordRow(idAt(stamp,1),'First','Alice');
  const row2=discordRow(idAt(stamp,2),'Caption','',{image:true});
  const list=new Element('ol',{},[row1,row2]);
  const dom=load(list);assert.equal(dom.extract(row2).author,'Alice');assert.equal(dom.extract(row2).text,'Caption');
});
