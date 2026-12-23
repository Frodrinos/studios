<img src="public/icon.svg" width="64" height="64" alt="">

# Studios

A Chrome extension for Google Meet and the Zoom web client. It reads the call's live captions, notices questions
addressed to you and shows a short answer in a small overlay on top of the call. It can also answer questions about
the shared screen and check practice questions on other web pages.

**Free and open source.** No payments, no servers of its own, no telemetry. Answers come from the AI service you
connect.

## Features

- Question detection for English, Russian and Ukrainian, with an early start while the speaker is still talking.
- Streaming answers in a draggable overlay with Markdown and math. Hide the overlay with `Alt+H`, answer the
  latest phrase on demand with `Alt+A`.
- Screen questions: `Alt+S` takes a screenshot of the call tab and answers from it.
- Tests: `Alt+Q` answers the question on a regular web page outside Meet and Zoom.
- Context documents: add PDF, DOCX, PPTX, text, code or images to a set, and answers use the matching parts.
  Files are parsed and searched on your device.
- Fast and Think modes on models that support reasoning.
- Interface and answers in English, Russian and Ukrainian.
- AI connections:
  - ChatGPT sign-in;
  - OpenRouter sign-in;
  - API keys for OpenAI, Anthropic, Gemini, Groq and DeepSeek;
  - any OpenAI-compatible endpoint;
  - Chrome built-in AI (Gemini Nano);
  - a local Ollama.
- Google Meet by default. Zoom works in the browser (`app.zoom.us/wc`); access to Zoom sites is optional and
  requested only when you choose Zoom in Settings.
- Captions are processed only after you agree to send them to the chosen service. Screenshots are taken only when you
  ask for one, and their text is read on your device with bundled OCR.
- Credentials are encrypted at rest. Provider host access is requested only for the provider you pick.

Use Studios only where AI help is allowed.

## Development

Requires Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev       # Chrome with the extension and hot reload
pnpm build     # production build in .output/chrome-mv3
```

Built with [WXT](https://wxt.dev), TypeScript, React and Tailwind CSS.

## Privacy

Read the [privacy policy](docs/privacy/index.md) in English, Russian or Ukrainian.

## Bug reports

Open an issue in [GitHub Issues](https://github.com/Frodrinos/studios/issues). Issues are public: leave meeting text,
API keys and other credentials out of them.

## License

[MIT](LICENSE)

Google Meet is a trademark of Google LLC. Zoom is a trademark of Zoom Communications, Inc.
