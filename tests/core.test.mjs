import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState, canonicalUrl, samePage, isDiscordSource, snowflakeTime, cleanText,
  acceptMessage, formatMessage, recoverInterrupted, repairQueue, MAX_SEEN, MAX_TEXT, MAX_QUEUE} from '../extension/core.mjs';
const NOW = 1800000000000;
const idAt = (at, seq = 0) => (((BigInt(at) - 1420070400000n) << 22n) + BigInt(seq)).toString();
function running() {
  const s = initialState(); s.config.enabled = true; s.config.source = {url:'https://discord.com/channels/123/456'};
  s.session = {startedAt:NOW, epoch:'test-session', baseline:[]}; return s;
}
const message = (extra = {}) => ({id:idAt(NOW + 20), text:'A message\nwith two lines.', author:'Alice', epoch:'test-session', ...extra});
test('default state captures nothing and has queue-only delivery', () => {
  const s = initialState(); assert.equal(s.config.enabled,false); assert.equal(s.config.mode,'queue');
  assert.equal(acceptMessage(s, message(), NOW + 100).reason, 'paused');
});
test('uses Discord snowflake creation time', () => assert.equal(snowflakeTime(idAt(NOW)), NOW));
test('rejects malformed message IDs', () => assert.equal(acceptMessage(running(), message({id:'abc'}), NOW+100).reason, 'invalid-id'));
test('rejects messages from another capture session', () => assert.equal(acceptMessage(running(), message({epoch:'old'}), NOW+100).reason, 'old-session'));
test('ignores historical posts loaded by scrolling', () => assert.equal(acceptMessage(running(), message({id:idAt(NOW-60000)}), NOW+100).reason, 'outside-session'));
test('rejects implausible future timestamps', () => assert.equal(acceptMessage(running(), message({id:idAt(NOW+60000)}), NOW+100).reason, 'outside-session'));
test('ignores existing DOM baseline messages', () => {
  const s = running(); s.session.baseline = [idAt(NOW+20)]; assert.equal(acceptMessage(s,message(),NOW+100).reason,'duplicate');
});
test('image-only posts are skipped without marking their ID as seen', () => {
  const s = running(); assert.equal(acceptMessage(s,message({text:'  '}),NOW+100).reason,'no-text'); assert.equal(s.seen.length,0);
  assert.equal(acceptMessage(s,message({text:'Caption arrived later'}),NOW+100).accepted,true);
});
test('deduplication persists across a serialized state reload', () => {
  const s = running(); assert.equal(acceptMessage(s,message(),NOW+100).accepted,true);
  const reloaded = JSON.parse(JSON.stringify(s)); assert.equal(acceptMessage(reloaded,message(),NOW+200).reason,'duplicate');
});
test('an edited post does not forward twice', () => {
  const s = running(); acceptMessage(s,message(),NOW+100); assert.equal(acceptMessage(s,message({text:'Edited'}),NOW+200).reason,'duplicate');
});
test('separate posts with identical text within two seconds are suppressed', () => {
  const s = running(); acceptMessage(s,message(),NOW+100);
  assert.equal(acceptMessage(s,message({id:idAt(NOW+20,1)}),NOW+200).reason,'duplicate-content');
  assert.equal(s.queue.length,1);
});
test('a later repeat or a distinct known author remains a separate message', () => {
  const s=running(); acceptMessage(s,message(),NOW+100);
  assert.equal(acceptMessage(s,message({id:idAt(NOW+20,1),author:'Bob'}),NOW+200).accepted,true);
  assert.equal(acceptMessage(s,message({id:idAt(NOW+3000)}),NOW+3100).accepted,true);
});
test('out-of-order rendering does not lose fresh posts', () => {
  const s = running(); acceptMessage(s,message({id:idAt(NOW+50)}),NOW+100);
  assert.equal(acceptMessage(s,message({id:idAt(NOW+20),text:'An earlier distinct message'}),NOW+100).accepted,true);
});
test('oversize text is rejected instead of truncated', () => assert.equal(acceptMessage(running(),message({text:'x'.repeat(MAX_TEXT+1)}),NOW+100).reason,'text-too-long'));
test('a full pending queue refuses new posts instead of dropping existing posts', () => {
  const s = running(); s.queue = Array.from({length:MAX_QUEUE}, (_,i) => ({id:String(i),status:'pending'}));
  assert.equal(acceptMessage(s,message(),NOW+100).reason,'queue-full'); assert.equal(s.queue.length,MAX_QUEUE);
});
test('cleaning preserves lines and numeric values', () => assert.equal(cleanText('  SPY 600C @ 2.35\r\nStop 1.80  '),'SPY 600C @ 2.35\nStop 1.80'));
test('message text is forwarded verbatim after whitespace normalization', () => {
  const s = running(); const {message:item} = acceptMessage(s,message(),NOW+100); assert.equal(formatMessage(item,false),'A message\nwith two lines.');
});
test('metadata identifies source and author', () => {
  const s = running(); const {message:item} = acceptMessage(s,message(),NOW+100); const output = formatMessage(item,true);
  assert.match(output,/Author: Alice/); assert.ok(output.includes(s.config.source.url+'/'+item.id));
});
test('a worker restart marks in-flight sends as requiring review', () => {
  const s = running(); s.queue = [{id:'a',status:'dispatching'},{id:'b',status:'pending'}]; recoverInterrupted(s);
  assert.equal(s.queue[0].status,'review'); assert.equal(s.queue[1].status,'pending');
});
test('only specific Discord channels and localhost fixtures can be source tabs', () => {
  assert.equal(isDiscordSource('https://discord.com/channels/123/456'),true);
  assert.equal(isDiscordSource('https://discord.com/channels/@me/456'),true);
  assert.equal(isDiscordSource('https://discord.com/channels/123'),false);
  assert.equal(isDiscordSource('https://example.com/channels/123/456'),false);
  assert.equal(isDiscordSource('http://127.0.0.1:8765/fixtures/discord.html'),true);
});
test('destination matching includes thread, query, and fragment', () => {
  assert.equal(samePage('https://muse.ai/thread/a','https://muse.ai/thread/b'),false);
  assert.equal(samePage('https://muse.ai/thread/a','https://muse.ai/thread/a'),true);
  assert.equal(samePage('https://muse.ai/thread/a?x=1','https://muse.ai/thread/a'),false);
});
test('credentials, remote HTTP, and extension URLs are rejected', () => {
  assert.throws(() => canonicalUrl('https://user:secret@muse.ai/thread/a'));
  assert.throws(() => canonicalUrl('http://muse.ai/thread/a'));
  assert.throws(() => canonicalUrl('chrome://extensions'));
});

