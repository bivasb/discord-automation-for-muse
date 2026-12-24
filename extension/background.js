import {STORAGE_KEY, initialState, canonicalUrl, samePage, isDiscordSource, acceptMessage,
  formatMessage, addActivity, migrateState, repairQueue, VERSION, pruneQueue, targetProvider, providerName} from './core.mjs';

let chain = Promise.resolve();
let loaded;
const serialize = fn => {
  const result = chain.then(fn, fn);
  chain = result.catch(() => {});
  return result;
};
async function state() {
  if (!loaded) {
    loaded = chrome.storage.local.get(STORAGE_KEY).then(async value => {
      const result = migrateState(value[STORAGE_KEY]);
      await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
      await save(result);
      return result;
    }).catch(error => { loaded = undefined; throw error; });
  }
  return loaded;
}
async function save(value) {
  const revision = (value.revision || 0) + 1;
  await chrome.storage.local.set({[STORAGE_KEY]:{...value, revision}});
  value.revision = revision;
}
async function commit(value, candidate) {
  await save(candidate);
  Object.assign(value, candidate);
}
const snapshot = value => ({config:value.config, session:value.session, seen:value.seen, seenBefore:value.seenBefore || 0, revision:value.revision});
function isUi(sender) {
  return sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('ui/'));
}
function requireUi(sender) { if (!isUi(sender)) throw new Error('This action is available only from the extension controls.'); }
function sourceSender(sender, value) {
  return sender.id === chrome.runtime.id && sender.tab?.id === value.config.source?.tabId && sender.frameId === 0;
}
function targetSender(sender, value) {
  return sender.id === chrome.runtime.id && sender.tab?.id === value.config.target?.tabId && sender.frameId === 0
    && samePage(sender.url, value.config.target.url);
}
async function ensureRole(role, endpoint) {
  const id = `mdc-${role}`;
  const matches = [new URL(endpoint.url).origin + '/*'];
  if (!await chrome.permissions.contains({origins: matches})) throw new Error('Grant access to this site using Connect first.');
  const existing = await chrome.scripting.getRegisteredContentScripts({ids:[id]});
  if (existing.length) await chrome.scripting.unregisterContentScripts({ids:[id]});
  await chrome.scripting.registerContentScripts([{id, matches, js:['dom.js', `${role}.js`], runAt:'document_idle', persistAcrossSessions:true}]);
  await chrome.scripting.executeScript({target:{tabId:endpoint.tabId}, files:['dom.js', `${role}.js`]});
}
async function pushSource(value) {
  if (!value.config.source) return;
  try {
    const reply = await withTimeout(chrome.tabs.sendMessage(value.config.source.tabId,{type:'SOURCE_APPLY',state:snapshot(value)}),2500);
    if (reply?.version !== VERSION) throw new Error('Outdated capture script.');
  }
  catch { value.sourceStatus = 'Discord tab unavailable. Reconnect it.'; await save(value); }
}
async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Delivery timed out. Check the destination chat before retrying.')), ms);
    })]);
  } finally { clearTimeout(timer); }
}
async function ensureReceiver(role, endpoint) {
  const type = role === 'target' ? 'TARGET_PING' : 'SOURCE_PING';
  let existing;
  try { existing = await withTimeout(chrome.tabs.sendMessage(endpoint.tabId,{type}),2500); } catch { /* No receiver. */ }
  if (existing?.version === VERSION) return;
  if (existing?.version) throw new Error('Refresh the connected tab to remove the outdated receiver.');
  await ensureRole(role, endpoint);
  const ping = await withTimeout(chrome.tabs.sendMessage(endpoint.tabId, {type}), 2500);
  if (ping?.version !== VERSION) throw new Error(`The ${role === 'source' ? 'Discord' : 'AI chat'} receiver is outdated. Refresh that tab and reconnect it.`);
}
// Keep state transactions serialized, but never hold that lock while the destination chat
// generates, mounts its composer, or acknowledges a send. New captures and
// settings changes can be saved even during a slow delivery.
let deliveryRunning = false;
let pumpTimer = null;
let pumpAt = Infinity;
function kick(delay = 0) {
  const at = Date.now() + delay;
  if (pumpTimer && pumpAt <= at) return;
  clearTimeout(pumpTimer);
  pumpAt = at;
  pumpTimer = setTimeout(() => {
    pumpTimer = null; pumpAt = Infinity;
    deliverNext().catch(error => console.warn('Discord relay:', error.message));
  }, delay);
}
async function reserve(manualMode, expectedId) {
  const value = await state();
  const mode = manualMode || value.config.mode;
  if (!manualMode && (!value.config.enabled || mode === 'queue')) {
    return {outcome:{status:'held', note:mode === 'queue' ? 'Queue only: click Send next to send a saved message to the destination chat.' : 'Automatic delivery is paused.'}};
  }
  const blocker = value.queue.find(x => ['review','staged','dispatching'].includes(x.status));
  const staged = blocker?.status === 'staged' && mode === 'send' && blocker.stagedText
    && samePage(blocker.stagedTarget,value.config.target?.url);
  if (staged && !Array.isArray(blocker.emptySignatures)) return {outcome:{id:blocker.id,status:'held',note:'This message was filled by an older version. Verify the destination chat, then mark complete or clear its draft and retry.'}};
  if (blocker && !staged) return {outcome:{id:blocker.id,status:'held',note:`A message is ${blocker.status}. Resolve it before sending another message.`}};
  const item = staged ? blocker : value.queue.find(x => x.status === 'pending');
  if (expectedId && item?.id !== expectedId) throw new Error('The next queued message changed. Check the queue and try again.');
  if (!item) return {outcome:{status:'empty',note:'There are no pending messages to send.'}};
  if (!manualMode && item.nextAttemptAt > Date.now()) {
    kick(item.nextAttemptAt - Date.now());
    return {outcome:{id:item.id,status:item.status,note:item.note}};
  }
  if (!value.config.target?.tabId || !targetProvider(value.config.target.url)) {
    const note = 'Connect the AI chat tab before delivering.';
    if (item.note !== note) {
      const candidate = structuredClone(value);
      candidate.queue.find(x => x.id === item.id).note = note;
      await commit(value,candidate);
    }
    return {outcome:{id:item.id,status:item.status,note}};
  }
  const candidate = structuredClone(value);
  const reserved = candidate.queue.find(x => x.id === item.id);
  reserved.status = 'dispatching';
  reserved.note = 'Delivering to the selected AI chat.';
  reserved.deliveryProvider = targetProvider(value.config.target.url);
  await commit(value,candidate);
  return {id:item.id,mode,manual:Boolean(manualMode),target:{...structuredClone(value.config.target),provider:targetProvider(value.config.target.url)},text:staged ? item.stagedText : formatMessage(item,value.config.includeMetadata),resumeStaged:Boolean(staged),emptySignatures:staged ? blocker.emptySignatures : []};
}
async function attempt(job) {
  // Failures before a DELIVER call cannot have submitted anything.
  let tab;
  try { tab = await chrome.tabs.get(job.target.tabId); }
  catch { return {status:'blocked',note:'AI chat tab is closed. Reconnect it.'}; }
  if (!samePage(tab.url,job.target.url) || tab.discarded || tab.frozen) {
    return {status:'blocked',note:'The destination chat is on another page, frozen, or unloaded. Open the selected thread.'};
  }
  try { await ensureReceiver('target',job.target); }
  catch (error) { return {status:'blocked',note:`Cannot reach the destination chat: ${error.message}`}; }
  if (!job.manual) {
    const allowed = await serialize(async () => { const value = await state(); return value.config.enabled && value.config.mode === job.mode; });
    if (!allowed) return {status:'blocked',note:'Automatic delivery settings changed before Send.'};
  }
  try {
    if (targetProvider(job.target.url) !== job.target.provider) return {status:'blocked',note:'Unsupported destination. Reconnect the chat.'};
    const result = await withTimeout(chrome.tabs.sendMessage(job.target.tabId,{
      type:'DELIVER',id:job.id,text:job.text,mode:job.mode,target:job.target,version:VERSION,resumeStaged:job.resumeStaged,emptySignatures:job.emptySignatures
    }),18000);
    if (!result || !['submitted','staged','review','blocked'].includes(result.status)) {
      throw new Error('No valid delivery acknowledgment. Check the destination chat before retrying.');
    }
    return result;
  } catch (error) { return {status:'review',note:error.message}; }
}
async function finish(job, result) {
  const value = await state();
  const candidate = structuredClone(value);
  const item = candidate.queue.find(x => x.id === job.id);
  if (item?.status !== 'dispatching') throw new Error('Delivery reservation changed unexpectedly.');
  item.status = result.status === 'blocked' ? (job.resumeStaged ? 'staged' : 'pending') : result.status;
  item.note = result.note || '';
  item.nextAttemptAt = result.status === 'staged' && job.mode === 'send' ? Date.now() + 5000 : result.status === 'blocked' ? Date.now() + 2000 : 0;
  if (result.status === 'staged') {
    item.stagedText = job.text;
    item.stagedTarget = job.target.url;
    item.emptySignatures = Array.isArray(result.emptySignatures) ? result.emptySignatures.filter(x=>typeof x==='string'&&x.length<=8000).slice(0,32) : [];
  } else if (item.status !== 'staged') {
    delete item.stagedText;
    delete item.stagedTarget;
    delete item.emptySignatures;
  }
  if (result.status !== 'blocked') addActivity(candidate,`${item.id}: ${item.status}`);
  pruneQueue(candidate);
  try { await commit(value,candidate); }
  catch (error) {
    // The durable reservation still prevents a resend on worker restart.
    const live = value.queue.find(x => x.id === job.id);
    live.status = 'review';
    live.note = 'Could not save delivery result. Check the destination chat before retrying.';
    return {id:job.id,status:'review',note:live.note};
  }
  return {id:job.id,status:item.status,note:item.note};
}
async function deliverNext(manualMode = null, expectedId = null) {
  if (deliveryRunning) return {status:'held',note:'A delivery is already running. New Discord posts are still being saved.'};
  deliveryRunning = true;
  let outcome;
  try {
    const job = await serialize(() => reserve(manualMode,expectedId));
    if (job.outcome) return job.outcome;
    const result = await attempt(job);
    outcome = await serialize(() => finish(job,result));
    return outcome;
  } finally {
    deliveryRunning = false;
    // Keep draining automatically without waiting for another Discord post.
    if (outcome?.status === 'submitted') kick();
    if (outcome?.status === 'pending' || outcome?.status === 'staged') kick(2000);
  }
}

