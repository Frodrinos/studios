import { redactSecrets } from '@/src/docs/safety';
import type { ProviderError, ProviderId } from '@/src/core/contracts';
import { PROVIDER_ERROR_MESSAGES } from '@/src/core/provider-error-messages';
import { formatDurationParts } from './format';

export const API_KEY_REQUIRED = PROVIDER_ERROR_MESSAGES['api-key-required'];

export interface ErrorUsageStrings {
  chatgptLimitReached: string;
  chatgptRateLimit: string;
  resetIn: (duration: string) => string;
  formatDuration: (ms: number) => string;
}

export interface ErrorStrings {
  errors: Record<ProviderError['code'], string>;
  providerDetails: {
    permissionMissing: string;
    credentialsUnavailable: string;
    chatgptAuth: string;
    chatgptTimeout: string;
    chatgptNoAnswer: string;
    chatgptUsageUnavailable: string;
    chatgptNotEligible: string;
    anthropicRefusal: string;
    emptyCompletion: string;
    emptyCompletionTokenLimit: string;
    extensionWorkerRestarted: string;
    consentRequired: string;
    contextOverflow: string;
    invalidBaseUrl: string;
    geminiPaidModelUnavailable: string;
    geminiAllFreeExhausted: (resetDuration: string) => string;
    ollamaOriginRejected: string;
    ollamaNoModels: string;
    chromeAiUnavailable: string;
    chromeAiNotDownloaded: string;
    chromeAiDownloading: string;
    chromeAiWrongLanguage: string;
    chromeAiRepetitive: string;
    chromeAiPromptTooLong: string;
    chromeAiFailed: string;
    visionUnsupported: string;
    screenNoText: string;
    imageRejected: string;
  };
  retryAfter: (seconds: number) => string;
  usage: ErrorUsageStrings;
}

export const ERROR_STRINGS_EN: ErrorStrings = {
  errors: {
    auth: 'Invalid API key or expired session. Check your settings.',
    'rate-limit': 'Provider request limit reached.',
    quota: 'You’ve used up your provider quota or balance.',
    network: 'Can’t reach the provider. Check your internet connection.',
    'bad-request': 'The provider rejected the request. Check the selected model.',
    server: 'The provider is temporarily unavailable. Try again.',
    aborted: 'Answer stopped.',
    unknown: 'Couldn’t get an answer from the provider.',
  },
  retryAfter: (seconds) => `Try again in ${seconds} s.`,
  providerDetails: {
    permissionMissing: 'Open Settings and allow access to the provider’s domain.',
    credentialsUnavailable: 'Couldn’t read your saved credentials. Reconnect the provider in Studios settings.',
    chatgptAuth: 'ChatGPT rejected the sign-in. Check plan access in Settings or sign in again.',
    chatgptTimeout: 'ChatGPT didn’t respond in time. Try again.',
    chatgptNoAnswer: 'ChatGPT returned no answer. Try rephrasing the question.',
    chatgptUsageUnavailable: 'ChatGPT plan limits are temporarily unavailable. Try again later.',
    chatgptNotEligible: 'This account or workspace doesn’t support using your ChatGPT plan in the extension. Choose another account or provider.',
    anthropicRefusal: 'Claude declined the request. Try rephrasing the question.',
    emptyCompletion: 'The model returned no answer. Rephrase the question or choose another model.',
    emptyCompletionTokenLimit: 'The model ran out of tokens before answering. Shorten the question or choose a faster model.',
    extensionWorkerRestarted: 'The extension disconnected. Request the answer again.',
    consentRequired: 'Studios needs your permission to send captions to this AI service.',
    contextOverflow: 'The request was too long for this model’s context window. Try a shorter question or pause context documents.',
    invalidBaseUrl: 'Enter an HTTPS URL or a local address such as http://localhost.',
    geminiPaidModelUnavailable:
      'This model requires a paid Gemini key. Choose a model without the Paid badge or enable billing in Google AI Studio.',
    geminiAllFreeExhausted: (resetDuration) =>
      `You’ve reached today’s free Gemini limits. They reset in ${resetDuration}. Connect ChatGPT or enable billing in Google AI Studio.`,
    ollamaOriginRejected:
      'Ollama rejected the browser request. Configure OLLAMA_ORIGINS=chrome-extension://* on the Ollama server and restart it.',
    ollamaNoModels: 'Ollama has no chat models. Run ollama pull <model> and try again.',
    chromeAiUnavailable:
      'Chrome built-in AI is unavailable in this browser or on this device. Choose another provider in Settings.',
    chromeAiNotDownloaded:
      'Install the missing model on the official Google Chrome AI page, then click Check and connect in Settings.',
    chromeAiDownloading:
      'Chrome is still downloading the model. Wait a moment and try again.',
    chromeAiWrongLanguage:
      'Chrome built-in AI couldn’t answer in the requested language. Try again or choose another provider.',
    chromeAiRepetitive:
      'Chrome built-in AI started repeating itself. Request the answer again.',
    chromeAiPromptTooLong:
      'The context is too long for Chrome built-in AI. Shorten the question or choose another provider.',
    chromeAiFailed: 'Chrome built-in AI couldn’t finish the answer. Try again.',
    visionUnsupported:
      'This model can’t read images. To ask about the screen, choose a model that supports images in Settings.',
    screenNoText:
      'Studios couldn’t read the text on screen, and this model can’t read images. Choose a model that supports images.',
    imageRejected: 'Couldn’t send the screenshot. Try again.',
  },
  usage: {
    chatgptRateLimit: 'Too many requests. Try again shortly.',
    chatgptLimitReached: 'You’ve reached your ChatGPT plan limit.',
    resetIn: (duration) => `Resets in ${duration}.`,
    formatDuration: (ms) => formatDurationParts(ms, { sec: 's', min: 'min', hour: 'h' }),
  },
};

