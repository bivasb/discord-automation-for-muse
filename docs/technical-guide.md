# Discord Automation for Muse

Version 0.2.1 of a local Chrome extension that forwards new Discord message text to one selected Muse chat.

The extension reads Discord's page elements and operates Muse's chat composer. It uses no OCR, AI model, relay server, Discord account token, or trading API. Capturing and queuing happen on your computer. Clicking Send transmits the selected message text to Muse through your signed-in browser session.

## Quick start

**Requirements:** Chrome 120 or newer, a signed-in Discord web tab, and a signed-in Muse web tab. No Node.js, Python, API keys, OCR, paid API calls, or build step are needed to run the extension.

### 1. Install the Chrome extension

1. On this repository's GitHub page, choose **Code → Download ZIP**, then extract the ZIP into a permanent folder. Alternatively, clone the repository:

   ```sh
   git clone https://github.com/bivasb/discord-automation-for-muse.git
   ```

2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the extracted or cloned project's `extension` subfolder (the folder containing `manifest.json`), not the project root or the ZIP file.
5. Open Chrome's Extensions menu (the puzzle-piece icon) and pin **Discord to AI Agent**. Click its toolbar icon to open the controls, or **Open larger window** for a resizable view.

### 2. Connect Discord and Muse

1. Open [Discord](https://discord.com/app) in Chrome, sign in, and navigate to the channel you want to monitor. Scroll to the newest posts.
2. While on that Discord tab, open the extension popup and click **Connect this Discord tab**. Grant the requested site access.
3. In a separate Chrome tab, sign in to [Muse](https://muse.ai/) and open the chat thread you want to receive messages.
4. While on the Muse tab, open the popup and click **Connect this Muse tab**. Grant the requested site access.
5. Still on Muse, click **Select Muse message box**, then click the chat composer.
6. Type a short unsent draft into Muse and wait for the microphone icon to change into the Send icon. Open the popup, click **Select Muse Send button**, and click the actual Send icon in Muse. The picker intercepts the click without sending. Clear the draft and wait for the microphone to return.

**Important:** Do not select the microphone while the composer is empty. Send must be calibrated in its text-ready state. Each time you connect or reconnect a tab, capture pauses; finish setup before starting capture.

### 3. Start automatic forwarding

1. For an initial check, select **Queue only**, then **Start capture**. Wait for a new Discord text post and confirm that its text appears once in **Saved queue**.
2. Select **Automatically send to Muse**. Verify the saved-mode label. The selected mode is saved immediately; there is no additional Save action.
3. Leave Chrome, the selected Discord channel, and the selected Muse thread open. The queued post and subsequent new text posts will be delivered in order whenever Muse is ready. Messages already loaded before capture starts are excluded.

The extension can capture text in posts that also contain screenshots, but it does not read text inside images. It does not require the posts to remain on screen after capture. If delivery is uncertain, check the Muse thread before retrying. See [Delivery modes and status](#delivery-modes-and-status) for recovery options.

## Privacy

No personal Discord channel, Muse thread URL, account token, credentials, chat history, or queue export is included in this repository. Each user connects their own tabs. The extension processes text and stores its queue locally in Chrome. Sending forwards the selected text to Muse through the user's existing signed-in session. It does not place trades or connect to a brokerage. Only relay content you are permitted to share.

## Features

- Watches one connected Discord channel for new message text.
- Captures text written alongside screenshots; ignores screenshot attachments.
- Includes text from rich embed titles, descriptions, and fields.
- Saves captured posts in Chrome's local extension storage before delivery.
- Validates ownership of canonical Discord message IDs and deduplicates before a durable queue write.
- Repairs legacy duplicate pending entries and suppresses near-simultaneous identical text aliases.
- Captures new posts while a Muse delivery is in progress; drains the backlog automatically after each successful send.
- Connects to one exact Muse thread, including its URL query and fragment.
- Offers queue-only, fill-composer, and automatic-send modes.
- Provides pickers for Muse's message box and Send button.
- Uses a 720 px toolbar popup and an optional 1080 px resizable control window.
- Saves delivery-mode changes immediately and shows the confirmed saved mode.
- Reports the result of each manual delivery and provides a read-only Muse connection check.
- Waits when a recognizable Stop response control is present or the composer already contains a draft.
- Leaves uncertain deliveries for manual review instead of automatically sending them again.

## Update an existing installation to 0.2.1

1. Replace the project files in the same folder you originally loaded. Keep the folder path unchanged.
2. In `chrome://extensions`, click **Reload** on the existing extension. Do not remove it or load a second copy; the existing extension's local queue should remain attached to that installation.
3. Refresh the Discord and Muse tabs so the updated content scripts load.
4. Reconnect both tabs from the toolbar popup. Connecting pauses capture.
5. Before starting automatic capture, calibrate Send: type any unsent test text into Muse, wait for the microphone to become Send, click **Select Muse Send button**, then click the visible Send icon. The picker intercepts the click. Clear the test draft and wait for the microphone icon to return.
6. Check the automatically repaired queue. Use **Repair duplicates** to rerun the audit. If the remaining pending entries are unwanted old tests, use **Skip pending backlog** and confirm. This does not change submitted or uncertain entries.
7. Select **Automatically send to Muse**. The label below the dropdown should confirm **Saved: Automatically send to Muse** without pressing another button.
8. Choose **Start capture** for ongoing forwarding, or **Send to Muse** on the first pending item to send just that saved test message.

**What changed in 0.2.1:** Muse uses the same control to start audio when the app's composer is empty and to send when text has been processed. Version 0.2.0 verified page text but accepted any enabled element matched by the selected Send selector. That could click the microphone before Muse's editor state caught up. The new version keeps the real editor focused, inserts text once, waits for the exact text and the verified Send control to remain stable on consecutive polls, and rechecks both immediately before clicking. It rejects recognized microphone/audio controls and enabled controls that still match their empty-state signature. A selected icon-only control must be calibrated with a typed, unsent draft. The older picker selector is never sufficient by itself. If Send is not verified within five seconds, an exact draft remains staged and can be rechecked without reinserting it. Legacy staged/review items remain protected until you inspect Muse.

**What changed in 0.2.0:** the old extractor could fall back from a candidate row ID to somebody else's message body. It could therefore capture the same body under two different IDs. The new extractor requires canonical row/body IDs and only reads embeds owned by that row. On upgrade, pending duplicates are marked skipped when a matching pending, submitted, staged, or uncertain copy already exists. Exact-ID duplicate records are collapsed. Capture is paused during the upgrade; the existing delivery mode is preserved. The audit does not erase distinct pending messages or pretend that an uncertain send succeeded.

Settings updates now write only the changed field. A second open controls window, a connection check, or a manual Send action cannot resave an old mode or overwrite unrelated selectors. The queue reservation is durable, but Muse delivery runs outside the state transaction, so capture continues even when Muse is busy or slow. If the composer clears after a send, the next item is attempted automatically.

The secondary duplicate policy suppresses **identical normalized text in the same channel, from the same or an unknown author, with Discord timestamps within two seconds**. Posts from distinct known authors and repeats farther apart remain separate. This intentionally favors avoiding duplicate forwarding: a legitimate rapid repeat with identical text may be suppressed. The controls show the cumulative duplicate suppression count.

Version 0.1.2 also corrects draft detection for empty rich-text editors. It reads the actual editable content, ignores recognized Slate/Lexical placeholder nodes and invisible editor sentinels, and resolves a selected wrapper or paragraph to the actual editing root. It preserves real draft text, media, mentions, language-significant joiners, and paragraph breaks.

If a visually empty box still reports a draft, click **Check Muse connection**. The details show `rawPreview`, `draftPreview`, their character counts, the selected element, and ignored placeholder markers. Invisible characters are displayed as escaped codes such as `\\u200b`. The preview is limited to 160 characters and displayed locally; it is not added to the exported queue or sent as a chat message. The current live Muse editor remains unverified until the connection details or a signed-in test identify its markup.

Use **Open larger window** for a persistent, resizable view of the queue. Connect new tabs through the toolbar popup; the larger window handles settings and delivery. **Check Muse connection** inspects the destination and explains whether the composer is missing, contains a draft, or is busy. It does not insert or send text.

## Connect the real tabs

1. Open the exact Discord channel you want to monitor. Scroll to the newest messages.
2. While on that tab, open the extension popup and choose **Connect this Discord tab**. Grant access to that site when Chrome asks.
3. Open the Muse thread in a separate Chrome tab.
4. Open the extension popup there and choose **Connect this Muse tab**. Grant access to Muse.
5. Select **Queue only**. The mode saves immediately; check the **Saved** label below the dropdown.
6. Choose **Start capture**. Posts already loaded in the channel are excluded.

Connecting or reconnecting either tab pauses capture. Finish connecting both tabs before starting.

The extension requests access only to the sites you connect. Its manifest lists optional HTTPS sites because the selected Muse destination is configured at runtime. There are no installed, always-on permissions to read every site.

## First live test

1. Start in **Queue only** mode.
2. Wait for a genuinely new Discord post with text.
3. Confirm that the saved queue contains its exact text without the screenshot attachment.
4. Scroll the captured post offscreen. Its saved queue entry should remain.
5. Reinsert the post by scrolling back. It should not create another queue entry.
6. From the Muse tab, use **Select Muse message box**, then click the composer. The picker does not type or send anything.
7. Type an unsent test draft and wait for the Send icon. Use **Select Muse Send button**, then click the actual Send icon (not the microphone). The picker intercepts the click. Clear the calibration draft and wait for the microphone icon to return.
8. Choose **Fill next**. Check that the correct text appears in the intended Muse thread and the Send icon is ready.
9. Send it manually in Muse, then use **Mark complete** on that queue item.
10. Test **Send next** with a second captured post.
11. After those checks pass, select **Automatically send to Muse**. The selection saves immediately.

The message box and Send button can also be detected automatically if there is one unambiguous input and one labeled Send control. Prefer the pickers during the first live test. The real, signed-in Muse composer was not accessible in the build environment, so its current selectors still need verification on your Mac.

## Delivery modes and status

| Mode | What happens |
| --- | --- |
| Queue only | New posts are saved locally. No text is inserted into Muse. |
| Fill Muse composer | One post is inserted. Use Send filled message, or send manually and mark complete. |
| Automatically send | Posts are inserted and submitted in queue order when the destination is available. |

**Fill next**, **Send next**, and the first pending item's **Send to Muse** action explicitly deliver one saved item, even when capture is paused. Changing the mode saves and takes effect immediately when capture is running, including for pending posts already in the queue. Advanced CSS selectors still have an explicit Save button.

| Status | Meaning |
| --- | --- |
| pending | Saved locally and waiting. The note explains any blocked delivery. |
| dispatching | A delivery attempt is in progress. |
| staged | Text was inserted for manual sending. Send filled message uses the exact staged text without refilling. Switching to automatic-send mode also resumes a verified staged copy. Changed or cleared text requires review. |
| submitted | Send was activated and the same composer cleared, or you manually marked the item complete. This is not an acknowledgment from Muse's server. |
| review | The result is uncertain or the editor requires attention. Automatic delivery stops until you check it. |
| skipped | You chose not to deliver the item, or queue repair retired a duplicate. |

After checking an uncertain item in Muse, either mark it complete, skip it, or use **Retry after checking Muse**. Before retrying, remove any staged duplicate from the composer. Browser UI automation cannot guarantee exactly-once server delivery across crashes or ambiguous page behavior.

## Offscreen and background operation

Messages do not need to be visible on your monitor. They do need to be inserted into Discord's page. The extension snapshots their text when the page changes and retains that snapshot while the row is removed or scrolled out of view.

Keep the selected channel open at its newest messages. A DOM watcher cannot see messages that Discord never loads into that page. Switching channels suspends capture until you return to the connected channel. It does not monitor all channels or recover unloaded history.

The source attempts a heartbeat every 5 seconds. The popup reports the age of the last heartbeat. A frozen or discarded tab, a sleeping Mac, a closed browser, or a disconnected network can interrupt monitoring. You can exclude the two sites from Chrome's Memory Saver in Chrome's Performance settings. This reduces discarding but is not a continuous-delivery guarantee.

When Chrome restarts, capture starts paused. Reconnect both tabs, then start a new session. Previously captured queue entries remain available. Posts that arrived while capture was paused are excluded from the next session's baseline.

## Local mock-chat test

The project includes mock Discord and Muse pages. They never contact either service.

From the project root, run:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open these two URLs in separate tabs:

- <http://127.0.0.1:8765/fixtures/discord.html>
- <http://127.0.0.1:8765/fixtures/muse.html>

Connect them using the same popup buttons as the real tabs. Start capture, then use **Post text** and **Post screenshot + text**. Use **Reinsert last message** to test deduplication. **Remove last message from page** tests the persistence of an already captured post.

The mock Muse page simulates the same shared microphone/Send control with delayed application-state updates (no audio is captured). Add `?delay=1200` to increase the delay to 1.2 seconds. It also has controls to simulate a busy chatbot, a disabled Send button, and an uncertain submission. Add `?editor=textarea` to its URL to test a textarea composer. Reconnect the target when changing its URL.

## Development and automated tests

Production runtime: plain JavaScript, Manifest V3, no third-party dependencies and no build step.

Core, DOM-helper, worker, popup-controller, and target-controller tests require Node 20 or newer:

```sh
npm test
```

The browser smoke suite requires Python 3, the Python `playwright` package, and its Chromium installation:

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tests/browser-smoke.py
```

The Node integration audit also runs the actual extractor, source observer, background worker and target textarea adapter together with a controlled DOM and Chrome API harness. The browser smoke suite uses a disposable copy of the extension, pre-granted access to localhost only. This skips Chrome's site-permission dialog in automation. It exercises the actual background worker and content scripts against the two fixtures. It does not use your Chrome profile, log into either service, or send real messages.

Create the source archive:

```sh
python3 scripts/package-project.py
```

## Data and limits

- Captured text, authors, timestamps, source URLs, queue state, and settings stay in `chrome.storage.local` in the Chrome profile where the extension is installed. They are not synced through this extension.
- The queue export contains captured message text and source metadata. It is created only when you click **Export queue**.
- Successful forwarding shares the queued content with Muse. Your normal Muse subscription and service behavior apply.
- Captions are copied as text. Words present only inside images are not extracted.
- The watcher uses a 350 ms settling delay, up to 1.8 seconds for a constantly changing post, before saving. Very late edits after capture are excluded.
- Creation times come from Discord message IDs. Keep your computer's clock accurate.
- Maximum single-post text length is 16,000 characters. Longer text is rejected with a visible activity entry, never silently truncated.
- Maximum unfinished queue size is 500. If full, the source retains unsaved candidates in memory and retries while that page remains loaded. Clear the backlog before relying on further capture.
- The latest 100 completed/skipped entries and 10,000 captured/suppressed IDs are retained. An age watermark prevents evicted IDs from replaying; very old out-of-order posts below that watermark are excluded. Unfinished entries are not evicted to make room for history.
- Rich-text editors, inaccessible iframe composers, page redesigns, unusual Send controls, and busy indicators with different labels may require a site-specific adapter. A selected CSS path or Send icon signature may need to be recalibrated after a page redesign. If the text is visible but the actual Send state cannot be verified, delivery waits without clicking.
- Browser tab IDs are session-specific. Reconnect tabs after a browser restart.

## Project map

| Path | Purpose |
| --- | --- |
| `extension/manifest.json` | Load this folder as the unpacked Chrome extension. |
| `extension/background.js` | Validates tab origins, persists queue state, and delivers one item at a time. |
| `extension/core.mjs` | Session filtering, message normalization, metadata, and state recovery. |
| `extension/dom.js` | Discord text extraction and generic Muse composer helpers. |
| `extension/source.js` | Watches Discord's DOM and snapshots new message text. |
| `extension/target.js` | Composer filling, Send activation, acknowledgment checks, and selectors. |
| `extension/ui/` | Connection setup, capture controls, delivery settings, and saved queue. |
| `fixtures/` | Local mock Discord and Muse pages. |
| `tests/` | Node unit tests and the real-extension browser smoke suite. |
| `plan.md` | Draft scope, design choices, and the remaining live test plan. |
| `validation.md` | Recorded validation and its limits. |

## References

- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome extension message passing](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)
- [Optional site permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)
- [Dynamic content scripts](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage)
- [Extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
