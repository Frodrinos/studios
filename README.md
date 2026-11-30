<img src="public/icon.svg" width="64" height="64" alt="">

# Studios

A Chrome extension for Google Meet. It reads Meet's live captions, notices questions addressed to you and shows a
short answer in a small overlay on top of the call.

**Free and open source.** No payments, no servers of its own, no telemetry. Answers come from the AI service you
connect.

## Features

- Question detection for Russian and Ukrainian, with an early start while the speaker is still talking.
- Streaming answers in a draggable overlay with Markdown and math. Hide the overlay with `Alt+H`, answer the
  latest phrase on demand with `Alt+A`.
- AI connections:
  - ChatGPT sign-in;
  - OpenRouter sign-in;
  - API keys for OpenAI, Anthropic, Gemini, Groq and DeepSeek;
  - any OpenAI-compatible endpoint;
  - Chrome built-in AI (Gemini Nano);
  - a local Ollama.
- Captions are processed only after you agree to send them to the chosen service.
- Credentials are encrypted at rest. Provider host access is requested only for the provider you pick.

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