export const ERROR_STRINGS_RU: ErrorStrings = {
  errors: {
    auth: 'Неверный ключ API или истекла авторизация. Проверьте настройки.',
    'rate-limit': 'Превышен лимит запросов провайдера.',
    quota: 'Закончился лимит или баланс у провайдера.',
    network: 'Нет связи с провайдером. Проверьте подключение к сети.',
    'bad-request': 'Провайдер отклонил запрос. Проверьте выбранную модель.',
    server: 'Провайдер временно недоступен. Попробуйте ещё раз.',
    aborted: 'Генерация остановлена.',
    unknown: 'Не удалось получить ответ от провайдера.',
  },
  retryAfter: (seconds) => `Попробуйте снова через ${seconds} с.`,
  providerDetails: {
    permissionMissing: 'Откройте настройки и разрешите доступ к домену провайдера.',
    credentialsUnavailable: 'Не удалось прочитать сохранённые данные входа. Подключите провайдера заново в настройках Studios.',
    chatgptAuth: 'ChatGPT отклонил авторизацию. Проверьте доступ к тарифу в настройках или войдите заново.',
    chatgptTimeout: 'ChatGPT не ответил вовремя. Попробуйте ещё раз.',
    chatgptNoAnswer: 'ChatGPT не вернул текст ответа. Попробуйте переформулировать вопрос.',
    chatgptUsageUnavailable: 'Доступ к лимитам тарифа ChatGPT временно недоступен. Попробуйте чуть позже.',
    chatgptNotEligible: 'Этот аккаунт или рабочее пространство не поддерживает использование тарифа ChatGPT в расширении. Выберите другой аккаунт или провайдера.',
    anthropicRefusal: 'Claude отказался отвечать на запрос. Попробуйте переформулировать вопрос.',
    emptyCompletion: 'Модель не вернула текст ответа. Переформулируйте вопрос или выберите другую модель.',
    emptyCompletionTokenLimit: 'Модель исчерпала лимит токенов до начала ответа. Сократите вопрос или выберите более быструю модель.',
    extensionWorkerRestarted: 'Связь с расширением прервалась. Запросите ответ ещё раз.',
    consentRequired: 'Studios не отправляет субтитры этому ИИ-сервису без вашего разрешения.',
    contextOverflow: 'Запрос превысил контекстное окно модели. Попробуйте задать вопрос короче или поставить контекстные документы на паузу.',
    invalidBaseUrl: 'Укажите адрес с https:// или локальный адрес, например http://localhost.',
    geminiPaidModelUnavailable:
      'Эта модель недоступна на бесплатном ключе Gemini — выберите модель без пометки «Платная» или подключите оплату в Google AI Studio.',
    geminiAllFreeExhausted: (resetDuration) =>
      `Бесплатные лимиты Gemini на сегодня закончились. Сброс через ${resetDuration}. Подключите ChatGPT или оплату в Google AI Studio.`,
    ollamaOriginRejected:
      'Ollama отклонила запрос браузера. Задайте OLLAMA_ORIGINS=chrome-extension://* на сервере Ollama и перезапустите его.',
    ollamaNoModels: 'В Ollama нет моделей для чата. Установите модель командой ollama pull <модель> и попробуйте снова.',
    chromeAiUnavailable:
      'Встроенный ИИ Chrome недоступен в этом браузере или на этом устройстве. Выберите другого провайдера в настройках.',
    chromeAiNotDownloaded:
      'Модель встроенного ИИ Chrome ещё не загружена. Установите её на официальной странице Google Chrome AI и нажмите «Проверить и подключить» в настройках.',
    chromeAiDownloading:
      'Модель встроенного ИИ Chrome ещё загружается. Подождите немного и попробуйте снова.',
    chromeAiWrongLanguage:
      'Встроенный ИИ Chrome не смог ответить по-русски или по-украински. Попробуйте ещё раз или выберите другого провайдера.',
    chromeAiRepetitive:
      'Встроенный ИИ Chrome зациклился на повторах. Попробуйте запросить ответ ещё раз.',
    chromeAiPromptTooLong:
      'Контекст слишком длинный для встроенного ИИ Chrome. Попробуйте повторить вопрос короче или выберите другого провайдера.',
    chromeAiFailed: 'Встроенный ИИ Chrome не смог завершить ответ. Попробуйте ещё раз.',
    visionUnsupported:
      'Выбранная модель не принимает изображения. Чтобы спрашивать по экрану, выберите в настройках модель с поддержкой изображений.',
    screenNoText:
      'Не удалось прочитать текст на экране, а выбранная модель не принимает изображения. Чтобы спрашивать по картинке, выберите модель с поддержкой изображений.',
    imageRejected: 'Не удалось отправить снимок, попробуйте ещё раз.',
  },
  usage: {
    chatgptRateLimit: 'Слишком много запросов. Повторите попытку чуть позже.',
    chatgptLimitReached: 'Достигнут лимит тарифа ChatGPT.',
    resetIn: (duration) => `Сброс через ${duration}.`,
    formatDuration: (ms) => formatDurationParts(ms, { sec: 'с', min: 'мин', hour: 'ч' }),
  },
};

