# Discord to AI Agent — Technical guide

Version 0.3.1 release candidate. One local Chrome extension forwards new Discord text to a selected existing Muse, ChatGPT, Claude or Grok conversation. No separate extension, API key, OCR or relay server is required. See the [installation and provider URL guide](../README.md).

## Upgrade in place

1. Pause capture and resolve staged or review items. Export your queue if you want a separate backup.
2. Replace the contents of the existing unpacked extension folder with the new version (do not remove the extension in Chrome, which can delete its storage).
3. In `chrome://extensions`, click **Reload** on Discord to AI Agent. Refresh both connected browser tabs to unload old content-script listeners.
4. Reconnect Discord and your chosen AI chat using the toolbar popup. The existing storage key and queue are retained; automatic capture is paused on upgrade.
5. Verify the selected destination and delivery mode before starting capture. A provider switch clears the former chat's selector calibration and pauses capture. Pending items follow the newly connected destination; skip them first if they should not be forwarded.

## Delivery modes and status

| Mode | Behavior |
| --- | --- |
| Queue only | Save text locally; no insertion or submission. |
| Fill chat composer | Insert one item; wait for a manual send or Send filled message. |
| Automatically send to chat | Verify the editor and Send state, then submit each item in order. |

Manual **Fill next** and **Send next** work while capture is paused. The mode saves immediately.

| Queue status | Meaning |
| --- | --- |
| pending | Stored; awaiting delivery or a safe retry. |
| dispatching | Durable reservation while the receiver performs delivery. |
| staged | Exact text inserted; not yet submitted. |
| submitted | Send activated and composer visibly cleared, or marked complete manually. This is not a server receipt. |
| review | Delivery or editor state uncertain; inspect the old chat before retrying. |
| skipped | Retired by the user or duplicate repair. |

If a message is staged or uncertain, the extension will not switch to another conversation until it is resolved. Check the chat before marking complete, skipping, or retrying. Never clear or retry a message blindly. The extension cannot guarantee exactly-once server delivery.

## Provider adapters

- Muse uses the original generic composer discovery and calibrated Send controller.
- ChatGPT prioritizes the prompt textarea ID or test ID.
- Claude prioritizes its chat input / editable Tiptap composer.
- Grok looks for its chat input / textarea.
- Ambiguous or unavailable editors require the user-assisted message-box picker. The Send picker requires an unsent draft and intercepts clicks. Provider DOM identifiers are best-effort and can change.

The worker verifies the exact connected tab and conversation URL before delivery. The receiver checks it again before insertion and before any click. A changed URL, unloaded tab, user draft, detected attachment, active response, unverified Send control or changed text stalls safely. Only a verified positive Send state that differs from enabled empty-composer controls is clicked, after exact text and the same control are stable across successive polls. No synthetic Enter fallback is used.

## Capture and queue

A Discord DOM observer extracts text from canonical message rows. Image-only posts, historical rows, and edits of already seen messages are excluded. A durable message-ID ledger plus exact-text/author/channel alias suppression prevents duplicates. Distinct text within the two-second window is preserved. Text remains queued after its Discord row leaves the screen. Capture can continue while delivery is waiting; the queue drains in order.

Chrome, Discord and the selected chat must stay open. Background tab freezing, device sleep, server delays or site changes can interrupt capture and delivery. A full browser restart pauses automatic forwarding.

## Local validation

Run from the repository root with Node.js 20 or newer:

```sh
npm test
```

The test suite executes the real worker, DOM helpers, target controller and settings logic against synthetic DOM and Chrome API harnesses. It covers provider routes, switch safety, stale settings, the original Muse microphone race, retries, deduplication and provider-specific Send readiness.

For browser smoke tests install Python Playwright and a compatible Chromium executable:

```sh
npm run test:browser
```

The smoke suite drives a disposable unpacked extension against local Discord, Muse, ChatGPT, Claude and Grok mock pages. No real chatbot or Discord account is contacted. Check [validation notes](../validation.md) for the environment-specific result.

## Privacy and limits

Messages and queue status are stored locally in the extension's Chrome storage. Sending forwards text to your selected provider through your signed-in session. Use only content and accounts you are authorized to use. No trading API or brokerage connection is included. The code requests optional access only for the explicitly supported site origins; no background access to arbitrary sites is required.

## Project map

| Path | Role |
| --- | --- |
| `extension/core.mjs` | Conversation allowlist, state, message deduplication |
| `extension/background.js` | Durable queue, exact-tab connection and delivery worker |
| `extension/dom.js` | Discord extraction, provider composer hints and verified Send controls |
| `extension/target.js` | Shared insertion, readiness, acknowledgment and picker controller |
| `extension/source.js` | Discord capture observer |
| `extension/ui/` | Popup and resizable dashboard |
| `fixtures/` | Local mock chat pages |
| `tests/` | Automated unit, integration and browser smoke tests |
