# Current implementation plan

Project: `muse-discord-comms`

Current version: `0.2.1`.

Goal: forward the text of new posts from one open Discord channel to one selected Muse browser thread, using local browser automation.

## 1. Capture

- Connect one channel by its exact URL and tab ID.
- Snapshot the loaded message IDs at Start so existing history is excluded.
- Watch inserted and updated message elements with `MutationObserver`.
- Copy the message body and rich-embed text; ignore screenshot attachments.
- Require canonical row/body message IDs and correct embed ownership. Use Discord snowflake times and a durable ID ledger; suppress exact normalized content aliases within two seconds from the same/unknown author.
- Audit legacy queue on upgrade; preserve distinct and uncertain records.
- Save text snapshots even if the associated row is immediately removed.
- Persist accepted messages before attempting Muse delivery.

## 2. Connect Muse

- Connect a thread explicitly chosen by the user; no personal thread is hardcoded.
- Require connection to an explicitly selected tab.
- Request site permissions at connection time.
- Provide unique-input auto-detection plus explicit message-box and Send-button pickers.
- Calibrate the Send state with an unsent typed draft; treat shared microphone and Send controls as distinct states even if they share one element. Never click an enabled empty-state control.
- Resolve wrapper selections to the actual editable element and distinguish recognized placeholder/sentinel markup from real drafts.
- Display a bounded local preview of raw and normalized composer content when checking the connection.
- Match the complete thread URL before inserting or submitting text.

## 3. Deliver

- Start with queue-only behavior.
- Support one-message composer filling for inspection and manual submission.
- Support automatic sending after the user selects that mode.
- Persist mode changes immediately, without requiring a separate Save or Start action.
- Show a clear delivery-mode banner, per-message Send action, and explicit result for manual delivery.
- Offer a wider toolbar popup and a resizable control window.
- Inspect Muse's composer without posting a message, and repair a missing receiver before attempting delivery.
- Preserve any existing user draft and wait for recognizable chatbot busy controls.
- Reserve one item durably at a time, release the state lock during Muse delivery, and drain pending items without waiting for another source event.
- Wait for exact composer text and a stable, positively identified Send control before clicking; when the application is not ready, stage and retry the readiness check without reinsertion.
- Allow a verified staged item to be sent without inserting it again. Require explicit resolution for ambiguous sends and changed/cleared staged text.
- Record uncertain sends before retrying could cause duplicate submission.

## 4. Validate locally

- Unit tests cover parsing, whitespace, timestamps, session boundaries, deduplication, capacity, and interrupted-send recovery.
- Controller regression tests cover mode persistence on change and reopening, updates during a pending save, reported save failures, manual-delivery feedback, and Send controls that appear only after typing.
- DOM-helper tests cover empty rich-text sentinels, known editor placeholders, real draft protection, wrapper selection, nested editing roots, media, mentions, and paragraph breaks using synthetic nodes.
- Local mock chats exercise screenshot captions, image-only messages, DOM removal, scrolling/reinsertion, page reloads, selectors, textarea and rich-text composers, busy/draft blocking, wrong-thread prevention, and uncertain sends.
- The integrated Node audit runs all production relay controllers with a controlled DOM and Chrome harness. The headless smoke suite runs the actual extension; only localhost permissions are pre-granted in its disposable copy.

## 5. Test together on the real sites

1. Load the unpacked extension in the user's Chrome profile.
2. Connect the Discord channel and chosen Muse thread.
3. Verify one new post in the saved queue with queue-only mode.
4. Verify offscreen capture and duplicate prevention on that channel's actual markup.
5. Pick the live Muse composer and Send button.
6. Fill one message and inspect it before sending.
7. Verify one explicit Send next action.
8. Verify the busy state and navigation behavior, then enable automatic sending if the checks pass.

## Boundaries

This draft does not use Discord tokens, internal Discord endpoints, OCR, broker APIs, or an LLM. It does not parse trading instructions or execute orders. It copies text into Muse's chat.

Visibility is not required for already loaded DOM text. A loaded, running page is required for capture. Unloaded channel history, frozen tabs, disconnected clients, and sleeping computers can cause gaps. UI acknowledgment is not proof of server delivery.

## Current live-site dependency

Live Muse testing requires an authenticated thread. The signed-in composer is therefore unverified. The extension includes selectors and pickers so its first real-page test can be completed in the user's existing Chrome session.