export const ERROR_STRINGS_UK: ErrorStrings = {
  errors: {
    auth: 'Невірний ключ API або завершилася авторизація. Перевірте налаштування.',
    'rate-limit': 'Перевищено ліміт запитів провайдера.',
    quota: 'Закінчився ліміт або баланс у провайдера.',
    network: 'Немає звʼязку з провайдером. Перевірте підключення до мережі.',
    'bad-request': 'Провайдер відхилив запит. Перевірте обрану модель.',
    server: 'Провайдер тимчасово недоступний. Спробуйте ще раз.',
    aborted: 'Генерацію зупинено.',
    unknown: 'Не вдалося отримати відповідь від провайдера.',
  },
  retryAfter: (seconds) => `Спробуйте знову через ${seconds} с.`,
  providerDetails: {
    permissionMissing: 'Відкрийте налаштування й надайте доступ до домену провайдера.',
    credentialsUnavailable: 'Не вдалося прочитати збережені дані входу. Підключіть провайдера знову в налаштуваннях Studios.',
    chatgptAuth: 'ChatGPT відхилив авторизацію. Перевірте доступ до тарифу в налаштуваннях або увійдіть знову.',
    chatgptTimeout: 'ChatGPT не відповів вчасно. Спробуйте ще раз.',
    chatgptNoAnswer: 'ChatGPT не повернув текст відповіді. Спробуйте переформулювати запитання.',
    chatgptUsageUnavailable: 'Ліміти тарифу ChatGPT тимчасово недоступні. Спробуйте трохи пізніше.',
    chatgptNotEligible: 'Цей обліковий запис або робочий простір не підтримує використання тарифу ChatGPT у розширенні. Оберіть інший обліковий запис або провайдера.',
    anthropicRefusal: 'Claude відмовився відповідати на запит. Спробуйте переформулювати запитання.',
    emptyCompletion: 'Модель не повернула текст відповіді. Переформулюйте запитання або оберіть іншу модель.',
    emptyCompletionTokenLimit: 'Модель вичерпала ліміт токенів до початку відповіді. Скоротіть запитання або оберіть швидшу модель.',
    extensionWorkerRestarted: 'Звʼязок із розширенням перервався. Запросіть відповідь ще раз.',
    consentRequired: 'Studios не надсилає субтитри цьому ШІ-сервісу без вашого дозволу.',
    contextOverflow: 'Запит перевищив контекстне вікно моделі. Спробуйте коротше запитання або поставте контекстні документи на паузу.',
    invalidBaseUrl: 'Вкажіть адресу з https:// або локальну адресу, наприклад http://localhost.',
    geminiPaidModelUnavailable:
      'Ця модель недоступна на безкоштовному ключі Gemini — оберіть модель без позначки «Платна» або підключіть оплату в Google AI Studio.',
    geminiAllFreeExhausted: (resetDuration) =>
      `Безкоштовні ліміти Gemini на сьогодні закінчилися. Скидання через ${resetDuration}. Підключіть ChatGPT або оплату в Google AI Studio.`,
    ollamaOriginRejected:
      'Ollama відхилила запит браузера. Задайте OLLAMA_ORIGINS=chrome-extension://* на сервері Ollama та перезапустіть його.',
    ollamaNoModels: 'В Ollama немає моделей для чату. Встановіть модель командою ollama pull <модель> та спробуйте знову.',
    chromeAiUnavailable:
      'Вбудований ШІ Chrome недоступний у цьому браузері або на цьому пристрої. Оберіть іншого провайдера в налаштуваннях.',
    chromeAiNotDownloaded:
      'Модель вбудованого ШІ Chrome ще не завантажена. Встановіть її на офіційній сторінці Google Chrome AI та натисніть «Перевірити й підключити» в налаштуваннях.',
    chromeAiDownloading:
      'Модель вбудованого ШІ Chrome ще завантажується. Зачекайте трохи й спробуйте знову.',
    chromeAiWrongLanguage:
      'Вбудований ШІ Chrome не зміг відповісти українською чи російською. Спробуйте ще раз або оберіть іншого провайдера.',
    chromeAiRepetitive:
      'Вбудований ШІ Chrome зациклився на повторах. Спробуйте запросити відповідь ще раз.',
    chromeAiPromptTooLong:
      'Контекст задовгий для вбудованого ШІ Chrome. Спробуйте повторити питання коротше або оберіть іншого провайдера.',
    chromeAiFailed: 'Вбудований ШІ Chrome не зміг завершити відповідь. Спробуйте ще раз.',
    visionUnsupported:
      'Обрана модель не приймає зображень. Щоб питати за екраном, оберіть у налаштуваннях модель із підтримкою зображень.',
    screenNoText:
      'Не вдалося прочитати текст на екрані, а обрана модель не приймає зображень. Щоб питати за картинкою, оберіть модель із підтримкою зображень.',
    imageRejected: 'Не вдалося надіслати знімок, спробуйте ще раз.',
  },
  usage: {
    chatgptRateLimit: 'Забагато запитів. Спробуйте ще раз за мить.',
    chatgptLimitReached: 'Досягнуто ліміту тарифу ChatGPT.',
    resetIn: (duration) => `Скидання через ${duration}.`,
    formatDuration: (ms) => formatDurationParts(ms, { sec: 'с', min: 'хв', hour: 'год' }),
  },
};

