export const STORAGE_KEY = "museDiscordComms";
export const DEFAULT_THREAD = "";
export const MAX_TEXT = 16000;
export const MAX_QUEUE = 500;
export const MAX_SEEN = 10000;
export const VERSION = "0.3.0";
export const DUPLICATE_WINDOW_MS = 2000;
export const DISCORD_EPOCH = 1420070400000n;

export function initialState() {
  return {
    version: 2,
    extensionVersion: VERSION,
    revision: 0,
    duplicatesSuppressed: 0,
    seenBefore: 0,
    config: {
      enabled: false,
      mode: "queue",
      source: null,
      target: {url: DEFAULT_THREAD, provider: null, tabId: null, inputSelector: "", sendSelector: "", sendSignature: ""},
      includeMetadata: true
    },
    session: {startedAt: 0, epoch: "", baseline: []},
    queue: [],
    seen: [],
    activity: [],
    sourceStatus: "Not connected",
    lastCaptureAt: 0,
    sourceHeartbeatAt: 0
  };
}

export function canonicalUrl(value) {
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error("Use an HTTPS page or a localhost test page.");
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error("HTTP is supported only for localhost tests.");
  }
  if (url.username || url.password) throw new Error("URLs containing credentials are not supported.");
  return url.href;
}

export function samePage(a, b) {
  try { return canonicalUrl(a) === canonicalUrl(b); } catch { return false; }
}

