#!/usr/bin/env python3
"""Exercise the real extension in headless Chromium using local mock chats only.

Requires Python Playwright and Chromium. The disposable test copy is pre-granted
localhost access so the test does not need to operate a Chrome permission dialog.
The shipped manifest still requests site access interactively on Connect.
"""
import functools
import http.server
import json
from pathlib import Path
import shutil
import tempfile
import threading
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    results = []
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f'http://127.0.0.1:{server.server_address[1]}'
    started = time.monotonic()
    try:
        with tempfile.TemporaryDirectory(prefix='mdc-browser-test-') as temporary:
            temporary = Path(temporary)
            extension = temporary / 'extension'
            shutil.copytree(ROOT / 'extension', extension)
            manifest_path = extension / 'manifest.json'
            manifest = json.loads(manifest_path.read_text())
            manifest['host_permissions'] = ['http://127.0.0.1/*']
            manifest_path.write_text(json.dumps(manifest))
            with sync_playwright() as playwright:
                bundled = Path(playwright.chromium.executable_path)
                executable = str(bundled) if bundled.is_file() else shutil.which('chromium') or shutil.which('google-chrome')
                browser = playwright.chromium.launch_persistent_context(
                    str(temporary / 'profile'), executable_path=executable,
                    headless=True, args=[f'--disable-extensions-except={extension}', f'--load-extension={extension}', '--no-sandbox'],
                    ignore_default_args=['--disable-extensions'],
                    viewport={'width':1100, 'height':850}
                )
                worker = browser.service_workers[0] if browser.service_workers else browser.wait_for_event('serviceworker')
                extension_id = worker.url.split('/')[2]
                source = browser.new_page()
                target = browser.new_page()
                controls = browser.new_page()
                source_url = base + '/fixtures/discord.html'
                target_url = base + '/fixtures/muse.html'
                source.goto(source_url)
                target.goto(target_url)
                controls.goto(f'chrome-extension://{extension_id}/ui/popup.html')
                errors = []
                for page in [source, target, controls]:
                    page.on('pageerror', lambda error: errors.append(str(error)))

                def command(payload):
                    reply = controls.evaluate('(message) => chrome.runtime.sendMessage(message)', payload)
                    assert reply and reply.get('ok'), reply
                    return reply

                def state():
                    return command({'type':'GET_STATE'})['state']

                def until(predicate, description, timeout=12):
                    deadline = time.monotonic() + timeout
                    while time.monotonic() < deadline:
                        current = state()
                        if predicate(current):
                            return current
                        controls.wait_for_timeout(100)
                    raise AssertionError(f'Timeout: {description}\n{json.dumps(state(), indent=2)}')

                def check(name):
                    results.append(name)
                    print('PASS', name, flush=True)

                def tab_id(url):
                    return controls.evaluate('async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id', url)

                def connect(role, url):
                    command({'type':'CONNECT', 'role':role, 'url':url, 'tabId':tab_id(url)})

                def config(mode):
                    current = state()['config']['target']
                    command({'type':'SET_CONFIG', 'mode':mode, 'includeMetadata':False,
                             'inputSelector':current['inputSelector'], 'sendSelector':current['sendSelector']})

                def post(text, image=False, at=None):
                    return source.evaluate('arg => window.mockDiscord.post(arg.text, arg.image, arg.at ?? Date.now())', {'text':text, 'image':image, 'at':at})

                def item_status(message_id, status):
                    return until(lambda s: any(x['id'] == message_id and x['status'] == status for x in s['queue']), f'{message_id} becomes {status}')

                def complete(message_id):
                    command({'type':'ITEM_ACTION', 'id':message_id, 'action':'complete'})

                connect('source', source_url)
                connect('target', target_url)
                assert state()['config']['mode'] == 'queue'
                controls.locator('#mode').select_option('fill')
                until(lambda s: s['config']['mode'] == 'fill', 'dropdown saves fill mode immediately')
                controls.reload()
                controls.wait_for_function('document.getElementById("mode").value === "fill"')
                controls.locator('#mode').select_option('queue')
                until(lambda s: s['config']['mode'] == 'queue', 'dropdown saves queue mode immediately')
                check('delivery dropdown saves on change and survives reopening the controls')
                command({'type':'START'})
                controls.wait_for_timeout(450)
                assert state()['queue'] == []
                check('startup excludes existing messages; default is queue-only')

                caption = post('Screenshot caption\nPreserve this exact text: 600C @ 2.35.', True)
                item_status(caption, 'pending')
                assert state()['queue'][0]['text'] == 'Screenshot caption\nPreserve this exact text: 600C @ 2.35.'
                assert target.locator('.received').count() == 0
                check('captures caption text, ignores screenshot attachment, does not send in queue mode')

                image = post('', True)
                old = post('Old history', at=int(time.time()*1000)-86400000)
                controls.wait_for_timeout(700)
                assert len(state()['queue']) == 1
                assert all(x['id'] not in [image,old] for x in state()['queue'])
                check('ignores image-only and historical posts')

                source.evaluate('id => { const item = window.mockDiscord.records.find(x => x.id === id); window.mockDiscord.render(item); document.getElementById("message-content-" + id).textContent = "Edited text"; }', caption)
                controls.wait_for_timeout(600)
                assert len(state()['queue']) == 1
                check('scroll reinsertion and edits do not duplicate captured messages')

                removed = post('Capture me before my row leaves the page.')
                source.evaluate('id => document.querySelector(`[id$="-${id}"]`).remove()', removed)
                item_status(removed, 'pending')
                check('captures a newly inserted row even when immediately removed from the DOM')

                command({'type':'PICK','kind':'input'})
                target.locator('#muse-input').click()
                until(lambda s: s['config']['target']['inputSelector'] == '#muse-input', 'input picker saves selector')
                target.locator('#muse-input').fill('Unsent calibration draft')
                target.locator('#muse-send[aria-label="Send message"]').wait_for()
                command({'type':'PICK','kind':'send'})
                target.locator('#muse-send').click()
                until(lambda s: s['config']['target']['sendSelector'] == '#muse-send', 'send picker saves selector')
                assert target.locator('.received').count() == 0
                assert target.evaluate('window.mockMuse.audioStarts') == 0
                target.evaluate('window.mockMuse.clear()')
                check('element pickers configure input and Send without posting')

                command({'type':'DELIVER_NEXT','mode':'fill'})
                item_status(caption, 'staged')
                assert target.locator('#muse-input').inner_text() == 'Screenshot caption\nPreserve this exact text: 600C @ 2.35.'
                assert target.locator('.received').count() == 0
                target.locator('#muse-send[aria-label="Send message"]').wait_for()
                target.locator('#muse-send').click()
                complete(caption)
                target.wait_for_timeout(500)
                command({'type':'DELIVER_NEXT','mode':'send'})
                item_status(removed, 'submitted')
                assert target.locator('.received').count() == 2
                check('fills rich-text composer for manual send and forwards the next message automatically')

                source.reload()
                controls.wait_for_timeout(750)
                assert len(state()['queue']) == 2
                config('send')
                fresh = post('New message after source reload.')
                item_status(fresh,'submitted')
                assert target.locator('.received').count() == 3
                check('source reload preserves deduplication and resumes new-message capture')

                target.wait_for_timeout(500)
                target.locator('#muse-input').fill('An existing user draft')
                blocked = post('Wait until the existing draft is cleared.')
                until(lambda s: any(x['id']==blocked and 'draft' in x['note'] for x in s['queue']), 'existing draft blocks forwarding')
                assert target.locator('#muse-input').inner_text() == 'An existing user draft'
                target.evaluate('window.mockMuse.clear()')
                command({'type':'DELIVER_NEXT','mode':'send'})
                item_status(blocked,'submitted')
                check('does not overwrite a user draft; queued text can be sent after clearing it')

                target.wait_for_timeout(500)
                target.locator('#force-busy').check()
                busy = post('Wait until Muse finishes responding.')
                until(lambda s: any(x['id']==busy and 'responding' in x['note'] for x in s['queue']), 'Muse busy blocks forwarding')
                target.locator('#force-busy').uncheck()
                command({'type':'DELIVER_NEXT','mode':'send'})
                item_status(busy,'submitted')
                check('queues new messages while Muse is busy')

                target.wait_for_timeout(500)
                target.goto(target_url + '?other-thread=1')
                wrong_thread = post('Only send to the selected thread.')
                until(lambda s: any(x['id']==wrong_thread and 'another page' in x['note'] for x in s['queue']), 'wrong thread blocks forwarding')
                before = target.locator('.received').count()
                target.goto(target_url)
                command({'type':'DELIVER_NEXT','mode':'send'})
                item_status(wrong_thread,'submitted')
                assert target.locator('.received').count() == before + 1
                check('refuses to send after the destination URL changes')

                target.wait_for_timeout(500)
                target.locator('#keep-draft').check()
                uncertain = post('An uncertain send must not be retried automatically.')
                item_status(uncertain,'review')
                sent_count = target.locator('.received').count()
                command({'type':'DELIVER_NEXT','mode':'send'})
                assert target.locator('.received').count() == sent_count
                complete(uncertain)
                target.locator('#keep-draft').uncheck()
                target.evaluate('window.mockMuse.clear()')
                check('uncertain Send outcomes require review and are not automatically duplicated')

                command({'type':'PAUSE'})
                paused = post('Posted during pause; skip this.')
                controls.wait_for_timeout(500)
                assert all(x['id'] != paused for x in state()['queue'])
                command({'type':'START'})
                controls.wait_for_timeout(450)
                assert all(x['id'] != paused for x in state()['queue'])
                check('pause stops capture; restarting excludes posts that arrived during pause')

                target.goto(target_url + '?editor=textarea')
                connect('target', target_url + '?editor=textarea')
                config('send')
                command({'type':'START'})
                textarea = post('Textarea editor\nkeeps line breaks too.')
                item_status(textarea,'submitted')
                assert target.locator('.received').last.inner_text() == 'Textarea editor\nkeeps line breaks too.'
                check('supports textarea composers as well as contenteditable composers')

                # Reproduce the alternate-ID and nested-row regression with a live DOM.
                target.wait_for_timeout(500)
                config('queue')
                before = len(state()['queue'])
                before_sends = target.locator('.received').count()
                canonical = post('Duplicate audit: one text, two IDs.')
                alias = post('Duplicate audit: one text, two IDs.')
                source.evaluate("""id => {
                    const row = document.querySelector('[id$="-'+id+'"]');
                    const wrapper = document.createElement('li');
                    const now = BigInt(Date.now());
                    const other = (((now-1420070400000n)<<22n)+999n).toString();
                    wrapper.id = 'chat-messages-100000000000000000-'+other;
                    row.replaceWith(wrapper);
                    wrapper.append(row);
                }""", canonical)
                item_status(canonical,'pending')
                controls.wait_for_timeout(600)
                assert len(state()['queue']) == before + 1, state()['queue']
                assert state()['duplicatesSuppressed'] >= 1
                assert all(x['id'] != alias for x in state()['queue'])
                config('send')
                item_status(canonical,'submitted')
                assert target.locator('.received').count() == before_sends + 1
                check('nested rows and distinct-ID text aliases result in exactly one send')

                assert target.evaluate('window.mockMuse.audioStarts') == 0
                check('shared microphone/Send control never entered simulated audio mode')
                # Exercise three different provider composer layouts with the same loaded extension,
                # same Discord source, and one shared queue. No live chat services are contacted.
                for provider in ['chatgpt', 'claude', 'grok']:
                    chat = browser.new_page()
                    chat.on('pageerror', lambda error: errors.append(str(error)))
                    chat_url = base + '/fixtures/' + provider + '.html'
                    chat.goto(chat_url)
                    connect('target', chat_url)
                    assert state()['config']['target']['provider'] == provider
                    assert not state()['config']['enabled']
                    assert state()['config']['target']['inputSelector'] == ''
                    assert state()['config']['target']['sendSignature'] == ''
                    if provider == 'chatgpt':
                        chat.locator('#prompt-textarea').fill('Unsent calibration draft')
                        chat.locator('[data-testid="send-button"]').wait_for()
                        command({'type':'PICK','kind':'send'})
                        chat.locator('[data-testid="send-button"] svg').click()
                        until(lambda s: bool(s['config']['target']['sendSignature']), 'ChatGPT selector saved')
                        assert chat.locator('.received').count() == 0
                        chat.evaluate('window.mockProvider.clear()')
                        check('ChatGPT icon-only Send calibration saves without sending or starting voice')
                    config('send')
                    command({'type':'START'})
                    chat.evaluate('window.mockProvider.setBusy(true)')
                    a = post('Synthetic ' + provider + ' first')
                    b = post('Synthetic ' + provider + ' second')
                    until(lambda s: all(any(x['id']==i and x['status']=='pending' for x in s['queue']) for i in [a,b]), provider + ' saves burst while busy')
                    assert chat.locator('.received').count() == 0
                    chat.evaluate('window.mockProvider.setBusy(false)')
                    item_status(a,'submitted')
                    item_status(b,'submitted')
                    assert chat.evaluate('window.mockProvider.records') == ['Synthetic '+provider+' first','Synthetic '+provider+' second']
                    assert chat.evaluate('window.mockProvider.audioStarts') == 0
                    assert chat.evaluate('window.mockProvider.unrelatedClicks') == 0
                    assert chat.locator('#unrelated-editor').input_value() == ''
                    check(provider + ': shared queue, automatic composer detection, busy retry, ordered sends, no microphone or unrelated click')
                    chat.close()
                assert not errors, errors
                check('no uncaught page errors in extension controls or fixtures')
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    report = {'passed':len(results), 'durationSeconds':round(time.monotonic()-started,2), 'checks':results,
              'scope':'Real unpacked MV3 extension in headless Chromium against localhost fixtures. Live Discord/chatbot sites and permission prompts not tested.'}
    output = ROOT / 'test-results'
    output.mkdir(exist_ok=True)
    (output / 'browser-smoke.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__ == '__main__':
    main()
