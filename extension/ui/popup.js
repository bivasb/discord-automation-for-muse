import {targetProvider, providerName, isDiscordSource} from '../core.mjs';
const $ = id => document.getElementById(id);
const isDashboard = new URL(location.href).searchParams.get('view') === 'window';
if (isDashboard) {
  document.documentElement.classList.add('dashboard');
  $('open-window').hidden = true;
  $('connect-source').disabled = true;
  $('connect-target').disabled = true;
  $('connection-help').textContent = 'Connect each tab using the toolbar popup while that tab is open. Use this larger window to inspect the queue, change delivery, and send messages.';
}
let state;
let noticeTimer;
const saving = new Map();
const dirty = new Set();
const outstanding = new Set();
let refreshSequence = 0;
let appliedSequence = 0;
let renderedTargetUrl;
let checkedControls;
const targetKey = target => JSON.stringify([target.tabId,target.url,target.inputSelector,target.sendSelector,target.sendSignature]);
const fields = {mode:'mode',metadata:'includeMetadata','input-selector':'inputSelector','send-selector':'sendSelector'};
const fieldValue = id => id === 'metadata' ? $(id).checked : $(id).value;
const request = async payload => {
  const response = await chrome.runtime.sendMessage(payload);
  if (!response?.ok) throw new Error(response?.error || 'The extension worker did not respond.');
  return response;
};
function notice(text) {
  clearTimeout(noticeTimer); $('notice').textContent = text;
  noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 10000);
}
async function run(task) {
  try { await task(); await refresh(); }
  catch (error) {
    notice(error.message);
    $('settings-status').textContent = 'Action failed: ' + error.message;
  }
}
function button(text, action, primary = false) {
  const el = document.createElement('button'); el.className = primary ? '' : 'secondary'; el.textContent = text;
  el.addEventListener('click', () => run(action)); return el;
}
function conversationHint(url) {
  if (!url || targetProvider(url)) return '';
  try {
    const site = new URL(url);
    if (site.protocol !== 'https:' || site.port) return '';
    if (['chatgpt.com','chat.openai.com'].includes(site.hostname)) {
      return 'You are not in a ChatGPT conversation yet. Open an existing conversation from the ChatGPT sidebar so the address contains /c/… (for example, chatgpt.com/c/…). Reopen this extension and click Connect this AI chat tab.';
    }
    const names = {'claude.ai':'Claude','grok.com':'Grok','muse.ai':'Muse'};
    if (names[site.hostname]) return 'Open an existing '+names[site.hostname]+' conversation from your chat history, then reopen this extension and click Connect this AI chat tab.';
  } catch { /* Other pages use the generic connection instruction. */ }
  return '';
}
function showConversationHint(hint) {
  const el = $('conversation-hint');
  el.textContent = hint;
  el.hidden = !hint;
}
async function inspectActiveTab() {
  if (isDashboard) return;
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  showConversationHint(conversationHint(tab?.url));
}
async function connect(role) {
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  if (!tab?.url || !tab.id || tab.url.startsWith(chrome.runtime.getURL(''))) {
    throw new Error('Open the toolbar popup directly on the Discord or destination chat tab to connect it.');
  }
  const provider = role === 'target' ? targetProvider(tab.url) : null;
  if (role === 'source' && !isDiscordSource(tab.url)) throw new Error('Open a specific Discord channel first.');
  if (role === 'target' && !provider) {
    const hint = conversationHint(tab.url) || 'Open an existing conversation in Muse, ChatGPT, Claude or Grok. A new-chat homepage cannot be connected.';
    showConversationHint(hint);
    throw new Error(hint);
  }
  if (role === 'target') showConversationHint('');
  const origin = new URL(tab.url).origin + '/*';
  if (!await chrome.permissions.contains({origins:[origin]})) {
    if (!await chrome.permissions.request({origins:[origin]})) throw new Error('Site access was not granted.');
  }
  await request({type:'CONNECT', role, tabId:tab.id, url:tab.url});
  if (role === 'target') checkedControls = undefined;
  notice(`Connected ${role === 'source' ? 'Discord' : providerName(provider)}. Capture is paused.`);
}
async function saveFields(ids) {
  if (!state) throw new Error('Wait for settings to load.');
  const values = Object.fromEntries(ids.map(id => [fields[id],fieldValue(id)]));
  for (const id of ids) saving.set(id,(saving.get(id)||0)+1);
  $('settings-status').textContent = 'Saving…';
  const operation = request({type:'SET_CONFIG',...values,...(ids.some(id=>id.endsWith('-selector')) ? {expectedTargetUrl:state.config.target.url} : {})});
  outstanding.add(operation);
  try {
    await operation;
    for (const id of ids) if (fieldValue(id) === values[fields[id]]) dirty.delete(id);
    const names = {queue:'Queue only',fill:'Fill chat composer',send:'Automatically send to chat'};
    $('settings-status').textContent = 'Saved: ' + names[$('mode').value] + '.';
  } finally {
    outstanding.delete(operation);
    for (const id of ids) saving.set(id,saving.get(id)-1);
  }
}
async function finishSettings() {
  await Promise.all([...outstanding]);
  const selectors = ['input-selector','send-selector'].filter(id => dirty.has(id));
  if (selectors.length) await saveFields(selectors);
}
async function deliverNext(mode,expectedId) {
  await finishSettings();
  const {outcome} = await request({type:'DELIVER_NEXT',mode,expectedId});
  const text = outcome?.note || 'No delivery result was returned. Check the selected chat and the queue.';
  $('last-delivery').textContent = text;
  notice(text);
}
function renderBanner() {
  const c = state.config;
  const pending = state.queue.filter(x => x.status === 'pending').length;
  const blocker = state.queue.find(x => ['review','staged','dispatching'].includes(x.status));
  $('delivery-banner').dataset.mode = c.mode;
  if (blocker) {
    $('delivery-title').textContent = blocker.status === 'staged' ? 'A message is filled in the selected chat. Send it here or manually in the selected chat.'
      : blocker.status === 'dispatching' ? 'Sending a message to the selected chat…' : 'A delivery needs review in the selected chat.';
    $('delivery-detail').textContent = blocker.note || 'Resolve the item in the saved queue to continue.';
  } else if (c.mode === 'queue') {
    $('delivery-title').textContent = 'Queue only: messages are saved, not sent to the selected chat.';
    $('delivery-detail').textContent = `${pending} pending. Click Send next to send one, or select Automatically send to chat. The dropdown saves immediately.`;
  } else if (!c.enabled) {
    $('delivery-title').textContent = 'Automatic delivery is paused.';
    $('delivery-detail').textContent = 'Click Start capture to run the selected mode, or use Send next for an already saved message.';
  } else {
    $('delivery-title').textContent = c.mode === 'send' ? 'Automatic sending to the selected chat is enabled.' : 'Fill mode: messages are placed in the selected chat for you to send manually.';
    const next = state.queue.find(x => x.status === 'pending');
    $('delivery-detail').textContent = next?.note || (pending ? `${pending} message(s) waiting for the connected chat composer.` : 'Waiting for a new Discord message.');
  }
}
function renderConnectionButtons(target) {
  const name = providerName(target.provider || targetProvider(target.url));
  const connected = Boolean(target.tabId);
  $('calibration-help').textContent = connected && (target.provider || targetProvider(target.url)) === 'chatgpt'
    ? 'ChatGPT detects the active Send arrow automatically after text is filled. Manual Send selection is optional; never select the microphone. Green checkmarks show saved or detected controls.'
    : 'Before selecting Send, type an unsent test message in the destination chat so its Send icon appears. Clear the test draft after selection. The microphone is never a Send control. Green checkmarks show saved or detected controls; click again to reselect.';
  const checked = checkedControls?.key === targetKey(target) ? checkedControls.diagnostic : null;
  for (const [kind,saved,detected,label] of [
    ['input',Boolean(target.inputSelector),checked?.composerFound,'message box'],
    ['send',Boolean(target.sendSelector && target.sendSignature),checked?.sendFound,'Send button']
  ]) {
    const control = $('pick-' + kind);
    const status = connected ? saved ? 'saved' : detected ? 'detected' : 'unselected' : 'unselected';
    control.dataset.connection = status;
    control.textContent = status === 'saved' ? '✓ ' + name + ' ' + label + ' selected'
      : status === 'detected' ? '✓ ' + name + ' ' + label + ' detected'
      : 'Select ' + name + ' ' + label;
    control.title = status === 'saved' ? 'Selection saved. Click to select again.'
      : status === 'detected' ? 'Found during the last connection check. Click to manually select.'
      : 'Click to select the ' + label + '.';
    control.disabled = !connected;
  }
}
function render(updateForm) {
  const c = state.config;
  $('source-url').textContent = c.source?.url || 'Not connected';
  $('target-provider').textContent = c.target.tabId ? providerName(c.target.provider || targetProvider(c.target.url)) : 'Destination';
  $('target-url').textContent = c.target.tabId ? c.target.url : 'Not connected';
  const name = providerName(c.target.provider || targetProvider(c.target.url));
  renderConnectionButtons(c.target);
  $('check-target').textContent = 'Check ' + name + ' connection';
  $('status').textContent = `${c.enabled ? '● Capturing' : '○ Paused'} · ${state.sourceStatus}`;
  const age = state.sourceHeartbeatAt ? Math.floor((Date.now() - state.sourceHeartbeatAt) / 1000) : null;
  $('heartbeat').textContent = age === null ? 'No source heartbeat yet.' : `Last Discord heartbeat: ${age}s ago${age > 45 ? ' · Tab may be frozen or unloaded.' : ''}`;
  if (renderedTargetUrl !== c.target.url) {
    checkedControls = undefined;
    renderConnectionButtons(c.target);
    dirty.delete('input-selector'); dirty.delete('send-selector');
    renderedTargetUrl = c.target.url;
    $('target-diagnostic').textContent = 'Check the selected chat connection.';
    $('target-details').hidden = true;
    $('target-details').textContent = '';
  }
  const values = {mode:c.mode,metadata:c.includeMetadata,'input-selector':c.target.inputSelector,'send-selector':c.target.sendSelector};
  for (const [id,value] of Object.entries(values)) {
    if (dirty.has(id) || saving.get(id)) continue;
    if (id === 'metadata') $(id).checked = value;
    else $(id).value = value;
  }
  $('mode').disabled = false;
  renderBanner();
  const active = state.queue.filter(x => !['submitted','skipped'].includes(x.status));
  $('counts').textContent = `${active.length} waiting · ${state.queue.filter(x => x.status === 'submitted').length} submitted · ${state.duplicatesSuppressed || 0} duplicates suppressed`;
  const nextPending = state.queue.find(x => x.status === 'pending');
  const blocked = state.queue.some(x => ['review','staged','dispatching'].includes(x.status));
  $('fill-next').disabled = !nextPending || blocked;
  const staged = state.queue.find(x => x.status === 'staged');
  const canSendStaged = staged?.stagedText && staged.stagedTarget === c.target.url;
  $('send-next').disabled = blocked ? !canSendStaged : !nextPending;
  $('send-next').textContent = canSendStaged ? 'Send filled message' : 'Send next';
  $('skip-pending').disabled = !nextPending;
  $('start').disabled = c.enabled || !c.source?.tabId;
  $('pause').disabled = !c.enabled;
  const fragment = document.createDocumentFragment();
  const items = [...active, ...state.queue.filter(x => ['submitted','skipped'].includes(x.status)).slice(-8).reverse()].slice(0, 40);
  if (!items.length) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'No messages captured yet.'; fragment.append(p); }
  for (const item of items) {
    const article = document.createElement('article'); article.className = 'queue-item'; article.dataset.id = item.id;
    const head = document.createElement('div'); head.className = 'item-head';
    const author = document.createElement('span'); author.textContent = `${item.author} · ${new Date(item.createdAt).toLocaleTimeString()}`;
    const status = document.createElement('span'); status.className = `badge ${item.status}`; status.textContent = item.status + (item.deliveryProvider && item.status === 'submitted' ? ' · ' + providerName(item.deliveryProvider) : '');
    head.append(author,status);
    const pre = document.createElement('pre'); pre.textContent = item.text;
    article.append(head, pre);
    if (item.note || item.status === 'pending') {
      const p = document.createElement('p'); p.className = 'item-note';
      p.textContent = item.note || (c.mode === 'queue' ? 'Saved locally. Click Send to chat below to forward this text.'
        : !c.enabled ? 'Delivery paused. Use Send to chat or start capture.' : 'Waiting to deliver to the selected chat.');
      article.append(p);
    }
    if (!['submitted','skipped'].includes(item.status)) {
      const actions = document.createElement('div'); actions.className = 'buttons item-actions';
      const act = action => request({type:'ITEM_ACTION', id:item.id, action});
      if (item.id === nextPending?.id && !blocked) {
        actions.append(button('Send to chat', () => deliverNext('send',item.id),true), button('Fill in chat', () => deliverNext('fill',item.id)));
      }
      if (item.status === 'staged' && canSendStaged) actions.append(button('Send filled message',() => deliverNext('send',item.id),true));
      if (['review','staged'].includes(item.status)) {
        actions.append(button('Mark complete', () => act('complete')), button('Retry after checking the selected chat', async () => {
          if (confirm('Check that this message is NOT already in the selected chat, and clear any staged copy from its composer. Retry this message?')) await act('retry');
        }));
      }
      if (item.status !== 'dispatching') actions.append(button('Skip', () => act('skip')));
      article.append(actions);
    }
    fragment.append(article);
  }
  $('queue').replaceChildren(fragment);
  const activity = document.createDocumentFragment();
  for (const entry of state.activity.slice(0, 15)) {
    const li = document.createElement('li'); li.textContent = `${new Date(entry.at).toLocaleTimeString()} · ${entry.text}`; activity.append(li);
  }
  $('activity').replaceChildren(activity);
}
async function refresh(updateForm = false) {
  const sequence = ++refreshSequence;
  const result = await request({type:'GET_STATE'});
  if (sequence < appliedSequence || (state && result.state.revision < state.revision)) return;
  appliedSequence = sequence;
  state = result.state;
  render(updateForm);
}
$('open-window').addEventListener('click', () => run(async () => {
  await chrome.windows.create({url:chrome.runtime.getURL('ui/popup.html?view=window'), type:'popup', width:1080, height:880});
  window.close();
}));
$('connect-source').addEventListener('click', () => run(() => connect('source')));
$('connect-target').addEventListener('click', () => run(() => connect('target')));
$('save').addEventListener('click', () => run(async () => { await finishSettings(); notice('Settings saved.'); }));
// Update one field at a time. A stale dashboard must never overwrite a
// newer delivery mode or a selector picked in another controls window.
for (const id of ['mode','metadata']) $(id).addEventListener('change', () => run(async () => {
  await saveFields([id]);
  notice(id === 'mode' ? 'Delivery mode saved.' : 'Metadata setting saved.');
}));
for (const id of ['input-selector','send-selector']) $(id).addEventListener('input', () => { dirty.add(id); });
$('start').addEventListener('click', () => run(async () => { await finishSettings(); await request({type:'START'}); }));
$('pause').addEventListener('click', () => run(() => request({type:'PAUSE'})));
$('check-target').addEventListener('click', () => run(async () => {
  await finishSettings();
  const key = targetKey(state.config.target);
  const {diagnostic} = await request({type:'CHECK_TARGET'});
  if (key !== targetKey(state.config.target)) return;
  checkedControls = {key,diagnostic};
  renderConnectionButtons(state.config.target);
  $('target-diagnostic').textContent = diagnostic.note;
  $('target-details').hidden = !diagnostic.composer;
  $('target-details').textContent = diagnostic.composer ? JSON.stringify({...diagnostic.composer,sendControl:diagnostic.control}, null, 2) : '';
  notice(diagnostic.note);
}));
for (const kind of ['input','send']) $('pick-' + kind).addEventListener('click', () => run(async () => {
  await request({type:'PICK', kind});
  if (!isDashboard) window.close();
}));
for (const mode of ['fill','send']) $(mode + '-next').addEventListener('click', () => run(() => deliverNext(mode)));
$('repair-queue').addEventListener('click', () => run(async () => {
  const {count} = await request({type:'REPAIR_QUEUE'});
  notice(`Queue audit complete: ${count} duplicate(s) retired.`);
}));
$('skip-pending').addEventListener('click', () => run(async () => {
  if (!confirm('Skip every currently pending message? They will not be sent to the selected chat. Submitted, staged and uncertain messages are not changed.')) return;
  const {count} = await request({type:'SKIP_PENDING'});
  notice(`Skipped ${count} pending message(s). New posts can still be captured.`);
}));
$('export').addEventListener('click', () => {
  const data = {exportedAt:new Date().toISOString(), queue:state.queue};
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], {type:'application/json'}));
  const a = document.createElement('a'); a.href = url; a.download = 'muse-discord-queue.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
chrome.storage.onChanged.addListener(changes => {
  if (!changes.museDiscordComms) return;
  const newer = changes.museDiscordComms.newValue;
  if (newer && (!state || newer.revision > state.revision)) {
    state = newer;
    appliedSequence = ++refreshSequence;
    render(false);
  } else if (!newer) refresh(false).catch(error => notice(error.message));
});
refresh(true).catch(error => notice(error.message));
inspectActiveTab().catch(() => {});
