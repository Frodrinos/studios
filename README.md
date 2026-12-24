<p align="center">
  <img src="public/icon.svg" width="96" height="96" alt="">
</p>

<h1 align="center">Studios</h1>

<p align="center">
  Answers to questions in Google Meet and Zoom, right on top of the call.<br>
  <b>Free. Open source. No tracking.</b>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/honfgpfbeiaadndiikndfeioamlaijmo"><img src="docs/media/chrome-web-store.png" width="248" alt="Available in the Chrome Web Store"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=DIIV2ePRkEw"><img src="docs/media/preview.webp" width="800" alt="Studios promo video: a question on a call and the answer that appears"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=DIIV2ePRkEw"><b>▶ Watch with sound</b></a> ·
  <a href="#features">Features</a> ·
  <a href="docs/privacy/index.md">Privacy policy</a> ·
  <a href="https://github.com/Frodrinos/studios/issues">Report a bug</a>
</p>

Studios is a Chrome extension that reads the live captions of a call, notices questions addressed to you and shows a
short answer in a small overlay. The answers come from the AI service you connect. Studios has no payments, no servers
of its own and no telemetry.

## Install

1. Add Studios from the [Chrome Web Store](https://chromewebstore.google.com/detail/honfgpfbeiaadndiikndfeioamlaijmo). It needs Chrome 140 or later.
2. Connect your AI: sign in, paste an API key or pick a model that runs on your computer.
3. Open a Google Meet call and turn on captions. For Zoom, choose it in Settings and join from the browser
   (`app.zoom.us/wc`).

Use Studios only where AI help is allowed.

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/captions.png" alt="An answer over a Google Meet call">
      <p><b>Answers from live captions.</b> Studios detects questions in English, Russian and Ukrainian and starts
      answering while the speaker is still talking.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/screen.png" alt="An answer about a shared slide">
      <p><b>Questions about the screen.</b> Press <kbd>Alt</kbd>+<kbd>S</kbd> to ask about the slide or document being
      presented.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/documents.png" alt="An answer based on added files">
      <p><b>Your own documents.</b> Add PDF, DOCX, PPTX, text, code or images. They are parsed and searched on your
      device, and answers use the matching parts.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/tests.png" alt="An answer to a practice question on a web page">
      <p><b>Practice questions.</b> Press <kbd>Alt</kbd>+<kbd>Q</kbd> on a regular web page to check yourself while
      studying.</p>
    </td>
  </tr>
</table>

- **Fast and Think modes** on models that support reasoning.
- **Three languages** for the interface and answers: English, Russian and Ukrainian.
- **Draggable overlay** with streaming answers, Markdown and math.

### Connect your own AI

<p align="center">
  <img src="docs/media/connections.png" width="720" alt="The connection screen with ChatGPT sign-in, Gemini and Chrome built-in AI">
</p>

| Connection | Options |
| --- | --- |
| Sign in | ChatGPT, OpenRouter |
| API key | OpenAI, Anthropic, Gemini, Groq, DeepSeek |
| On your computer | Chrome built-in AI (Gemini Nano), Ollama |
| Custom | Any OpenAI-compatible endpoint |

### Shortcuts

| Keys | Action |
| --- | --- |
| <kbd>Alt</kbd>+<kbd>A</kbd> | Answer the latest phrase |
| <kbd>Alt</kbd>+<kbd>S</kbd> | Ask about the shared screen |
| <kbd>Alt</kbd>+<kbd>Q</kbd> | Answer a practice question on a web page |
| <kbd>Alt</kbd>+<kbd>H</kbd> | Show or hide the overlay |

You can change them at `chrome://extensions/shortcuts`.

## Privacy

- Captions are processed only after you agree to send them to the service you chose.
- Screenshots are taken only when you ask for one. Text recognition runs on your device. The screenshot or its text
  goes only to the model you chose and is never saved.
- Requests go from your browser straight to that service.
- Keys and sign-in tokens are encrypted on your device.
- Access to Zoom and to each AI service is requested only when you pick it.

Read the full [privacy policy](docs/privacy/index.md) in English, Russian or Ukrainian.

## Development

Requires Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev       # Chrome with the extension and hot reload
pnpm build     # production build in .output/chrome-mv3
```

Built with [WXT](https://wxt.dev), TypeScript, React and Tailwind CSS.

## Bug reports

Open an issue in [GitHub Issues](https://github.com/Frodrinos/studios/issues). Issues are public: leave meeting text,
API keys and other credentials out of them.

## License

[MIT](LICENSE)

Google Meet is a trademark of Google LLC. Zoom is a trademark of Zoom Communications, Inc.
