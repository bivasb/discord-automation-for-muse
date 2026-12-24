# Release candidate audit: 0.3.1

- 136 automated Node tests passed, including six new ChatGPT regressions: stale selector/fingerprint, shared microphone ID, ambiguous or unchanged empty-state controls, delayed icon-only Send, and resuming a staged draft without reinserting it; plus popup guidance.
- All four provider routes, exact URL binding, shared queue, stale selector isolation, upgrade migration, staged-message switch blocking, and provider Send readiness are tested in synthetic DOM/worker harnesses.
- Extended the Chromium smoke suite with three local provider fixtures, including icon-only ChatGPT calibration with changing SVG geometry. Execution could not start: the installed Chromium launcher points to a missing binary. Live provider sites were not tested. No real chat messages were sent.
- Treat ChatGPT, Claude and Grok adapters as release candidates pending signed-in browser validation. The stable Muse release should remain available until those checks pass.

---

## Prior release audit (0.2.1)

# Release audit: 0.2.1

December 22, 2026.

## Reproduced microphone bug

The actual shipped 0.2.0 DOM helper and target controller fail the new regression test: a simulated shared control starts in microphone mode, the DOM receives text immediately, and the separate application state commits 1.2 seconds later. The old extension clicks the active microphone once, before the commit. The new controller passes the same test with zero audio clicks and one successful text submission.

## Corrections

- Insert text once, retain editor focus, and notify the editor with an input event. Verify the exact live composer text across consecutive observations.
- Distinguish the current Send state from microphone/audio by meaningful labels and icon markup, or the calibrated Send signature. Do not rely on enabled state, a static ID or type=submit. Compare against the enabled empty-composer state.
- Confirm the same ready control on consecutive polls, then re-resolve the composer, text, control and signature immediately before click.
- If no verified Send state appears within five seconds, preserve exact text as staged, with no click, and retry readiness without inserting again. A changed or unclear draft still requires review. Do not auto-send a legacy staged draft missing the empty-state evidence.
- Pick Send with an unsent typed draft, never from an empty composer. Save its signature and show detected control state in the connection diagnostics.

## Results

The automated suite passes **112 tests** (the previous 103 plus 9 new send-readiness tests). The new integration fixture models a delay between DOM text and application state, a shared microphone/Send control that stays enabled, a misleading static Send label with changing icon, a control that never changes, uncalibrated and calibrated icon-only controls, an obsolete microphone-label locator, and empty text. The full relay integration now also uses an asynchronous shared control and asserts zero audio clicks. All JavaScript and Python syntax checks pass.

The real browser smoke suite now simulates the shared control and checks for zero audio activations. Real Chromium remains unavailable in the execution environment, and the signed-in Muse interface cannot be inspected here. The tests use a controlled DOM and application state model; they do not prove live Muse compatibility. The release deliberately refuses to click when the Send state cannot be identified. If the live editor does not switch or its icon changes, use Check Muse connection and recalibrate with the actual Send icon.

There is no change to the capture and duplicate policy from 0.2.0. An existing review item is not automatically retried, because the previous click's outcome is unknown. Check Muse and mark it complete if already sent, or clear its draft and retry after checking.

---

# Release audit: 0.2.0

December 22, 2026. Runtime: Node v24.24.0.

## Reproduced defects and corrections

| Finding | Evidence | Correction |
| --- | --- | --- |
| A message could be assigned more than one DOM ID. | Two focused regression tests failed against 0.1.2: a wrapper around a canonical row borrowed the inner row's text; a candidate row accepted a body with a mismatched ID. Both pass against 0.2.0. | Validate complete row identifiers and matching message-content IDs, require embed ownership, and collapse DOM clones by canonical ID. |
| An alternate valid ID bypassed the original ID-only dedupe. | Simulated identical alerts under separate snowflakes, including an unknown author and an already submitted copy. | Persist accepted and suppressed IDs; apply a two-second normalized-content check scoped by channel and compatible author. |
| Duplicate pending items survived upgrades and continued occupying the queue. | A seeded version-1 queue with submitted, duplicate pending, unique pending and dispatching items reproduced this condition. | Upgrade migration retires pending aliases, collapses exact-ID duplicate records, preserves unique and uncertain records, and pauses capture without changing the selected mode. Repair duplicates and Skip pending backlog are explicit controls. |
| Settings writes could reapply unrelated stale fields. | Previous UI sent the whole form on every save, connection check, and manual delivery. New tests assert isolated field patches and preserve newer settings from another window. | Save only changed fields and reject stale refresh results by revision/sequence. A failed storage write cannot alter the in-memory mode. |
| Muse's slow delivery held the state lock and prevented prompt capture; subsequent items waited for unrelated events. | A gated delivery test holds the first send unresolved while 25 additional posts and a setting change are saved. The entire backlog then drains independently. | Persist a reservation, perform Muse I/O outside the state lock, persist result, schedule the next item. Only one delivery can be in flight. |
| Fill mode could leave an item blocking send mode. | Verified stage-resume, receiver reload, changed/cleared staged message, and duplicate requests. | Persist exact staged payload and thread; send that exact payload without filling again. Review if the composer has been changed/cleared. |
| The ID ledger could forget old IDs after many posts. | Retention test evicts an ID and attempts to replay it. | Keep 10,000 recent IDs and a persisted timestamp floor. |

