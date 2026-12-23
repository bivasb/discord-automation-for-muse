(() => {
  let input = document.getElementById('muse-input');
  const params = new URL(location.href).searchParams;
  if (params.get('editor') === 'textarea') {
    const textarea = document.createElement('textarea');textarea.id=input.id;textarea.setAttribute('aria-label','Message Muse');input.replaceWith(textarea);input=textarea;
  }
  const records=JSON.parse(sessionStorage.getItem('mockMusePosts')||'[]');
  const stop=document.getElementById('stop');
  const send=document.getElementById('muse-send');
  const delay=Math.max(0,Number(params.get('delay')??350));
  let committed='',updateTimer,recording=false,audioStarts=0;
  const read=()=> 'value' in input ? input.value : input.innerText;
  function redraw() {
    const label=recording?'Stop recording':committed.trim()?'Send message':'Start recording';
    send.setAttribute('aria-label',label);
    send.textContent=recording?'Stop recording':committed.trim()?'Send':'Microphone';
    send.disabled=document.getElementById('disable-send').checked;
  }
  const clear=()=>{
    clearTimeout(updateTimer);committed='';recording=false;
    if('value' in input)input.value='';else input.textContent='';
    redraw();
  };
  input.addEventListener('input',()=>{
    const next=read();
    clearTimeout(updateTimer);
    updateTimer=setTimeout(()=>{committed=next;redraw();},delay);
  });
  function render(text){const message=document.createElement('article');message.className='message received';message.textContent=text;document.getElementById('received').append(message);}
  for(const record of records)render(record);
  document.getElementById('chat-form').onsubmit=event=>{
    event.preventDefault();
    if(send.disabled||document.getElementById('force-busy').checked)return;
    if(recording){recording=false;redraw();return;}
    // This is a mock microphone, not actual audio capture. Like Muse, the
    // same control starts recording until the app has committed editor text.
    const text=committed.trim();
    if(!text){audioStarts++;recording=true;redraw();return;}
    records.push(text);sessionStorage.setItem('mockMusePosts',JSON.stringify(records));render(text);
    if(!document.getElementById('keep-draft').checked)clear();
    stop.hidden=false;
    setTimeout(()=>{if(!document.getElementById('force-busy').checked)stop.hidden=true;},400);
  };
  document.getElementById('force-busy').onchange=event=>{stop.hidden=!event.target.checked;};
  document.getElementById('disable-send').onchange=redraw;
  window.mockMuse={records,clear,get audioStarts(){return audioStarts;},get committed(){return committed;}};
  redraw();
})();