async function handle(message, sender) {
  const value = await state();
  switch (message.type) {
    case 'GET_STATE':
      requireUi(sender);
      return {state:structuredClone(value)};
    case 'CONNECT': {
      requireUi(sender);
      const role = message.role;
      if (!['source', 'target'].includes(role)) throw new Error('Unknown tab role.');
      const tab = await chrome.tabs.get(message.tabId);
      const url = canonicalUrl(tab.url);
      if (!samePage(url, message.url)) throw new Error('The selected tab changed. Try connecting again.');
      if (role === 'source' && !isDiscordSource(url)) throw new Error('Open a specific Discord channel, then connect this tab.');
      const provider = role === 'target' ? targetProvider(url) : null;
      if (role === 'target' && !provider) {
        throw new Error('Open an existing Muse, ChatGPT, Claude or Grok conversation, then connect this tab.');
      }
      if (role === 'target' && !samePage(value.config.target.url,url)
          && value.queue.some(item => ['staged','review','dispatching'].includes(item.status))) {
        throw new Error('Resolve the staged or uncertain message in the current chat before switching destinations.');
      }
      const other = role === 'source' ? value.config.target : value.config.source;
      if (other?.tabId === tab.id) throw new Error('Discord and the AI chat need separate tabs.');
      if (deliveryRunning) throw new Error('Wait for the current AI chat delivery to finish before reconnecting.');
      const candidate = structuredClone(value);
      candidate.config.enabled = false;
      const endpoint = {tabId:tab.id, url, inputSelector:'', sendSelector:'', sendSignature:'', ...(provider ? {provider} : {})};
      if (role === 'target' && samePage(value.config.target.url, url)) {
        endpoint.inputSelector = value.config.target.inputSelector;
        endpoint.sendSelector = value.config.target.sendSelector;
        endpoint.sendSignature = value.config.target.sendSignature || '';
      }
      await ensureReceiver(role,endpoint);
      // Register even if an already injected receiver responded, so reloads work.
      await ensureRole(role,endpoint);
      candidate.config[role] = endpoint;
      await commit(value,candidate);
      await pushSource(value);
      addActivity(value, `Connected ${role === 'source' ? 'Discord channel' : providerName(provider) + ' conversation'}. Capture is paused.`);
      await save(value);
      return {};
    }
    case 'SET_CONFIG': {
      requireUi(sender);
      const candidate = structuredClone(value);
      if ('mode' in message) {
        if (!['queue','fill','send'].includes(message.mode)) throw new Error('Invalid delivery mode.');
        candidate.config.mode = message.mode;
      }
      if ('includeMetadata' in message) candidate.config.includeMetadata = Boolean(message.includeMetadata);
      if ('expectedTargetUrl' in message && message.expectedTargetUrl !== value.config.target.url) {
        throw new Error('The destination changed. Reopen the controls before editing selectors.');
      }
      for (const key of ['inputSelector','sendSelector']) {
        if (!(key in message)) continue;
        const selector = String(message[key] || '').trim();
        if (selector.length > 2000) throw new Error('The selector is too long.');
        if (selector !== candidate.config.target[key]) candidate.config.target.sendSignature = '';
        candidate.config.target[key] = selector;
      }
      await commit(value,candidate);
      // Neither a mode change nor a target selector needs to restart the source.
      return {};
    }
    case 'START': {
      requireUi(sender);
      if (!value.config.source?.tabId) throw new Error('Connect a Discord channel first.');
      const tab = await chrome.tabs.get(value.config.source.tabId);
      if (!samePage(tab.url, value.config.source.url)) throw new Error('Return to the connected Discord channel first.');
      await ensureReceiver('source',value.config.source);
      if (value.config.enabled) return {};
      const startedAt = Date.now();
      const baseline = await withTimeout(chrome.tabs.sendMessage(tab.id,{type:'SOURCE_BASELINE'}),2500);
      if (baseline?.version !== VERSION || !Array.isArray(baseline.ids)) throw new Error('Refresh Discord and reconnect the channel.');
      const candidate = structuredClone(value);
      candidate.session = {startedAt,epoch:crypto.randomUUID(),baseline:baseline.ids.slice(-5000)};
      candidate.config.enabled = true;
      candidate.sourceStatus = 'Watching new message text';
      addActivity(candidate,'Capture started. Existing messages were excluded.');
      await commit(value,candidate);
      await pushSource(value);
      return {};
    }
    case 'PAUSE': {
      requireUi(sender);
      const candidate = structuredClone(value);
      candidate.config.enabled = false;
      candidate.sourceStatus = 'Paused';
      addActivity(candidate,'Capture and automatic delivery paused.');
      await commit(value,candidate);
      await pushSource(value);
      return {};
    }
    case 'SOURCE_HEARTBEAT': {
      if (!sourceSender(sender, value)) throw new Error('Unconnected source tab.');
      if (message.version !== VERSION) throw new Error('Refresh Discord to update the capture script.');
      value.sourceHeartbeatAt = Date.now();
      value.sourceStatus = !samePage(message.url, value.config.source.url) ? 'Wrong channel: capture suspended'
        : !value.config.enabled ? 'Paused'
        : !message.hasMessageList ? 'Waiting for Discord message elements'
        : 'Watching new message text';
      await save(value);
      return {state:snapshot(value)};
    }
    case 'CAPTURE': {
      if (!sourceSender(sender, value) || !samePage(sender.url, value.config.source.url)) throw new Error('Message came from an unconnected channel.');
      if (message.version !== VERSION) throw new Error('Refresh Discord to update the capture script.');
      // Only publish accepted IDs to in-memory state after the durable write succeeds.
      // Otherwise a quota error could turn a retry into a false duplicate.
      const candidate = structuredClone(value);
      const result = acceptMessage(candidate, message);
      if (result.accepted) addActivity(candidate, `Captured ${result.message.id}.`);
      if (result.reason === 'duplicate-content') addActivity(candidate,`Duplicate ${message.id} suppressed (matches ${result.duplicateOf}).`);
      if (['text-too-long', 'queue-full', 'invalid-id'].includes(result.reason)) {
        addActivity(candidate, `Message rejected: ${result.reason}.`, 'warning');
      }
      if (!result.accepted && !['duplicate-content','text-too-long','queue-full','invalid-id'].includes(result.reason)) return {result};
      try { await save(candidate); }
      catch (error) {
        value.sourceStatus = 'Cannot save new messages: local storage is full or unavailable.';
        throw error;
      }
      Object.assign(value, candidate);
      return {result};
    }
    case 'PICK': {
      requireUi(sender);
      if (deliveryRunning) throw new Error('Wait for the current delivery before selecting a control.');
      if (!['input', 'send'].includes(message.kind)) throw new Error('Unknown picker.');
      const target = value.config.target;
      if (!target.tabId) throw new Error('Connect the AI chat first.');
      const tab = await chrome.tabs.get(target.tabId);
      if (!samePage(tab.url, target.url)) throw new Error('Return to the connected destination chat.');
      await ensureReceiver('target',target);
      await chrome.tabs.sendMessage(target.tabId, {type:'PICK', kind:message.kind,target});
      await chrome.tabs.update(target.tabId, {active:true});
      if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, {focused:true});
      return {};
    }
    case 'CHECK_TARGET': {
      requireUi(sender);
      const target = value.config.target;
      if (!target?.tabId) throw new Error('Connect the AI chat tab first.');
      const tab = await chrome.tabs.get(target.tabId);
      if (!samePage(tab.url, target.url)) throw new Error('The destination chat is on a different thread. Return to the connected thread or reconnect it.');
      if (tab.discarded || tab.frozen) throw new Error('The destination chat is frozen or unloaded. Open its tab, then check again.');
      await ensureReceiver('target',target);
      const result = await withTimeout(chrome.tabs.sendMessage(target.tabId, {type:'TARGET_INSPECT', target}), 2500);
      if (!result?.ok || !result.diagnostic) throw new Error(result?.error || 'The destination did not return connection details. Refresh its tab and reconnect.');
      return {diagnostic:result.diagnostic};
    }
    case 'PICK_RESULT': {
      if (!targetSender(sender, value)) throw new Error('Picker result came from another page.');
      if (!['input', 'send'].includes(message.kind) || typeof message.selector !== 'string' || message.selector.length > 2000) throw new Error('Invalid picker result.');
      const candidate = structuredClone(value);
      if (message.kind === 'send' && (typeof message.sendSignature !== 'string' || !message.sendSignature || message.sendSignature.length > 8000)) throw new Error('Select the actual Send control with text in the composer.');
      candidate.config.target[message.kind === 'input' ? 'inputSelector' : 'sendSelector'] = message.selector;
      candidate.config.target.sendSignature = message.kind === 'send' ? message.sendSignature : '';
      addActivity(candidate, `Selected AI chat ${message.kind === 'input' ? 'message box' : 'Send button'}.`);
      await commit(value,candidate);
      return {};
    }
    case 'REPAIR_QUEUE': {
      requireUi(sender);
      const candidate = structuredClone(value);
      const count = repairQueue(candidate);
      addActivity(candidate,`Queue repair: ${count} duplicate(s) retired.`);
      await commit(value,candidate);
      return {count};
    }
    case 'SKIP_PENDING': {
      requireUi(sender);
      const candidate = structuredClone(value);
      let count = 0;
      for (const item of candidate.queue) {
        if (item.status !== 'pending') continue;
        item.status = 'skipped'; item.note = 'Pending backlog skipped by user.'; count++;
      }
      addActivity(candidate,`Skipped ${count} pending message(s).`);
      await commit(value,candidate);
      return {count};
    }
    case 'ITEM_ACTION': {
      requireUi(sender);
      const candidate = structuredClone(value);
      const item = candidate.queue.find(x => x.id === message.id);
      if (!item) throw new Error('Message is no longer in the queue.');
      if (item.status === 'dispatching') throw new Error('Wait for the current delivery result.');
      if (['submitted','skipped'].includes(item.status)) throw new Error('This item is already complete.');
      if (message.action === 'complete') {
        if (!['review','staged'].includes(item.status)) throw new Error('Only staged or uncertain items can be marked complete.');
        item.status = 'submitted';
        item.note = 'Manually marked complete after checking the destination chat.';
      } else if (message.action === 'skip') {
        item.status = 'skipped'; item.note = 'Skipped by user.';
      } else if (message.action === 'retry') {
        if (!['review', 'staged'].includes(item.status)) throw new Error('Only staged or uncertain deliveries need a manual retry.');
        try { await withTimeout(chrome.tabs.sendMessage(value.config.target.tabId,{type:'FORGET_RECEIPT',id:item.id}),2500); } catch { /* Page may have reloaded. */ }
        item.status = 'pending'; item.nextAttemptAt = 0;
        item.note = 'Retry requested after user checked the destination chat.';
      } else throw new Error('Unknown action.');
      delete item.stagedText; delete item.stagedTarget; delete item.emptySignatures;
      await commit(value,candidate);
      return {};
    }
    default: throw new Error('Unknown extension message.');
  }
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse) => {
  const operation = message.type === 'DELIVER_NEXT'
    ? Promise.resolve().then(async () => {
      requireUi(sender);
      if (!['fill','send'].includes(message.mode)) throw new Error('Choose fill or send.');
      return {outcome:await deliverNext(message.mode,message.expectedId)};
    })
    : serialize(() => handle(message,sender));
  operation.then(result => {
    if (['CAPTURE','SET_CONFIG','START','ITEM_ACTION','SOURCE_HEARTBEAT','REPAIR_QUEUE','SKIP_PENDING'].includes(message.type)) {
      kick();
    }
    try { sendResponse({ok:true,...result}); } catch { /* The popup can close while saving. */ }
  }).catch(error => {
    try { sendResponse({ok:false,error:error.message}); } catch { /* Requesting page closed. */ }
  });
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'mdc-delivery') kick();
});
async function setup() {
  await state();
  await chrome.alarms.create('mdc-delivery', {periodInMinutes:0.5});
}
chrome.runtime.onInstalled.addListener(() => serialize(setup).catch(() => {}));
chrome.runtime.onStartup.addListener(() => serialize(async () => {
  const value = await state();
  value.config.enabled = false;
  value.sourceStatus = 'Browser restarted. Reconnect tabs and start a new session.';
  await save(value);
  await setup();
}).catch(() => {}));
