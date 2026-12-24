# Discord to AI Agent

![Discord to AI Agent](assets/banner.svg)

**Your messages. Your agent. Your rules.**

What's the point of paying for real-time trade alerts if you're never there to see them in real time?

This open-source Chrome extension captures new text messages from a selected Discord channel and forwards them to a selected Muse chat. Trading is the flagship use case, but the message-routing concept applies to many AI workflows.

**Current release: 0.2.1 · Muse integration · Chrome 120+ · MIT license**

> [!WARNING]
> **ChatGPT integration — known issue (December 24, 2026):** Send button selection and automatic submission are currently unreliable. Messages may appear in the composer without being sent. Do not rely on ChatGPT for unattended delivery. Muse is the currently working, recommended destination. Claude and Grok remain experimental and have not been verified on live signed-in sites.

## Demo

Watch it work end to end. A message posts in Discord on the left, and the extension relays it into the Muse chat on the right, where it is sent automatically.

- [Watch the 72 second demo on X](https://x.com/asknaksha/status/2136237925121871967)
- [Watch the recording here on GitHub](assets/demo.mp4)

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

**Requirements:** Chrome 120 or newer, a signed-in Discord web tab, and a signed-in Muse web tab. No Node.js, Python, API keys, OCR, paid API calls, or build step are needed to run the extension.

### 1. Install the Chrome extension

1. On this repository's GitHub page, choose **Code → Download ZIP**, then extract the ZIP into a permanent folder. Alternatively, clone the repository:

   ```sh
   git clone https://github.com/bivasb/discord-to-ai-agent.git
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


## Compatibility and limitations

Muse is the stable integration. A [multi-provider release candidate](https://github.com/bivasb/discord-to-ai-agent/tree/multi-provider-0.3.0) includes experimental adapters for ChatGPT, Claude and Grok. ChatGPT automatic sending is unreliable in live use; the stable Muse release remains recommended. Keep Chrome and both connected tabs open, with Discord at the newest messages. Sleeping devices, discarded tabs and network interruptions can interrupt capture. Text inside images is not extracted. Use only content you have permission to forward and check applicable platform terms. Delivery is not guaranteed exactly once.

## Privacy

Captured messages and queue data are stored locally in Chrome. Forwarding shares the selected content with Muse through your signed-in session. No brokerage credentials or trading API are required by the extension.

## Documentation

- [Full technical guide](docs/technical-guide.md): installation, upgrades, recovery, tests and limitations.
- [Validation notes](validation.md)
- [MIT license](LICENSE)

## Get involved

Try the extension with a test channel. Open an issue with feedback, compatibility requests or ideas for new workflows. If you find it useful, star the repository.

