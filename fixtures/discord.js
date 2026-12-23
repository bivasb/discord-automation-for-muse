(() => {
  let sequence = 0n;
  const list = document.getElementById('messages');
  const records = JSON.parse(sessionStorage.getItem('mockDiscordPosts') || '[]');
  function id(at = Date.now()) { return (((BigInt(at) - 1420070400000n) << 22n) + sequence++).toString(); }
  function save() { sessionStorage.setItem('mockDiscordPosts', JSON.stringify(records)); }
  function render(item) {
    const li = document.createElement('li'); li.id = `chat-messages-100000000000000000-${item.id}`; li.className = 'message';
    li.setAttribute('data-list-item-id', `chat-messages___${item.id}`);
    const author = document.createElement('span'); author.id = `message-username-${item.id}`; author.className = 'username'; author.textContent = item.author || 'Test Author';
    const body = document.createElement('div'); body.id = `message-content-${item.id}`; body.className = 'message-body'; body.textContent = item.text;
    li.append(author, body);
    if (item.image) { const attachment = document.createElement('div'); attachment.className = 'attachment'; attachment.setAttribute('role','img'); attachment.setAttribute('aria-label','Screenshot attachment'); attachment.textContent = 'Screenshot attachment'; li.append(attachment); }
    list.append(li); list.scrollTop = list.scrollHeight;
    return li;
  }
  function post(text, image = false, at = Date.now()) {
    const item = {id:id(at), text, image}; records.push(item); save(); render(item); return item.id;
  }
  for (const item of records) render(item);
  if (!records.length) post('Existing post: this must not be forwarded on startup.', false, Date.now() - 60000);
  document.getElementById('add-text').onclick = () => post(document.getElementById('draft').value);
  document.getElementById('add-caption').onclick = () => post(document.getElementById('draft').value, true);
  document.getElementById('add-image').onclick = () => post('', true);
  document.getElementById('add-old').onclick = () => post('Historical post: ignore me.', false, Date.now() - 86400000);
  document.getElementById('duplicate').onclick = () => { if (records.length) render(records.at(-1)); };
  document.getElementById('remove').onclick = () => list.lastElementChild?.remove();
  window.mockDiscord = {post, records, render};
})();
