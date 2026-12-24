(() => {
  const input=document.querySelector('#provider-composer textarea, #provider-composer [contenteditable="true"]');
  const send=document.getElementById('composer-submit-button') || document.getElementById('provider-action');
  const chatgpt=document.body.dataset.provider==='chatgpt';
  let renderCount=0;
  const stop=document.getElementById('provider-stop');
  const readyLabel=document.body.dataset.readyLabel;
  let committed='',timer,audioStarts=0,unrelatedClicks=0;
  const records=[];
  const read=()=>input instanceof HTMLTextAreaElement?input.value:input.innerText;
  const redraw=()=>{
    if(chatgpt){
      const ready=!!committed.trim();
      // Model a stable shared ID, changing state-specific test marker and
      // different SVG geometry between calibration and subsequent sends.
      send.setAttribute('data-testid',ready?'send-button':'voice-mode-button');
      send.innerHTML='<svg viewBox="0 0 24 24"><path d="M '+(++renderCount)+' 12 L 12 4 L 20 12"/></svg>';
    }else{
      send.setAttribute('aria-label',committed.trim()?readyLabel:'Start recording');
      send.textContent=committed.trim()?'Send':'Microphone';
    }
  };
  const clear=()=>{
    clearTimeout(timer);
    if(input instanceof HTMLTextAreaElement)input.value='';else input.textContent='';
    committed='';redraw();
  };
  input.addEventListener('input',()=>{
    const text=read();clearTimeout(timer);
    timer=setTimeout(()=>{committed=text;redraw();},450);
  });
  send.addEventListener('click',()=>{
    if(!committed.trim()){audioStarts++;return;}
    records.push(committed.trim());
    const article=document.createElement('article');article.className='received';article.textContent=committed.trim();
    document.getElementById('received').append(article);
    clear();stop.hidden=false;setTimeout(()=>{stop.hidden=true;},400);
  });
  document.getElementById('unrelated-send').addEventListener('click',()=>unrelatedClicks++);
  window.mockProvider={records,clear,setBusy(value){stop.hidden=!value;},get audioStarts(){return audioStarts;},get unrelatedClicks(){return unrelatedClicks;}};
  redraw();
})();
