(() => {
  const input=document.querySelector('#provider-composer textarea, #provider-composer [contenteditable="true"]');
  const send=document.getElementById('provider-action');
  const stop=document.getElementById('provider-stop');
  const readyLabel=document.body.dataset.readyLabel;
  let committed='',timer,audioStarts=0,unrelatedClicks=0;
  const records=[];
  const read=()=>input instanceof HTMLTextAreaElement?input.value:input.innerText;
  const redraw=()=>{
    send.setAttribute('aria-label',committed.trim()?readyLabel:'Start recording');
    send.textContent=committed.trim()?'Send':'Microphone';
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