test('aliases of already submitted posts never enter the pending queue',()=>{
  const s=running();const original=message();acceptMessage(s,original,NOW+100);
  s.queue[0].status='submitted';
  const duplicate=message({id:idAt(NOW+500),author:''});
  assert.equal(acceptMessage(s,duplicate,NOW+600).reason,'duplicate-content');
  assert.equal(s.queue.length,1);
  assert.equal(acceptMessage(JSON.parse(JSON.stringify(s)),duplicate,NOW+700).reason,'duplicate');
});
test('repeat text from a different source channel is not conflated',()=>{
  const s=running();acceptMessage(s,message(),NOW+100);
  s.config.source.url='https://discord.com/channels/123/789';
  assert.equal(acceptMessage(s,message({id:idAt(NOW+21)}),NOW+100).accepted,true);
});
test('repair preserves submitted and ambiguous records while retiring matching pending aliases',()=>{
  const s=running();const row=(i,status,author='Alice')=>({id:idAt(NOW+20,i),createdAt:NOW+20,sourceUrl:s.config.source.url,text:'Exact',author,status});
  s.queue=[row(1,'pending'),row(2,'pending'),row(3,'review'),row(4,'submitted'),row(5,'pending','Bob')];
  assert.equal(repairQueue(s),2);assert.equal(repairQueue(s),0);
  assert.deepEqual(s.queue.map(x=>x.status),['skipped','skipped','review','submitted','pending']);
});
test('repair collapses duplicate exact IDs without creating a replay',()=>{
  const s=running();acceptMessage(s,message(),NOW+100);s.queue.push({...s.queue[0],status:'submitted'});
  assert.equal(repairQueue(s),1);assert.equal(s.queue.length,1);assert.equal(s.queue[0].status,'submitted');
});
test('ID remains protected if seen ledger was trimmed but queue record still exists',()=>{
  const s=running();acceptMessage(s,message(),NOW+100);s.seen=[];
  assert.equal(acceptMessage(s,message(),NOW+200).reason,'duplicate');
});
test('retention watermark prevents evicted IDs from being replayed during long sessions',()=>{
  const s=running();s.seen=Array.from({length:MAX_SEEN},(_,i)=>idAt(NOW+i));
  const oldest=s.seen[0];
  assert.equal(acceptMessage(s,message({id:idAt(NOW+MAX_SEEN),text:'New'}),NOW+MAX_SEEN+100).accepted,true);
  assert.equal(s.seen.length,MAX_SEEN);
  assert.equal(acceptMessage(s,message({id:oldest,text:'Old replay'}),NOW+MAX_SEEN+100).reason,'duplicate');
});
test('stress audit: 1000 unique messages, 3000 replay and alias events, regular persisted reloads',()=>{
  let s=running();const count=1000;
  for(let i=0;i<count;i++){
    const at=NOW+i*10;
    const original=message({id:idAt(at),text:'Distinct alert '+i});
    assert.equal(acceptMessage(s,original,at+100).accepted,true);
    s.queue.at(-1).status='submitted';
    assert.equal(acceptMessage(s,original,at+101).reason,'duplicate');
    assert.equal(acceptMessage(s,{...original,id:idAt(at,1),author:''},at+102).reason,'duplicate-content');
    assert.equal(acceptMessage(s,{...original,id:idAt(at,2)},at+103).reason,'duplicate-content');
    if(i%20===0)s=JSON.parse(JSON.stringify(s));
  }
  assert.equal(s.duplicatesSuppressed,2000);
  assert.equal(s.seen.length,3000);
  assert.ok(s.queue.length<=101);
  assert.ok(s.queue.every(x=>x.status==='submitted'));
});