export const ERROR_STRINGS = { en: ERROR_STRINGS_EN, ru: ERROR_STRINGS_RU, uk: ERROR_STRINGS_UK };

export function isChatGptPlanLimit(error: ProviderError): boolean {
  return error.code === 'quota' && Boolean(error.detail?.split(' · ').includes('subscription_sharing_usage_limit_exceeded'));
}

export function formatProviderError(
  error: ProviderError,
  strings: ErrorStrings & { settings?: { enterApiKey: string } },
  options?: { providerId?: ProviderId; includeDetail?: boolean },
): string {
  const text = describeProviderError(error, strings, options);
  return options?.includeDetail !== false && error.detail ? `${text} (${redactSecrets(error.detail).text})` : text;
}

function describeProviderError(
  error: ProviderError,
  strings: ErrorStrings & { settings?: { enterApiKey: string } },
  options?: { providerId?: ProviderId },
): string {
  if (error.code === 'auth' && error.detail === 'credentials-unavailable') return strings.providerDetails.credentialsUnavailable;
  switch (error.reason) {
    case 'api-key-required':
      if (strings.settings?.enterApiKey) return strings.settings.enterApiKey;
      break;
    case 'host-permission': return strings.providerDetails.permissionMissing;
    case 'gemini-paid-model': return strings.providerDetails.geminiPaidModelUnavailable;
    case 'gemini-free-exhausted': {
      const resetMs = error.retryAfterMs && error.retryAfterMs > 0 ? error.retryAfterMs : 60 * 60 * 1000;
      return strings.providerDetails.geminiAllFreeExhausted(strings.usage.formatDuration(resetMs));
    }
    case 'chatgpt-timeout': return strings.providerDetails.chatgptTimeout;
    case 'chatgpt-no-answer': return strings.providerDetails.chatgptNoAnswer;
    case 'chatgpt-usage-unavailable': return strings.providerDetails.chatgptUsageUnavailable;
    case 'chatgpt-not-eligible': return strings.providerDetails.chatgptNotEligible;
    case 'anthropic-refusal': return strings.providerDetails.anthropicRefusal;
    case 'empty-completion': return strings.providerDetails.emptyCompletion;
    case 'token-limit': return strings.providerDetails.emptyCompletionTokenLimit;
    case 'worker-restarted': return strings.providerDetails.extensionWorkerRestarted;
    case 'consent-required': return strings.providerDetails.consentRequired;
    case 'context-overflow': return strings.providerDetails.contextOverflow;
    case 'invalid-base-url': return strings.providerDetails.invalidBaseUrl;
    case 'ollama-origin': return strings.providerDetails.ollamaOriginRejected;
    case 'ollama-no-models': return strings.providerDetails.ollamaNoModels;
    case 'chrome-ai-unavailable': return strings.providerDetails.chromeAiUnavailable;
    case 'chrome-ai-not-downloaded': return strings.providerDetails.chromeAiNotDownloaded;
    case 'chrome-ai-downloading': return strings.providerDetails.chromeAiDownloading;
    case 'chrome-ai-wrong-language': return strings.providerDetails.chromeAiWrongLanguage;
    case 'chrome-ai-repetitive': return strings.providerDetails.chromeAiRepetitive;
    case 'chrome-ai-prompt-too-long': return strings.providerDetails.chromeAiPromptTooLong;
    case 'chrome-ai-failed': return strings.providerDetails.chromeAiFailed;
    case 'vision-unsupported': return strings.providerDetails.visionUnsupported;
    case 'screen-no-text': return strings.providerDetails.screenNoText;
    case 'image-rejected': return strings.providerDetails.imageRejected;
  }
  if (options?.providerId === 'chatgpt' && error.code === 'auth') return strings.providerDetails.chatgptAuth;
  if (options?.providerId === 'chatgpt' && error.code === 'rate-limit') {
    return strings.usage.chatgptRateLimit;
  }
  if (options?.providerId === 'chatgpt' && isChatGptPlanLimit(error)) {
    const base = strings.usage.chatgptLimitReached;
    if (error.retryAfterMs && error.retryAfterMs > 0) {
      return `${base} ${strings.usage.resetIn(strings.usage.formatDuration(error.retryAfterMs))}`;
    }
    return base;
  }
  const base = strings.errors[error.code] ?? strings.errors.unknown;
  if (error.code === 'rate-limit' && error.retryAfterMs && error.retryAfterMs > 0) {
    const seconds = Math.max(1, Math.ceil(error.retryAfterMs / 1000));
    return `${base} ${strings.retryAfter(seconds)}`;
  }
  return base;
}
