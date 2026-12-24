(() => {
  if (globalThis.__mdcDom?.version === '0.3.1') return;
  const ROWS = '[id^="chat-messages-"], [data-list-item-id^="chat-messages___"]';
  const clean = value => String(value ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  function textOf(root) {
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
      if (!(node instanceof Element)) return '';
      if (node.matches('button, script, style, [aria-hidden="true"]')) return '';
      if (node.tagName === 'BR') return '\n';
      if (node.tagName === 'IMG') return node.matches('[data-type="emoji"], [class*="emoji"]') ? node.getAttribute('alt') || '' : '';
      const content = Array.from(node.childNodes, walk).join('');
      return /^(DIV|P|PRE|LI|BLOCKQUOTE)$/.test(node.tagName) ? content + '\n' : content;
    }
    return clean(walk(root));
  }
  // Discord's canonical message ID belongs to the message row AND its
  // message-content-ID body. Never infer identity from an arbitrary suffix.
  const rowPattern = /^chat-messages-(?:(\d{15,22})-)?(\d{15,22})$/;
  function rowIdentity(row) {
    const ids = [];
    const id = row.id && row.id.match(rowPattern);
    if (id) ids.push(id[2]);
    const list = row.getAttribute('data-list-item-id') || '';
    const listId = list.match(/^chat-messages___(?:chat-messages-(?:\d{15,22}-)?)?(\d{15,22})$/);
    if (listId) ids.push(listId[1]);
    return ids.length && ids.every(value => value === ids[0]) ? ids[0] : null;
  }
  function owner(node) {
    for (let current = node; current; current = current.parentElement) {
      const id = rowIdentity(current);
      if (id) return id;
    }
    return null;
  }
  const EMBEDS = '[class*="embedTitle"], [class*="embedDescription"], [class*="embedFieldName"], [class*="embedFieldValue"]';
  function owned(row, selector, id) {
    return [...row.querySelectorAll(selector)].filter(el => owner(el) === id);
  }
  function extract(row) {
    const id = rowIdentity(row);
    if (!id) return null;
    const body = owned(row, `[id="message-content-${id}"]`, id)[0];
    // A mismatched body under a candidate row is not this row's message.
    // In particular a wrapper around another real row cannot borrow its text.
    const chunks = body ? [textOf(body)] : [];
    for (const embed of owned(row, EMBEDS, id)) {
      if (body?.contains(embed)) continue;
      const parent = embed.parentElement?.closest(EMBEDS);
      if (parent && owner(parent) === id) continue;
      const text = textOf(embed);
      if (text) chunks.push(text);
    }
    let author = '';
    for (let current = row, i = 0; current && i < 30; i++, current = current.previousElementSibling) {
      const currentId = rowIdentity(current);
      if (!currentId) continue;
      author = owned(current, `[id="message-username-${currentId}"]`, currentId)[0]?.textContent?.trim() || '';
      if (author) break;
    }
    return {id, text: chunks.filter(Boolean).join('\n\n'), author};
  }
  function rows(root = document) {
    const map = new Map();
    const candidates = [...root.querySelectorAll(ROWS)];
    if (root instanceof Element && root.matches(ROWS)) candidates.unshift(root);
    for (const row of candidates) {
      const item = extract(row);
      if (!item) continue;
      const prior = map.get(item.id);
      if (!prior || (!prior.item.text && item.text) || (item.text && item.author && !prior.item.author)) {
        map.set(item.id, {row, item});
      }
    }
    return [...map.values()];
  }
  function visible(el) {
    return el instanceof HTMLElement && el.getClientRects().length > 0
      && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
  }
  function unique(selector, predicate = visible) {
    const matches = [...document.querySelectorAll(selector)].filter(predicate);
    if (matches.length !== 1) throw new Error(`Selector matches ${matches.length} usable elements. Use the picker to select one.`);
    return matches[0];
  }
  const EDITABLES = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]';
  function editableRoot(el) {
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ['text','search'].includes(el.type))) return el;
    if (!el.isContentEditable) return null;
    let root = el;
    while (root.parentElement?.isContentEditable) root = root.parentElement;
    return root;
  }
  function usableComposer(el) {
    return visible(el) && !el.disabled && !el.readOnly;
  }
  // Provider hints prefer stable semantic attributes, never generated class names.
  // A selector is only a hint: the resolved, visible editor must still be unique.
  const PROVIDER_INPUTS = {
    chatgpt: ['#prompt-textarea', '[data-testid="prompt-textarea"]'],
    claude: ['[data-testid="chat-input"]', '.tiptap[contenteditable="true"]', '[contenteditable="true"][role="textbox"]'],
    grok: ['[data-testid="chat-input"]', 'textarea[aria-label="Ask Grok"]', 'textarea[placeholder]']
  };
  function composer(selector, provider) {
    let candidates;
    if (selector) {
      const selected = unique(selector, usableComposer);
      const root = editableRoot(selected);
      candidates = root ? [root] : [...selected.querySelectorAll(EDITABLES)].map(editableRoot);
    } else {
      for (const hint of PROVIDER_INPUTS[provider] || []) {
        const preferred = [...document.querySelectorAll(hint)].map(editableRoot);
        const usable = [...new Set(preferred)].filter(el => el && usableComposer(el));
        if (usable.length > 1) throw new Error('Several provider message boxes found. Select the intended composer.');
        if (usable.length === 1) return usable[0];
      }
      candidates = [...document.querySelectorAll(EDITABLES)].map(editableRoot);
    }
    const matches = [...new Set(candidates)].filter(el => el && usableComposer(el));
    if (matches.length !== 1) throw new Error(`Found ${matches.length} possible chat inputs. Select the message box with the picker.`);
    return matches[0];
  }
  // Empty rich-text editors can retain formatting sentinels and placeholder
  // nodes. Do not mistake those for a user's draft. ZWJ and ZWNJ are retained:
  // they carry meaning in emoji sequences and several written languages.
  const normalizeInputText = value => clean(value).replace(/[\u200B\u2060\uFEFF]/g, '').trim();
  function inputState(el) {
    const ignored = new Set();
    let hasRichContent = false;
    const valueBased = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
    const block = node => node instanceof Element && /^(DIV|P|PRE|LI|BLOCKQUOTE)$/.test(node.tagName);
    function childrenText(parent) {
      let text = '';
      for (const child of parent.childNodes) {
        const content = walk(child);
        if (content && block(child) && text && !text.endsWith('\n')) text += '\n';
        text += content;
      }
      return text;
    }
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
      if (!(node instanceof Element)) return '';
      for (const marker of ['data-slate-placeholder','data-slate-zero-width','data-lexical-placeholder','data-lexical-zero-width']) {
        if (node.hasAttribute(marker) && node.getAttribute(marker) !== 'false') { ignored.add(marker); return ''; }
      }
      if (node.matches('script, style, button, [aria-hidden="true"], [hidden]')) {
        ignored.add('non-message markup'); return '';
      }
      if (node.tagName === 'BR') return '\n';
      if (node.matches('img, video, audio, canvas, [data-slate-void="true"], [data-mention], [data-attachment]')) hasRichContent = true;
      if (node.tagName === 'IMG') return node.getAttribute('alt') || '';
      const text = childrenText(node);
      return block(node) && !text.endsWith('\n') ? text + '\n' : text;
    }
    const rawText = String(valueBased ? el.value : (el.innerText ?? el.textContent ?? ''));
    const text = normalizeInputText(valueBased ? el.value : childrenText(el));
    return {text, rawText, hasRichContent, ignoredMarkers:[...ignored]};
  }
  function hasAttachments(el, provider) {
    if (!['chatgpt','claude','grok'].includes(provider)) return false;
    const form = el.closest('form');
    if (!form) return false;
    return [...form.querySelectorAll('[data-testid="attachment"], [data-testid="attachment-preview"], [data-testid="file-attachment"], [data-testid="file-thumbnail"]')].some(visible);
  }
  function readInput(el) { return inputState(el).text; }
  function describeInput(el) {
    const info = inputState(el);
    const preview = text => text.slice(0, 160).replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g,
      char => '\\u' + char.codePointAt(0).toString(16).padStart(4, '0'));
    let selector = '';
    try { selector = selectorFor(el); } catch { /* Selector is supplementary. */ }
    return {
      element:el.tagName.toLowerCase(), selector,
      contentEditable:el.getAttribute('contenteditable'), role:el.getAttribute('role'),
      rawCharacters:info.rawText.length, rawPreview:preview(info.rawText),
      draftCharacters:info.text.length, draftPreview:preview(info.text),
      hasRichContent:info.hasRichContent, ignoredMarkers:info.ignoredMarkers
    };
  }
  function setInput(el, text) {
    // Keep the real composer focused until the application's editor model
    // catches up. Restoring a previous focus immediately can interrupt it.
    el.focus?.({preventScroll:true});
    const inputEvent = () => new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:text});
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype,'value').set.call(el,text);
      el.dispatchEvent(inputEvent());
      el.dispatchEvent(new Event('change',{bubbles:true}));
    } else if (el.isContentEditable) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      let notified = false;
      const onInput = () => { notified = true; };
      el.addEventListener('input',onInput);
      try {
        const inserted = document.execCommand('insertText',false,text);
        if (!inserted || readInput(el) !== normalizeInputText(text)) {
          throw new Error('This editor did not retain the inserted text. Check the composer.');
        }
        // Browser editing commands normally dispatch input. Notify the editor
        // once if no event was emitted; never paste or insert a second time.
        if (!notified) el.dispatchEvent(inputEvent());
      } finally { el.removeEventListener('input',onInput); }
    } else throw new Error('Select a textarea or editable chat composer.');
  }
  const CONTROLS = 'button, [role="button"], input[type="submit"]';
  function buttonLabel(el) {
    return [el.getAttribute('aria-label'),el.getAttribute('title'),el.textContent,el.tagName === 'INPUT' ? el.value : ''].filter(Boolean).join(' ').trim();
  }
  function controlInfo(el) {
    const labels = [el.getAttribute('aria-label'),el.getAttribute('title'),el.textContent,el.tagName === 'INPUT' ? el.value : ''].map(clean).filter(Boolean);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy && document.getElementById) for (const id of labelledBy.split(/\s+/)) {
      const label = clean(document.getElementById(id)?.textContent);
      if (label) labels.push(label);
    }
    // A static button id, type=submit or CSS path is not proof of Send.
    // The same element can alternate between Send and audio recording.
    const testId = el.getAttribute('data-testid') || '';
    // ChatGPT swaps the voice and submit controls. Include its explicit Send
    // marker in the fingerprint so a transition from voice is observable.
    const names = [el.getAttribute('data-icon'), testId === 'send-button' ? testId : ''];
    const shapes = [];
    for (const icon of el.querySelectorAll('svg, svg title, path, line, polyline, polygon, circle, rect, use, [data-icon]')) {
      let shown = true;
      for (let node = icon; node && node !== el; node = node.parentElement) {
        if (node.tagName.toLowerCase() === 'title') continue;
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' || node.hasAttribute('hidden')) { shown = false; break; }
      }
      if (!shown) continue;
      names.push(icon.getAttribute('data-icon'),icon.getAttribute('aria-label'),icon.getAttribute('class'),icon.tagName.toLowerCase() === 'title' ? icon.textContent : '');
      const geometry = ['d','points','x1','x2','y1','y2','cx','cy','r','x','y','width','height','href','xlink:href']
        .map(attr => [attr,icon.getAttribute(attr)]).filter(([,value])=>value!==null);
      shapes.push([icon.tagName.toLowerCase(),geometry]);
    }
    const semantic = [...labels,...names.filter(Boolean),testId].join(' ').replace(/[_-]/g,' ');
    const voice = /\b(mic(?:rophone)?|record(?:ing)?|listen(?:ing)?|dictat(?:e|ion)|voice|audio|stop|cancel)\b/i.test(semantic);
    const explicit = labels.some(label => /^(send|submit)(?:\s+(?:a\s+)?(?:message|prompt|chat|text))?$/i.test(label))
      || names.filter(Boolean).some(name => /\b(?:lucide[ -]send(?:[ -](?:horizontal|vertical))?|paper[ -]plane|icon[ -]send)\b/i.test(name));
    const signature = JSON.stringify([labels,names.filter(Boolean),shapes]);
    return {
      signature:signature.length <= 8000 && (labels.length || names.some(Boolean) || shapes.length) ? signature : '',
      label:labels.join(' / ').slice(0,160),
      voice,send:explicit && !voice,
      enabled:visible(el) && el.isConnected && !el.disabled && el.getAttribute('aria-disabled') !== 'true'
    };
  }
  function chatgptSend(el) {
    const info = controlInfo(el);
    // composer-submit-button is reused in empty/voice states; never trust its
    // ID alone. send-button is a state-specific provider marker.
    return !info.voice && (el.getAttribute('data-testid') === 'send-button' || info.send);
  }
  function chatgptCandidates(scoped) {
    const canonical = scoped.filter(el => el.getAttribute('data-testid') === 'send-button' && chatgptSend(el));
    return canonical.length ? canonical : scoped.filter(chatgptSend);
  }
  function candidateControls(selector,input,provider) {
    let scope = input.closest('form');
    if (!scope && provider && provider !== 'muse') {
      // Some providers place their composer in a non-form container. Search
      // the local composer ancestors, excluding broad document/body scopes.
      for (let node = input.parentElement; node && node !== document.body; node = node.parentElement) {
        if ([...node.querySelectorAll(CONTROLS)].some(el => visible(el) && (controlInfo(el).send || controlInfo(el).voice || (provider === 'chatgpt' && chatgptSend(el))))) {
          scope = node; break;
        }
      }
    }
    const scoped = [...(scope || (provider && provider !== 'muse' ? input : document)).querySelectorAll(CONTROLS)].filter(visible);
    // For ChatGPT the live semantic action wins over stored CSS selectors and
    // SVG fingerprints. Tooltips, icon geometry and DOM nodes can change.
    if (provider === 'chatgpt' || !selector) return {selected:null,scoped};
    const selected = [...document.querySelectorAll(selector)].filter(el=>el.matches(CONTROLS)&&visible(el));
    if (selected.length > 1) throw new Error('Send selector matches multiple controls. Reselect Send with a typed draft.');
    return {selected:selected[0]||null,scoped};
  }
  function emptySendSignatures(selector,input,provider) {
    const {selected,scoped} = candidateControls(selector,input,provider);
    const controls = selected ? [selected] : scoped;
    const signatures = [];
    for (const el of new Set(controls)) {
      const info = controlInfo(el);
      if (info.enabled && info.signature && (el === selected || info.send || info.voice || (provider === 'chatgpt' && chatgptSend(el)))) signatures.push(info.signature);
    }
    return [...new Set(signatures)].slice(0,32);
  }
  function sendButton(selector,input,calibratedSignature='',emptySignatures=[],provider) {
    const draft = inputState(input);
    if (!input.isConnected || !draft.text || draft.hasRichContent) throw new Error('The chat composer has no verified text. Send is not safe.');
    const {selected,scoped} = candidateControls(selector,input,provider);
    if (provider === 'chatgpt') {
      const candidates = chatgptCandidates(scoped);
      if (candidates.length > 1) throw new Error('Multiple ChatGPT Send controls found. Waiting for a unique composer Send button.');
      const candidate = candidates[0];
      if (candidate) {
        const info = controlInfo(candidate);
        if (info.enabled && info.signature && !emptySignatures.includes(info.signature)) return candidate;
        if (emptySignatures.includes(info.signature)) throw new Error('The chat control has not changed from its enabled empty-composer state.');
      }
      throw new Error('Waiting for a verified Send control in ChatGPT. The microphone will not be clicked.');
    }
    const isReady = el => {
      const info = controlInfo(el);
      return info.enabled && !info.voice && !!info.signature &&
        (calibratedSignature ? info.signature === calibratedSignature : info.send) &&
        !emptySignatures.includes(info.signature);
    };
    if (selected && isReady(selected)) return selected;
    // A selected microphone can disappear or change its accessible label.
    // Find a unique genuine Send control, not an arbitrary enabled button.
    const matches = scoped.filter(el => isReady(el));
    if (matches.length === 1 && (!selected || matches[0] === selected || controlInfo(selected).voice)) return matches[0];
    if (selected) {
      const current = controlInfo(selected);
      if (current.voice) throw new Error('The chat still has the microphone/audio control, not Send.');
      if (emptySignatures.includes(current.signature)) throw new Error('The chat control has not changed from its enabled empty-composer state.');
    }
    throw new Error('Waiting for a verified Send control. Reselect Send after typing an unsent draft if needed.');
  }
  function describeControl(selector,input,calibratedSignature='',provider) {
    const {selected,scoped} = candidateControls(selector,input,provider);
    const candidates = provider === 'chatgpt' ? chatgptCandidates(scoped) : [];
    if (candidates.length > 1) return {state:'unverified',enabled:false,calibrated:false,label:'Multiple ChatGPT Send controls'};
    const el = selected || candidates[0] || scoped.find(x => controlInfo(x).send) || scoped.find(x => controlInfo(x).voice);
    if (!el) return {state:'unidentified',enabled:false,calibrated:false,label:''};
    const info = controlInfo(el);
    const calibrated = !!calibratedSignature && info.signature === calibratedSignature;
    return {state:info.voice?'audio/microphone':(provider === 'chatgpt' ? chatgptSend(el) : info.send||calibrated)?'send':'unverified',enabled:info.enabled,calibrated,label:info.label};
  }
  function busy() {
    return [...document.querySelectorAll('button, [role="button"]')]
      .some(el => visible(el) && (['stop-button','stop-generation','stop-generating'].includes(el.getAttribute('data-testid')) || /^(stop generating|stop response|stop responding|stop generation|stop streaming|cancel response|stop recording|stop listening|stop)(\s|$)/i.test(buttonLabel(el))));
  }
  function selectorFor(el) {
    if (el.id) {
      const value = '#' + CSS.escape(el.id);
      if (document.querySelectorAll(value).length === 1) return value;
    }
    for (const attr of ['data-testid', 'aria-label', 'name']) {
      if (!el.hasAttribute(attr)) continue;
      const value = `${el.tagName.toLowerCase()}[${attr}=${JSON.stringify(el.getAttribute(attr))}]`;
      if (document.querySelectorAll(value).length === 1) return value;
    }
    const parts = [];
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const siblings = [...node.parentElement.children].filter(x => x.tagName === node.tagName);
      parts.unshift(node.tagName.toLowerCase() + (siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : ''));
      const selector = parts.join(' > ');
      if (document.querySelectorAll(selector).length === 1) return selector;
    }
    throw new Error('Could not generate a unique selector. Enter one in Advanced settings.');
  }
  globalThis.__mdcDom = {version:'0.3.1', ROWS, clean, textOf, rowIdentity, extract, rows, visible, composer, normalizeInputText, inputState, readInput, describeInput, setInput, hasAttachments, controlInfo, emptySendSignatures, describeControl, sendButton, busy, selectorFor};
})();
