---
title: Studios privacy policy
lang: en
permalink: /privacy/
---

# Studios privacy policy

[Русский](ru.md) · [Українська](uk.md)

Effective November 30, 2026. Developer [Frodrinos](https://github.com/Frodrinos).

<h2 id="what-happens-when-you-agree">What happens when you agree</h2>

By selecting Agree, you allow Studios to read captions in Google Meet and use the active AI connection to suggest answers. This includes automatic requests while automatic answers are on.

### Captions and answer requests

Studios reads your captions and other participants’ captions, including displayed speaker names. It uses your Meet display name when available and the meeting topic if you enter one. Studios does not record audio or video.

Each answer request uses the target question or phrase, a short excerpt of recent captions with speaker names, your display name when available, the topic if entered, and your answer language and style. Captions can contain personal, health or financial information if someone says it in the call. The suggested answer appears in the Meet overlay.

Automatic answers are on by default. When Studios detects another participant’s question, it automatically starts a request with your chosen AI connection, including through your ChatGPT plan if you chose ChatGPT sign-in. The request can start while the participant is still speaking. At maximum sensitivity, even a statement can trigger a request. If you turn off Ignore my speech, your own speech can also trigger automatic requests.

Turn off automatic answers to continue requesting suggestions manually from the overlay or with the keyboard shortcut. A manual request uses the latest eligible caption. Retrying an earlier suggestion can reuse its original caption excerpt. To stop caption processing for a connection, withdraw consent or remove the connection in Settings.

### Where requests go

Studios sends meeting data for answer generation directly to the AI connection you choose and allow. A network recipient can see your IP address. Remote endpoints use HTTPS. A server on this computer can use HTTP on a loopback address.

| Connection | Where the prompt goes |
| --- | --- |
| ChatGPT sign-in | OpenAI at `api.openai.com`, using your ChatGPT plan. Sign-in, token refresh and revocation use `auth.openai.com`. |
| OpenRouter sign-in or API key | `openrouter.ai`, which routes the request to the provider running the model. |
| OpenAI API key | `api.openai.com` |
| Anthropic API key | `api.anthropic.com` |
| Gemini API key | `generativelanguage.googleapis.com`. If free-model fallback is enabled, Studios can resend the prompt to another Gemini model on the same service. |
| Groq API key | `api.groq.com` |
| DeepSeek API key | `api.deepseek.com` |
| Custom OpenAI-compatible endpoint or Ollama | The server you configure. For Ollama, the default is `localhost:11434`. With a loopback address, the prompt stays on your computer if the server and model keep processing local. The server may forward it to another service. A remote server receives the prompt at its configured address. |
| Chrome built-in AI | Chrome runs Gemini Nano on your device. Chrome may download the model first. Studios sends no meeting data over the network for this connection. |

### Before you agree

Use Studios only where AI help is allowed. Before you start, tell the other participants what Studios reads and who will receive it. Get any permission required by your meeting rules or applicable law.

You accept your provider’s terms for your own account, including its rules on age, region and what data you may submit. Check the terms and data settings for your plan and model before you use them. Some free tiers may use inputs for training or allow human review. For example, where Gemini API Unpaid Services terms apply, Google may use inputs and outputs to improve its products and allow human review. Those terms prohibit submitting sensitive, confidential or personal information to those services. Use only a provider, plan and model whose rules and data handling allow the meeting data and respect the Limited Use restrictions. [Gemini API terms](https://ai.google.dev/gemini-api/terms)

Studios is not directed at anyone under 18. Providers may require you to be 18 or older.

## Sign-in and local storage

The service you connect to can receive authentication data before you allow caption processing. Studios sends API keys to the configured service for authentication. It can contact that service to validate a key or fetch the model list. ChatGPT and OpenRouter sign-in use OAuth with PKCE. OpenRouter exchanges the authorization code for an API key. ChatGPT exchanges the code for tokens and can refresh those tokens. Studios temporarily keeps ChatGPT sign-in state in Chrome session storage while it waits for the callback in the sign-in tab. It sends a random installation identifier to OpenAI during sign-in and can save your ChatGPT account email and ID and the client registration.

Studios encrypts saved API keys, OAuth tokens and ChatGPT account records with 256-bit AES-GCM in local extension storage. The non-extractable encryption key stays in the extension’s IndexedDB. Meet does not receive credentials. Studios stores preferences, the topic, connection addresses, model lists, consent choices and local usage data without this encryption. Usage data can include answer and token counts, quotas and reset times. These records stay in your Chrome profile. Studios does not sync them.

Studios checks open Meet tab addresses to delay extension updates during calls. It also checks the callback address in the ChatGPT sign-in tab during sign-in. Studios keeps no browsing history. It does not request your device location.

## Retention, deletion and support

Caption excerpts, prompts and answers are held in memory. The overlay keeps up to five recent answers. Closing the Meet tab clears its in-memory history.

- Withdraw consent in connection settings to stop caption capture and in-progress requests when that connection is active. This clears the caption buffer. Credentials stay saved until you remove the connection.
- Remove a connection in Settings to delete its saved credentials, settings and consent from Studios. Signing out of ChatGPT also clears its saved account records and attempts to revoke its refresh tokens. Revoke API keys or any remaining access with the issuing service.
- Clear the topic separately in Studios. Uninstalling Studios clears its extension storage. To remove the overlay display and optional debug flags stored on the Meet site, clear Meet’s site data in Chrome.

Stopping a request or deleting local data cannot recall data already sent. The recipient applies its own retention and deletion rules. Use the provider’s account controls or contact the provider to delete data it holds.

Studios has no servers of its own, advertising, analytics or telemetry. Settings can copy a diagnostic report to your clipboard. It contains technical details such as the extension and browser version, provider, last error category and response timing. It excludes meeting text and credentials. Studios sends no report automatically. You decide whether to paste it into an email or share it elsewhere.

## Limited Use

Studios will comply with the Chrome Web Store User Data Policy, including its Limited Use requirements, for all user data it accesses. This covers Meet captions and other data read from the Meet page, as well as data derived from them, including answer suggestions. Studios uses this data to provide caption-based answer suggestions and the controls that support them. Studios does not sell user data, use it for advertising, creditworthiness or lending, or transfer it except as allowed by the Limited Use requirements. [Chrome Web Store Limited Use policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

## Changes and contact

We post changes on this page and update the effective date. For privacy questions or support, write to [kerquismanagment@gmail.com](mailto:kerquismanagment@gmail.com). You can also report bugs in [GitHub Issues](https://github.com/Frodrinos/studios/issues). Issues are public, so anyone can read them. Leave credentials, API keys and meeting text out of emails and issues.
