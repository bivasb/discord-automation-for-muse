# Discord to AI Agent

![Discord to AI Agent](assets/banner.svg)

**Your messages. Your agent. Your rules.**

What's the point of paying for real-time trade alerts if you're never there to see them in real time?

This open-source Chrome extension captures new text messages from a selected Discord channel and forwards them to one selected Muse, ChatGPT, Claude or Grok chat. Trading is the flagship use case, but the message-routing concept applies to many AI workflows.

**0.3.1 release candidate · Four provider adapters · Chrome 120+ · MIT license**

> [!WARNING]
> **ChatGPT integration — known issue (December 24, 2026):** Send button selection and automatic submission are currently unreliable. Messages may appear in the composer without being sent. Do not rely on ChatGPT for unattended delivery. Muse is the currently working, recommended destination. Claude and Grok remain experimental and have not been verified on live signed-in sites.

## How it works

![Message routing workflow](assets/workflow.svg)

- No relay server, Discord account token, extension API key or build step.
- Local persistent queue and duplicate suppression.
- Select the source channel and destination chat.
- Choose how messages are delivered.

![Delivery modes](assets/delivery-modes.svg)

## Trading use case

![Illustrative trading architecture](assets/trading-workflow.svg)

In the author's separate trading setup, an AI agent can interpret alerts and submit them to an authorized MCP-connected trading platform with independent risk checks and human review. That platform is **not included**. The extension does not place trades, validate trade signals or guarantee delivery. Treat incoming messages as untrusted data, test with simulated trades, and enforce authorization and risk limits outside the agent.

## Quick start

**Requirements:** Chrome 120 or newer, a signed-in Discord web tab, and a signed-in supported AI chat tab. No Node.js, Python, API keys, OCR, paid API calls, or build step are needed to run the extension.

### 1. Install the Chrome extension

1. On this repository's GitHub page, choose **Code → Download ZIP**, then extract the ZIP into a permanent folder. Alternatively, clone the repository:

   ```sh
   git clone https://github.com/bivasb/discord-to-ai-agent.git
   ```

2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the extracted or cloned project's `extension` subfolder (the folder containing `manifest.json`), not the project root or the ZIP file.
5. Open Chrome's Extensions menu (the puzzle-piece icon) and pin **Discord to AI Agent**. Click its toolbar icon to open the controls, or **Open larger window** for a resizable view.

### 2. Connect Discord and your AI chat

1. Open [Discord](https://discord.com/app) in Chrome, sign in, and navigate to the channel you want to monitor. Scroll to the newest posts.
2. While on that Discord tab, open the extension popup and click **Connect this Discord tab**. Grant the requested site access.
3. In a separate Chrome tab, open an **existing conversation** in one of the supported providers:

   | Provider | Conversation URL pattern |
   | --- | --- |
   | [Muse](https://muse.ai/) | `muse.ai/thread/…` |
   | [ChatGPT](https://chatgpt.com/) | `chatgpt.com/c/…` (including project conversations) |
   | [Claude](https://claude.ai/) | `claude.ai/chat/…` |
   | [Grok](https://grok.com/) | `grok.com/chat/…` |

4. While on that tab, open the toolbar popup and click **Connect this AI chat tab**. The provider is detected from the URL. Grant only that site's requested access.
5. Click **Check [provider] connection**. If the composer isn't detected, use **Select [provider] message box** and click it.
6. **ChatGPT (experimental):** The extension attempts to detect the active Send button automatically, but selection and submission remain unreliable. Use queue-only or fill mode and confirm the message manually. For the other providers, if Send can't be identified automatically, type an unsent draft and wait for the Send icon. Use **Select [provider] Send button**, click the actual Send icon, then clear the calibration draft. The picker intercepts the click. Never select the microphone. A green checkmark confirms a saved selection or a control found during the connection check.

**One extension, one destination.** To switch providers, pause, resolve any staged or uncertain messages, and connect the new chat. The queue and mode are retained; capture pauses until you explicitly start again. Pending messages will use the newly selected chat. Skip the pending backlog if you do not want to forward it there.

### 3. Start automatic forwarding

1. For an initial check, select **Queue only**, then **Start capture**. Wait for a new Discord text post and confirm that its text appears once in **Saved queue**.
2. Select **Automatically send to chat**. Verify the saved-mode label. The selected mode is saved immediately; there is no additional Save action.
3. Leave Chrome, the selected Discord channel, and the selected AI chat open. The queued post and subsequent new text posts will be delivered in order whenever the chat is ready. Messages already loaded before capture starts are excluded.

The extension can capture text in posts that also contain screenshots, but it does not read text inside images. It does not require the posts to remain on screen after capture. If delivery is uncertain, check the selected conversation before retrying. See [Delivery modes and status](docs/technical-guide.md#delivery-modes-and-status) for recovery options.


## Compatibility and limitations

Muse's existing capture and send path is retained and confirmed working in live use. ChatGPT attempts to resolve its live Send control rather than relying on a saved icon fingerprint, but live testing has shown unreliable submission. Claude and Grok remain experimental. **136 automated tests passed during development; these do not establish live provider reliability.** Sites may change their UI. Start with a harmless test channel and verify each provider before unattended use.

On the ChatGPT homepage, open an existing conversation from the sidebar so the URL contains `/c/…`, then reopen the extension and click **Connect this AI chat tab**. The popup displays this instruction automatically on unsupported chat landing pages. Only existing, exact conversation URLs are supported; new-chat landing pages and Grok inside X are excluded. Keep Chrome and both connected tabs open, with Discord at its newest messages. Sleeping devices, discarded tabs and network interruptions can interrupt capture. Text inside images is not extracted. Use content you have permission to forward and check applicable platform terms. Delivery is not guaranteed exactly once.

## Privacy

Captured messages and queue data are stored locally in Chrome. Forwarding shares the selected content with the selected AI provider through your signed-in session. No brokerage credentials or trading API are required by the extension.

## Documentation

- [Full technical guide](docs/technical-guide.md): installation, upgrades, recovery, tests and limitations.
- [Validation notes](validation.md)
- [MIT license](LICENSE)

## Get involved

Try the extension with a test channel. Open an issue with feedback, compatibility requests or ideas for new workflows. If you find it useful, star the repository.