The extraction defect is reproduced with a representative nested DOM fixture, not a copy of the user's signed-in Discord DOM. The screenshot establishes duplicate pending content, not the actual IDs or exact cause on the live page.

## Automated results

`npm test`: **103 tests passed, 0 failed**, on each of five consecutive complete runs (515 passing test executions).

| Suite | Tests | Scope |
| --- | ---: | --- |
| Core | 29 | Canonical IDs, dedupe, alias suppression, author/channel/time boundaries, retention, queue migration, limits, reloads, metadata, interrupted delivery |
| DOM | 26 | Correct row/body ownership, conflicting identifiers, clone coalescing, grouped authors, removed rows, embed ownership, composer selection, sentinel handling, real drafts |
| Worker | 27 | Actual worker module, atomic persistence, version and tab binding, race conditions, 50 duplicate concurrent requests, partial settings updates, 25-message burst during a slow send, recovery, migration, staged sending, whole relay |
| Popup | 10 | Mode persistence, stale-window prevention, asynchronous updates, failure reporting, diagnostic feedback and larger-window setup |
| Target | 11 | Delayed Send, busy/draft protection, fill/resume, changed draft protection, one-click-only receipts, inspection |

The stress case feeds 1,000 distinct messages plus 3,000 exact-ID replay or alternate-ID events, periodically serializes/reloads state, validates 2,000 content suppressions and rejects 1,000 exact-ID replays. The integrated relay case loads the actual DOM extractor, source observer, background worker, textarea adapter and target controller in connected JavaScript contexts. A nested row, cloned row, alternate ID and two distinct messages result in exactly two simulated Muse sends, with no additional sends on re-render or edit.

These suites use controlled DOM nodes and mocked Chrome APIs. They execute production JavaScript, but are not a real Chrome installation, official Discord/Muse test, or server delivery verification.

## Static and operational audit

- All JavaScript source, fixtures, and tests passed `node --check`.
- Both Python scripts compiled.
- Manifest and package version match; MV3 entrypoints exist; UI IDs are unique.
- No direct fetch, WebSocket, XMLHttpRequest, eval, or Function-constructor calls in production relay scripts. Runtime is dependency-free. Optional site permissions are requested on Connect.
- Capture is limited to the connected source tab and URL; sending checks the selected destination URL. Old source versions are rejected. Existing drafts and uncertain sends are not overwritten or automatically retried.
- Archive packaging excludes browser profiles, dependencies, caches and temporary test output.

## Browser and live-site validation: blocked

The real extension browser suite was attempted again for this release. Playwright could not launch Chromium because `/usr/lib/chromium/chromium` is missing behind the installed launcher. The previous standard Playwright download attempt returned HTTP 403. No real Chrome extension smoke checks ran. The browser suite includes an additional nested/alternate-ID regression for use in a Chrome-capable environment.

The signed-in Muse composer and the user's actual Discord channel markup are unavailable in this environment. No real messages or trading orders were sent during testing. The next live validation is a single new Discord post and a check that it appears once in Muse and once as submitted in the queue.

## Intentional trade-offs

- A rapid legitimate repeat with the same normalized text in the same channel within two seconds from the same or unknown author can be suppressed. Distinct known authors, different channels and later repeats remain separate.
- Potentially submitted messages still require review if the browser loses the acknowledgment. Submission means a UI acknowledgment, not proof of server receipt.
- A currently in-flight delivery can finish after Pause or Skip pending backlog. Neither action resends an uncertain item.
- Capturing requires a live Discord page that actually receives the message DOM; not all background-tab or network failures can be recovered.
