(() => {
  if (globalThis.__mdcTarget === '0.3.1') return;
  globalThis.__mdcTarget = '0.3.1';
  const dom = globalThis.__mdcDom;
  const receipts = new Map();
  function record(id,result) {
    receipts.set(id,result);
    if (receipts.size > 5000) receipts.delete(receipts.keys().next().value);
  }
  let working = false;
  let cancelPicker = null;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function deliver(message) {
    if (message.version !== '0.3.1') return {status:'blocked',note:'Outdated delivery request. Reload the extension and refresh the destination chat.'};
    const receipt = receipts.get(message.id);
    if (receipt && !(receipt.status === 'staged' && message.resumeStaged)) return receipt;
    if (working || cancelPicker) return {status:'blocked',note:'Another delivery or control selection is running.'};
    if (location.href !== message.target.url) return {status:'blocked',note:'The destination chat is no longer on the selected thread.'};
    const expected = dom.normalizeInputText(message.text);
    if (!expected) return {status:'blocked',note:'Nothing to send: message text is empty.'};
    const provider = message.target.provider;
    const hasAttachments = el => Boolean(dom.hasAttachments?.(el,provider));
    let input;
    try { input = dom.composer(message.target.inputSelector,provider); }
    catch (error) { return {status:'blocked',note:error.message}; }
    if (dom.busy()) return {status:'blocked',note:'The destination chat is responding or recording. Waiting for the composer.'};
    const draft = dom.inputState(input);
    if (hasAttachments(input)) return {status:'blocked',note:'The destination composer contains an attachment. Remove it before forwarding.'};
    if (message.resumeStaged && (draft.hasRichContent || draft.text !== expected)) {
      const result = {status:'review',note:'The filled message was cleared or changed. Check the destination chat before continuing; nothing new was sent.'};
      record(message.id,result);
      return result;
    }
    if (!message.resumeStaged && (draft.text || draft.hasRichContent)) return {status:'blocked',note:draft.text
      ? `The destination chat composer contains a draft (${draft.text.length} characters). Check the destination chat connection first.`
      : 'The destination chat composer contains media or an embedded item.'};
    working = true;
    let clicked = false;
    let emptySignatures = message.emptySignatures || receipt?.emptySignatures || [];
    let insertionAttempted = Boolean(message.resumeStaged);
    const stage = note => {
      const result = {status:'staged',note,emptySignatures};
      record(message.id,result);
      return result;
    };
    const currentInput = () => {
      if (location.href !== message.target.url) throw new Error('The destination chat thread changed. Check delivery before continuing.');
      return dom.composer(message.target.inputSelector,provider);
    };
    const exact = el => el.isConnected && !hasAttachments(el) && !dom.inputState(el).hasRichContent && dom.readInput(el) === expected;
    try {
      if (!message.resumeStaged) {
        emptySignatures = dom.emptySendSignatures(message.target.sendSelector,input,provider);
        insertionAttempted = true;
        dom.setInput(input,message.text);
      }
      let send, previousControl = null, previousSignature = '', previousInput = null;
      let consecutiveText = 0;
      let why = 'Waiting for the destination chat to process the inserted text.';
      const readyDeadline = Date.now() + 5000;
      // An enabled microphone is not a Send button. Require exact text
      // retained by the live composer AND a positively identified Send state
      // that is distinct from any enabled empty-composer control.
      while (Date.now() < readyDeadline) {
        await wait(100);
        const current = currentInput();
        if (!exact(current)) {
          consecutiveText = 0; previousControl = null; previousInput = null;
          why = 'The destination chat has not retained the complete inserted text.';
          continue;
        }
        consecutiveText = current === previousInput ? consecutiveText + 1 : 1;
        previousInput = current;
        if (message.mode === 'fill' && consecutiveText >= 2) {
          return stage('Text is in the destination chat composer. Use Send filled message, or send manually and mark complete.');
        }
        if (dom.busy()) {
          previousControl = null;
          why = 'The destination chat is responding or recording. The text is staged.';
          continue;
        }
        try {
          const candidate = dom.sendButton(message.target.sendSelector,current,message.target.sendSignature,emptySignatures,provider);
          const signature = dom.controlInfo(candidate).signature;
          // Wait for the same ready control and exact text across two polls;
          // never click during asynchronous editor/control replacement.
          if (consecutiveText >= 2 && candidate === previousControl && signature === previousSignature) {
            // Re-resolve synchronously at the exact point of activation.
            const finalInput = currentInput();
            if (!exact(finalInput) || finalInput !== current || dom.busy()) {
              previousControl = null; continue;
            }
            const finalSend = dom.sendButton(message.target.sendSelector,finalInput,message.target.sendSignature,emptySignatures,provider);
            if (finalSend !== candidate || dom.controlInfo(finalSend).signature !== signature || !exact(finalInput) || dom.busy()) {
              previousControl = null; continue;
            }
            send = finalSend;
            break;
          }
          previousControl = candidate; previousSignature = signature;
        } catch (error) { why = error.message; previousControl = null; }
      }
      if (!send) {
        const current = currentInput();
        if (exact(current)) return stage(`${why} No control clicked; waiting safely with the text staged.`);
        const remaining = dom.inputState(current);
        if (!remaining.text && !remaining.hasRichContent && !hasAttachments(current)) return {status:'blocked',note:'The destination chat did not retain the inserted text; no Send was attempted.'};
        throw new Error('The destination chat composer text changed during insertion. Nothing was sent; check the draft.');
      }
      // Record uncertainty before clicking. Only this line can activate a
      // control, and it is reached exclusively after all readiness checks.
      record(message.id,{status:'review',note:'Send was activated. Check the destination chat before retrying.'});
      clicked = true;
      send.click();
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        await wait(100);
        if (location.href !== message.target.url) throw new Error('The chat URL changed after Send. Check delivery and reconnect.');
        let current;
        try { current = currentInput(); } catch { continue; }
        const cleared = dom.inputState(current);
        if (current.isConnected && !cleared.text && !cleared.hasRichContent) {
          const result = {status:'submitted',note:'Verified Send activated and the composer cleared. This is a UI acknowledgment, not a server receipt.'};
          record(message.id,result);
          return result;
        }
      }
      throw new Error('Send did not visibly clear the composer. Check the destination chat before retrying.');
    } catch (error) {
      let remaining;
      try { remaining = dom.inputState(currentInput()); } catch { /* Thread or editor changed. */ }
      if (!clicked && remaining && !remaining.text && !remaining.hasRichContent && !message.resumeStaged) {
        return {status:'blocked',note:`${error.message} No Send was attempted.`};
      }
      const result = {status:clicked || insertionAttempted ? 'review':'blocked',note:error.message};
      if (result.status === 'review') record(message.id,result);
      return result;
    } finally { working = false; }
  }

  function inspect(target) {
    const result = {url:location.href, composerFound:false, composerEmpty:false, busy:dom.busy(), sendFound:false, sendEnabled:false, note:''};
    if (location.href !== target.url) {
      result.note = 'The destination chat is on a different thread. Return to the connected thread or reconnect it.';
      return result;
    }
    let input;
    try {
      input = dom.composer(target.inputSelector,target.provider);
      result.composerFound = true;
      const draft = dom.inputState(input);
      result.composerEmpty = !draft.text && !draft.hasRichContent && !dom.hasAttachments?.(input,target.provider);
      result.composer = dom.describeInput(input);
    } catch (error) { result.note = error.message; return result; }
    try {
      result.control = dom.describeControl(target.sendSelector,input,target.sendSignature,target.provider);
      result.sendFound = result.control.state === 'send';
      result.sendEnabled = result.sendFound && result.control.enabled && !result.composerEmpty;
    } catch (error) { result.control = {state:'unverified',label:'',note:error.message}; }
    result.note = result.busy ? 'The destination chat is responding or recording. Delivery waits.'
      : result.control?.state === 'audio/microphone' ? 'The current control is microphone/audio, not Send. The extension will not click it.'
      : result.composerEmpty ? (target.provider === 'chatgpt' ? 'Message box found. ChatGPT Send is detected automatically once text appears.' : 'Message box found. Type an unsent test draft before selecting Send; the empty composer is never submitted.')
      : !result.sendFound ? 'Text found, but the Send state is not verified. Select the actual Send icon with the draft present.'
      : !result.sendEnabled ? 'Send is currently disabled. Delivery waits.'
      : 'Message box and Send state found.';
    return result;
  }

  function pick(kind,target) {
    cancelPicker?.();
    const banner = document.createElement('div');
    banner.textContent = kind === 'input'
      ? 'Discord to AI Agent: click the message box. Escape cancels.'
      : 'Discord to AI Agent: with an unsent draft typed, click the actual Send icon (not the microphone). Escape cancels.';
    Object.assign(banner.style, {position:'fixed', top:'12px', left:'12px', right:'12px', padding:'16px', background:'#172737', color:'white', zIndex:'2147483647', borderRadius:'8px', font:'14px system-ui', pointerEvents:'none'});
    const outline = document.createElement('div');
    Object.assign(outline.style, {position:'fixed', border:'3px solid #25b9b0', pointerEvents:'none', zIndex:'2147483646'});
    document.documentElement.append(banner, outline);
    const candidate = target => {
      const el = target?.closest(kind === 'input' ? 'textarea, input[type="text"], [contenteditable="true"], [contenteditable="plaintext-only"]' : 'button, [role="button"], input[type="submit"]');
      if (!el || kind !== 'input' || !el.isContentEditable) return el;
      let root = el;
      while (root.parentElement?.isContentEditable) root = root.parentElement;
      return root;
    };
    function move(event) {
      const el = candidate(event.target);
      if (!el) { outline.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      Object.assign(outline.style, {display:'block', left:r.left+'px', top:r.top+'px', width:r.width+'px', height:r.height+'px'});
    }
    function cleanup() {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('click', click, true);
      for (const type of ['pointerdown','pointerup','mousedown','mouseup']) document.removeEventListener(type,blockPointer,true);
      document.removeEventListener('keydown', key, true);
      banner.remove(); outline.remove(); cancelPicker = null;
    }
    function click(event) {
      const el = candidate(event.target);
      if (!el) return;
      event.preventDefault(); event.stopImmediatePropagation();
      try {
        const selector = dom.selectorFor(el);
        let sendSignature;
        if (kind === 'send') {
          const input = dom.composer(target?.inputSelector,target?.provider);
          const draft = dom.inputState(input);
          const info = dom.controlInfo(el);
          if (!draft.text || draft.hasRichContent) throw new Error('Type an unsent text draft first, then click Send. The microphone cannot be selected.');
          if (!info.enabled || info.voice || !info.signature || dom.busy()) throw new Error('This is not an enabled Send control. Wait for the Send icon to appear.');
          if (target?.provider === 'chatgpt' && dom.sendButton('',input,'',[],'chatgpt') !== el) {
            throw new Error('Select the active ChatGPT Send arrow in the message composer.');
          }
          sendSignature = info.signature;
        }
        chrome.runtime.sendMessage({type:'PICK_RESULT',kind,selector,sendSignature}).then(reply => {
          if (reply?.ok) cleanup();
          else banner.textContent = reply?.error || 'Selection was not saved.';
        }).catch(error => { banner.textContent = error.message; });
      } catch (error) { banner.textContent = error.message + ' Escape cancels.'; }
    }
    function blockPointer(event) {
      // Prevent the selected site's pointer handlers from recording audio or
      // submitting on pointerdown while the user is calibrating the control.
      if (candidate(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
    }
    function key(event) { if (event.key === 'Escape') cleanup(); }
    document.addEventListener('pointermove', move, true);
    document.addEventListener('click', click, true);
    for (const type of ['pointerdown','pointerup','mousedown','mouseup']) document.addEventListener(type,blockPointer,true);
    document.addEventListener('keydown', key, true);
    cancelPicker = cleanup;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'TARGET_PING') {
      sendResponse({version:'0.3.1'});
    }
    if (message.type === 'TARGET_INSPECT') {
      try { sendResponse({ok:true, diagnostic:inspect(message.target)}); }
      catch (error) { sendResponse({ok:false, error:error.message}); }
    }
    if (message.type === 'DELIVER') {
      deliver(message).then(sendResponse).catch(error => sendResponse({status:'review', note:error.message}));
      return true;
    }
    if (message.type === 'PICK') {
      pick(message.kind,message.target);
      sendResponse({ok:true});
    }
    if (message.type === 'FORGET_RECEIPT') {
      receipts.delete(message.id);
      sendResponse({ok:true});
    }
  });
})();
