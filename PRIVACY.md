# Studios privacy policy

Effective November 28, 2026. Developer: [Frodrinos](https://github.com/Frodrinos). Contact: kerquismanagment@gmail.com. Policy address: {{POLICY_URL}}.

## What Studios uses

Studios reads the captions displayed in a Google Meet call, including other participants’ words and speaker labels. It identifies your own speech from the label or your display name. To suggest an answer, it processes the question or phrase, a recent caption excerpt with speaker labels, your name when available, any topic you entered, and your answer language and style. It does not record audio or video. Automatic mode can start a request while someone is speaking. At maximum sensitivity even a statement can trigger a request. Inform participants and obtain any required permission first.

## Who receives it

Your browser sends the prompt directly to the selected destination below. It receives the generated answer for the overlay. Network services see your IP address. Connecting can also contact the service for sign-in, credential validation, model lists, token refresh or usage limits. Studios has no backend, telemetry or advertising.

| Connection | Recipient |
| --- | --- |
| OpenRouter | OpenRouter (`openrouter.ai`) and the provider serving the selected model |
| Groq | Groq (`api.groq.com`) |
| DeepSeek | DeepSeek (`api.deepseek.com`) |
| Anthropic | Anthropic (`api.anthropic.com`) |
| OpenAI API | OpenAI API (`api.openai.com`) |
| Gemini API | Google (`generativelanguage.googleapis.com`) |
| ChatGPT (if enabled) | OpenAI (`auth.openai.com` for sign-in, `api.openai.com` for answers) |
| Chrome built-in AI | Gemini Nano on this device. Chrome may first download the model. |
| Ollama / custom API | The configured server and any service it forwards to. Ollama runs entirely on-device only with a local server and local model. |

## Storage, retention and deletion

Recent captions, speaker timing, prompts and answers are held in memory in the Meet tab. The overlay shows up to five recent answer entries. Closing the tab clears its in-memory history. Matching open Meet URLs helps detect a call and defer updates. Studios does not keep a browsing history.

In your Chrome profile, Studios saves the topic, connection address, model and cached catalog, language, answer and overlay preferences, onboarding state and usage information (answer and token counts, quota and reset times). Depending on the connection it can also save API keys, OAuth access and refresh tokens, expiry, account email or ID, client registration and an installation identifier. Temporary sign-in state, including the callback, is held in session storage. The Meet site can retain display and optional console-debug flags in site storage.

This revision stores saved credentials in local extension storage restricted to trusted extension contexts. Chrome does not sync these records. This revision does not apply its own encryption at rest to credentials. The Meet page does not receive the key. Remote connections use HTTPS. A local server can use HTTP on loopback.

Clear the topic or delete a connection in Settings. Revoke a key or account authorization with the issuing service. Settings and caches can persist between sessions. Uninstalling clears extension storage. Clear Meet site data in Chrome to remove site flags. Pausing or closing the tab cannot recall a prompt already delivered. Contact the recipient for its retention period and deletion options.

## Limited Use, children and changes

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements. Studios uses this information to provide caption-based suggestions and the controls that support them. Studios does not sell it, use it for advertising or use it for credit or lending decisions. [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

Studios is not directed to children. Changes will be posted at the policy address with a revised effective date. For privacy or deletion questions, write to kerquismanagment@gmail.com without including credentials or real meeting transcripts.