export function isDiscordSource(value) {
  try {
    const u = new URL(value);
    return (u.protocol === "https:" && ['discord.com', 'ptb.discord.com', 'canary.discord.com'].includes(u.hostname)
      && /^\/channels\/(?:\d+|@me)\/\d+\/?$/.test(u.pathname))
      || (['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname.endsWith('/fixtures/discord.html'));
  } catch { return false; }
}

// Only explicit, existing conversations may receive forwarded messages.
export function targetProvider(value) {
  try {
    const u = new URL(canonicalUrl(value));
    if (['localhost','127.0.0.1'].includes(u.hostname)) {
      const fixture = u.pathname.match(/^\/fixtures\/(muse|chatgpt|claude|grok)\.html$/);
      return fixture?.[1] || null;
    }
    if (u.protocol !== 'https:' || u.port) return null;
    if (u.hostname === 'muse.ai' && /^\/thread\/[^/]+\/?$/.test(u.pathname)) return 'muse';
    if (['chatgpt.com','chat.openai.com'].includes(u.hostname) &&
        /^\/(?:g\/[^/]+\/)?c\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) return 'chatgpt';
    if (u.hostname === 'claude.ai' && /^\/chat\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) return 'claude';
    if (u.hostname === 'grok.com' && /^\/(?:chat|c)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) return 'grok';
    return null;
  } catch { return null; }
}
export const providerName = provider => ({muse:'Muse',chatgpt:'ChatGPT',claude:'Claude',grok:'Grok'}[provider] || 'AI chat');

export function snowflakeTime(id) {
  if (!/^\d{15,22}$/.test(String(id))) return NaN;
  return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

export function cleanText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}

export function addActivity(state, text, level = 'info') {
  state.activity.unshift({at: Date.now(), text, level});
  state.activity = state.activity.slice(0, 50);
}

// The snowflake is authoritative. A short secondary text check catches
// optimistic/alternate DOM identities and legacy captures. Distinct known
// authors and messages outside the two-second window remain independent.
function channelKey(value) {
  try {
    const url = new URL(value);
    return /^(discord\.com|ptb\.discord\.com|canary\.discord\.com)$/.test(url.hostname)
      ? url.pathname.replace(/\/$/, '') : url.href;
  } catch { return String(value ?? ''); }
}
function knownAuthor(value) {
  const author = cleanText(value);
  return author && author !== 'Unknown author' ? author : '';
}
export function duplicateContent(a, b) {
  const aa = knownAuthor(a.author), ba = knownAuthor(b.author);
  return Boolean(a.text && b.text && cleanText(a.text) === cleanText(b.text)
    && channelKey(a.sourceUrl) === channelKey(b.sourceUrl)
    && Math.abs(a.createdAt - b.createdAt) <= DUPLICATE_WINDOW_MS
    && (!aa || !ba || aa === ba));
}
function rememberId(state, id) {
  if (!state.seen.includes(id)) state.seen.push(id);
  if (state.seen.length > MAX_SEEN) {
    const removed = state.seen.splice(0,state.seen.length-MAX_SEEN);
    for (const old of removed) {
      const time = snowflakeTime(old);
      if (Number.isFinite(time)) state.seenBefore = Math.max(state.seenBefore || 0,time);
    }
  }
}
export function pruneQueue(state) {
  const completed = state.queue.filter(x => ['submitted', 'skipped'].includes(x.status));
  const keep = new Set(completed.slice(-100).map(x => x.id));
  state.queue = state.queue.filter(x => !['submitted', 'skipped'].includes(x.status) || keep.has(x.id));
}
// Repair existing queues before any delivery. Preserve every distinct
// submitted/uncertain item and never turn a possible send into a retry.
// Pending aliases of one another or of an already sent item are retired.
export function repairQueue(state) {
  let repaired = 0;
  const priority = {review:5, dispatching:5, staged:4, submitted:3, pending:2, skipped:1};
  const exact = new Map();
  for (const item of state.queue) {
    const prior = exact.get(item.id);
    if (prior) repaired++;
    if (!prior || priority[item.status] > priority[prior.status]) exact.set(item.id, item);
  }
  state.queue = [...exact.values()];
  const retained = state.queue.filter(x => ['submitted','staged','review','dispatching'].includes(x.status));
  for (const item of state.queue) {
    rememberId(state, item.id);
    if (item.status !== 'pending') continue;
    const prior = retained.find(x => duplicateContent(x,item));
    if (prior) {
      item.status = 'skipped';
      item.note = `Duplicate of ${prior.id}; suppressed during queue repair.`;
      item.nextAttemptAt = 0;
      repaired++;
    } else retained.push(item);
  }
  state.duplicatesSuppressed = (state.duplicatesSuppressed || 0) + repaired;
  return repaired;
}
export function migrateState(value) {
  const state = value || initialState();
  recoverInterrupted(state);
  if (state.version !== 2) {
    state.version = 2;
    state.revision = 0;
    state.duplicatesSuppressed = 0;
    state.seenBefore = 0;
    const count = repairQueue(state);
    state.config.enabled = false; // Do not replay a legacy backlog on upgrade.
    state.sourceStatus = 'Updated. Reconnect both tabs and start capture.';
    addActivity(state, `Queue audit: ${count} duplicate(s) retired. Delivery mode preserved; capture paused for upgrade.`);
  }
  // Preserve the queue, mode, and Muse calibration on a version upgrade.
  // Do not automatically resume sending until the user reconnects.
  if (state.extensionVersion !== VERSION) {
    state.extensionVersion = VERSION;
    state.config.enabled = false;
    state.config.target.provider = targetProvider(state.config.target.url);
    state.sourceStatus = 'Updated. Refresh and reconnect both tabs, then start capture.';
    addActivity(state,'Extension updated; automatic delivery paused.');
  }
  return state;
}

export function acceptMessage(state, raw, now = Date.now()) {
  if (!state.config.enabled) return {accepted: false, reason: 'paused'};
  if (raw.epoch !== state.session.epoch) return {accepted: false, reason: 'old-session'};
  const id = String(raw.id ?? '');
  const createdAt = snowflakeTime(id);
  if (!Number.isFinite(createdAt)) return {accepted: false, reason: 'invalid-id'};
  if (createdAt < state.session.startedAt - 1000 || createdAt > now + 30000) {
    return {accepted: false, reason: 'outside-session'};
  }
  if (createdAt <= (state.seenBefore || 0) || state.session.baseline.includes(id) || state.seen.includes(id) || state.queue.some(x => x.id === id)) return {accepted: false, reason: 'duplicate'};
  const text = cleanText(raw.text);
  if (!text) return {accepted: false, reason: 'no-text'};
  if (text.length > MAX_TEXT) return {accepted: false, reason: 'text-too-long'};
  const message = {
    id, text, author: cleanText(raw.author).slice(0, 200) || 'Unknown author',
    createdAt, capturedAt: now, sourceUrl: state.config.source.url,
    status: 'pending', note: '', nextAttemptAt: 0
  };
  const alias = state.queue.find(item => !item.note?.startsWith('Duplicate of ') && duplicateContent(item, message));
  if (alias) {
    rememberId(state, id);
    state.duplicatesSuppressed++;
    return {accepted:false, reason:'duplicate-content', duplicateOf:alias.id};
  }
  const unfinished = state.queue.filter(x => !['submitted', 'skipped'].includes(x.status));
  if (unfinished.length >= MAX_QUEUE) return {accepted:false, reason:'queue-full'};
  state.queue.push(message);
  rememberId(state, id);
  pruneQueue(state);
  state.lastCaptureAt = now;
  return {accepted: true, message};
}

export function formatMessage(item, includeMetadata) {
  if (!includeMetadata) return item.text;
  return [
    'Discord message',
    `Author: ${item.author}`,
    `Posted: ${new Date(item.createdAt).toISOString()}`,
    `Source: ${item.sourceUrl}/${item.id}`,
    '', item.text
  ].join('\n');
}

export function recoverInterrupted(state) {
  for (const item of state.queue) {
    if (item.status === 'dispatching') {
      item.status = 'review';
      item.note = 'Browser worker restarted during delivery. Check the destination chat before retrying.';
    }
  }
  return state;
}
