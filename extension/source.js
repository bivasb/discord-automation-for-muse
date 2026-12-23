(() => {
  const VERSION = '0.2.1';
  if (globalThis.__mdcSource?.version === VERSION) return;
  globalThis.__mdcSource?.dispose?.();
  const dom = globalThis.__mdcDom;
  let config = null, epoch = '', startedAt = 0, revision = -1, seenBefore = 0;
  let observer, heartbeat, polling = false, disposed = false, watching = false;
  const seen = new Set();
  const pending = new Map();
  const request = payload => chrome.runtime.sendMessage(payload);
  const currentPage = () => config?.source?.url === location.href;
  const idTime = id => Number((BigInt(id) >> 22n) + 1420070400000n);
  function clearPending() {
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
  }
  async function flush(id) {
    const entry = pending.get(id);
    if (!entry || entry.sending || !config?.enabled || !currentPage() || disposed) return;
    const capturedEpoch = epoch;
    entry.sending = true;
    try {
      const reply = await request({type:'CAPTURE', ...entry.item, epoch:capturedEpoch, version:VERSION});
      if (disposed || epoch !== capturedEpoch || pending.get(id) !== entry) return;
      if (!reply?.ok) throw new Error(reply?.error || 'Could not save the message.');
      const reason = reply.result.reason;
      if (reason === 'queue-full') { entry.sending = false; return; }
      pending.delete(id);
      if (reply.result.accepted || ['duplicate','duplicate-content','text-too-long','invalid-id','outside-session'].includes(reason)) seen.add(id);
      // Do not permanently mark a paused, empty or old-session capture as seen.
    } catch {
      if (pending.get(id) === entry) entry.sending = false;
    }
  }
  function remember(item) {
    if (!item.text || !config?.enabled || !currentPage() || seen.has(item.id) || (idTime(item.id) < startedAt - 1000 || idTime(item.id) <= seenBefore)) return;
    const old = pending.get(item.id);
    if (old?.sending) return;
    if (old && old.item.text === item.text && old.item.author === item.author) return;
    if (old) clearTimeout(old.timer);
    const entry = {item, firstAt: old?.firstAt || Date.now(), sending: false};
    pending.set(item.id, entry);
    entry.timer = setTimeout(() => flush(item.id), Math.min(350, Math.max(0, 1800 - (Date.now() - entry.firstAt))));
  }
  function scan() {
    for (const {item} of dom.rows()) remember(item);
  }
  function attach() {
    observer?.disconnect();
    watching = false;
    if (!config?.enabled || !currentPage() || disposed) return;
    observer = new MutationObserver(mutations => {
      const changed = new Map();
      const collect = item => {
        if (!item?.text) return;
        const prior = changed.get(item.id);
        if (!prior || item.author || !prior.author) changed.set(item.id, item);
      };
      for (const mutation of mutations) {
        const parent = mutation.target.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target.parentElement;
        for (let row = parent?.closest(dom.ROWS); row; row = row.parentElement?.closest(dom.ROWS)) collect(dom.extract(row));
        for (const node of [...mutation.addedNodes, ...mutation.removedNodes]) {
          if (!(node instanceof Element)) continue;
          for (const {item} of dom.rows(node)) collect(item);
        }
      }
      for (const item of changed.values()) remember(item);
    });
    observer.observe(document.body, {childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:['id','data-list-item-id']});
    watching = true;
    scan();
  }
  function apply(state) {
    if (disposed || !state || state.revision < revision) return;
    const changed = epoch !== state.session.epoch;
    const wasWatching = watching;
    config = state.config;
    epoch = state.session.epoch;
    startedAt = state.session.startedAt;
    revision = state.revision;
    seenBefore = state.seenBefore || 0;
    if (changed) {
      seen.clear();
      clearPending();
    }
    if (seen.size > 15000) for (const id of seen) if (idTime(id) <= seenBefore) seen.delete(id);
    for (const id of [...state.seen, ...state.session.baseline]) {
      seen.add(id);
      const entry = pending.get(id);
      if (entry) { clearTimeout(entry.timer); pending.delete(id); }
    }
    if (!config.enabled || !currentPage()) { observer?.disconnect(); watching = false; clearPending(); }
    else if (changed || !wasWatching) attach();
    else scan();
  }
  function listener(message, _sender, sendResponse) {
    if (message.type === 'SOURCE_PING') sendResponse({version:VERSION});
    else if (message.type === 'SOURCE_BASELINE') sendResponse({ids:dom.rows().map(x => x.item.id), version:VERSION});
    else if (message.type === 'SOURCE_APPLY') { apply(message.state); sendResponse({ok:true, version:VERSION}); }
  }
  chrome.runtime.onMessage.addListener(listener);
  async function tick() {
    if (polling || disposed) return;
    polling = true;
    try {
      const reply = await request({type:'SOURCE_HEARTBEAT', version:VERSION, url:location.href, hasMessageList:dom.rows().length > 0});
      if (reply?.ok && reply.state) {
        apply(reply.state);
        for (const id of pending.keys()) {
          const entry = pending.get(id);
          if (Date.now() - entry.firstAt >= 350) flush(id);
        }
      } else { observer?.disconnect(); watching = false; }
    } catch {
      observer?.disconnect();
      watching = false;
      if (!chrome.runtime?.id) dispose();
      else config = null; // Reattach and rescan on the next successful heartbeat.
    } finally { polling = false; }
  }
  function dispose() {
    disposed = true;
    observer?.disconnect();
    clearInterval(heartbeat);
    clearPending();
    chrome.runtime.onMessage.removeListener(listener);
  }
  globalThis.__mdcSource = {version:VERSION, dispose};
  tick();
  heartbeat = setInterval(tick, 5000);
})();
