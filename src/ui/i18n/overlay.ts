import type { AnswerLanguage, MeetingPlatform } from '@/src/core/contracts';
import {
  ERROR_STRINGS_EN,
  ERROR_STRINGS_RU,
  ERROR_STRINGS_UK,
  formatProviderError,
  type ErrorStrings,
  type ErrorUsageStrings,
} from './errors';
import { formatSlavicCount, withOverrides, type StringOverrides } from './format';

export const ANSWER_MODE = {
  ru: {
    label: 'Режим ответа',
    fast: 'Быстро',
    think: 'Думать',
    fastDesc: 'Быстрый ответ, но может ошибаться в сложных задачах.',
    thinkDesc: 'Медленнее, но точнее — модель сначала обдумывает ответ.',
    unavailable: 'Эта модель не поддерживает выбор режима.',
  },
  uk: {
    label: 'Режим відповіді',
    fast: 'Швидко',
    think: 'Думати',
    fastDesc: 'Швидка відповідь, але може помилятися у складних задачах.',
    thinkDesc: 'Повільніше, але точніше — модель спочатку обмірковує відповідь.',
    unavailable: 'Ця модель не підтримує вибір режиму.',
  },
  en: {
    label: 'Answer mode',
    fast: 'Fast',
    think: 'Think',
    fastDesc: 'Fast response, though it can make mistakes on harder tasks.',
    thinkDesc: 'Slower but more accurate — the model thinks before answering.',
    unavailable: 'This model does not support mode selection.',
  },
};

interface OverlayUsageStrings extends ErrorUsageStrings {
  viewLimitsButton: string;
  lowLimitBadge: (percent: number) => string;
  lowLimitTooltip: (percent: number, resetDuration?: string) => string;
}

interface OverlayMascotStrings {
  petAction: string;
  emptyListeningTitle: string;
}

/** Strings bundled into the meeting content scripts: overlay UI, errors, and provider details only. */
export interface OverlaySurfaceStrings extends ErrorStrings {
  brand: string;
  status: {
    listening: string;
    capturing: string;
    /** The screenshot's text is being read on the device. */
    reading: string;
    thinking: string;
    streaming: string;
    captionsOff: string;
    noProvider: string;
    consentRequired: string;
    error: string;
    fallbackModel: string;
  };
  empty: {
    listeningAuto: string;
    listeningManualNoShortcut: string;
    listeningManualWithShortcut: (shortcut: string) => string;
    thinking: string;
    withdrawn: string;
    interrupted: string;
    noUtteranceHint: string;
    captionsOffHint: string;
    originalCaption: string;
    errorDetails: string;
    captionsOffTitle: string;
    captionsOffPrefix: string;
    /** The key that turns captions on, shown between prefix and suffix; null when there is none. */
    captionsOffKey: string | null;
    captionsOffSuffix: string;
    noProviderTitle: string;
    noProviderBody: string;
    /** Shown in place of the overlay when the extension was updated or reloaded during a call. */
    extensionUpdated: string;
  };
  /** The assistant gate (see `AssistantGate`): nothing is read or sent until the user acts. */
  gate: {
    consentTitle: string;
    consentBody: string;
  };
  actions: {
    answerLatest: string;
    showPartialAnswer: string;
    stop: string;
    copy: string;
    copied: string;
    collapse: string;
    visibilityTooltip: (shortcut: string | null, collapsed: boolean) => string;
    show: string;
    openSettings: string;
    /** When the popup could not be opened for the user (`action.openPopup` refused). */
    openSettingsHint: string;
    retry: string;
    displaySettings: string;
    prevAnswer: string;
    nextAnswer: string;
    jumpToBottom: string;
    backToLive: string;
    reloadTab: string;
    dismiss: string;
    openConsent: string;
  };
  display: {
    opacity: string;
    fontSize: string;
  };
  /** The screen question: a screenshot of the meeting tab goes to the user's AI. */
  screen: {
    button: string;
    capturing: string;
    buttonTooltip: (shortcut: string | null) => string;
    /** The one-time confirmation before the first screenshot. */
    confirm: (service: string) => string;
    send: string;
    cancel: string;
    /** Chrome allows the capture only after a shortcut or a toolbar icon click in the tab (activeTab). */
    shortcutHint: (shortcut: string | null) => string;
    /** Shown when the user triggers standalone Tests (Alt+Q) on a meeting tab. */
    useScreenOnCall: (shortcut: string | null) => string;
    failed: string;
    /** Marks an answer that came from a screenshot. */
    marker: string;
  };
  /** Active context documents strip and per-answer "sent with this answer" source chip. */
  context: {
    pause: string;
    resume: string;
    paused: string;
    confirmInSettings: string;
    docCount: (count: number) => string;
    sentChip: (count: number) => string;
  };
  usage: OverlayUsageStrings;
  mascot: OverlayMascotStrings;
}

export const OVERLAY_EN: OverlaySurfaceStrings = {
  brand: 'Studios',
  status: {
    listening: 'Listening',
    capturing: 'Capturing…',
    reading: 'Reading text…',
    thinking: 'Thinking…',
    streaming: 'Answering',
    captionsOff: 'Captions off',
    noProvider: 'No provider',
    consentRequired: 'Permission needed',
    error: 'Error',
    fallbackModel: 'backup',
  },
  empty: {
    listeningAuto: 'Listening for questions in the captions. Answers will appear here.',
    listeningManualNoShortcut: 'Auto-answer is off. Click Answer.',
    listeningManualWithShortcut: (shortcut) => `Auto-answer is off. Click Answer or press ${shortcut}.`,
    thinking: 'Preparing an answer…',
    withdrawn: 'The speaker answered their own question',
    interrupted: 'Interrupted',
    noUtteranceHint: 'No captions yet',
    captionsOffHint: 'Turn on captions (C)',
    originalCaption: 'Captions',
    errorDetails: 'Details',
    captionsOffTitle: 'Captions are off',
    captionsOffPrefix: 'Press',
    captionsOffKey: 'C',
    captionsOffSuffix: 'in Google Meet to turn on captions.',
    noProviderTitle: 'Connect an AI provider',
    noProviderBody: 'In Settings, sign in, use an API key or connect a local model.',
    extensionUpdated: 'Studios has been updated. Reload this tab to resume answers.',
  },
  gate: {
    consentTitle: 'Studios needs your permission',
    consentBody: 'Studios won’t read captions from this meeting until you approve the current connection.',
  },
  actions: {
    showPartialAnswer: 'Show answer',
    answerLatest: 'Answer',
    stop: 'Stop',
    copy: 'Copy',
    copied: 'Copied',
    collapse: 'Collapse',
    visibilityTooltip: (shortcut, collapsed) =>
      shortcut
        ? `${collapsed ? 'Show overlay' : 'Collapse to an icon'} · press ${shortcut} to hide completely`
        : `${collapsed ? 'Show overlay' : 'Collapse to an icon'} · use the extension icon to hide completely`,
    show: 'Show',
    openSettings: 'Open settings',
    openSettingsHint: 'Click the Studios icon in your browser toolbar to open settings.',
    retry: 'Retry',
    displaySettings: 'Appearance',
    prevAnswer: 'Previous answer',
    nextAnswer: 'Next answer',
    jumpToBottom: 'Jump to bottom',
    backToLive: 'Back to live',
    reloadTab: 'Reload tab',
    dismiss: 'Dismiss',
    openConsent: 'Allow in settings',
  },
  display: {
    opacity: 'Transparency',
    fontSize: 'Font size',
  },
  screen: {
    button: 'Ask about screen',
    capturing: 'Capturing…',
    buttonTooltip: (shortcut) =>
      shortcut ? `Ask about screen (${shortcut})` : 'Ask about screen',
    confirm: (service) => `A screenshot of this tab will be sent to ${service}. Studios won’t save it.`,
    send: 'Send',
    cancel: 'Cancel',
    shortcutHint: (shortcut) =>
      shortcut
        ? `To allow screenshots in this tab, press ${shortcut} or click the Studios icon in your browser toolbar.`
        : 'To allow screenshots in this tab, click the Studios icon in your browser toolbar.',
    useScreenOnCall: (shortcut) =>
      shortcut ? `On calls, use ${shortcut} — Ask about screen.` : 'On calls, use Ask about screen.',
    failed: 'Couldn’t take a screenshot. Open the meeting tab and try again.',
    marker: 'Screenshot',
  },
  context: {
    pause: 'Pause',
    resume: 'Resume',
    paused: 'Paused',
    confirmInSettings: 'Confirm AI',
    docCount: (n) => (n === 1 ? '1 file' : `${n} files`),
    sentChip: (n) => (n === 1 ? 'Sent with 1 file' : `Sent with ${n} files`),
  },
  errors: ERROR_STRINGS_EN.errors,
  providerDetails: ERROR_STRINGS_EN.providerDetails,
  retryAfter: ERROR_STRINGS_EN.retryAfter,
  usage: {
    ...ERROR_STRINGS_EN.usage,
    viewLimitsButton: 'My ChatGPT limits',
    lowLimitBadge: (percent) => `${percent}% left`,
    lowLimitTooltip: (percent, reset) =>
      reset
        ? `${percent}% of your ChatGPT limit remains. Resets in ${reset}.`
        : `${percent}% of your ChatGPT limit remains.`,
  },
  mascot: {
    petAction: 'Pet Tisha',
    emptyListeningTitle: 'Tisha is listening',
  },
};

export const OVERLAY_RU: OverlaySurfaceStrings = {
  brand: 'Studios',
  status: {
    listening: 'Слушаю',
    capturing: 'Снимаю…',
    reading: 'Распознаю текст…',
    thinking: 'Думаю…',
    streaming: 'Отвечаю',
    captionsOff: 'Субтитры выкл.',
    noProvider: 'Нет провайдера',
    consentRequired: 'Нужно разрешение',
    error: 'Ошибка',
    fallbackModel: 'запасная',
  },
  empty: {
    listeningAuto: 'Слушаю субтитры. Ответ появится, когда прозвучит вопрос.',
    listeningManualNoShortcut: 'Автоответ выключен. Нажмите «Ответить».',
    listeningManualWithShortcut: (shortcut) => `Автоответ выключен. Нажмите «Ответить» или ${shortcut}.`,
    thinking: 'Подбираю ответ…',
    withdrawn: 'Спикер ответил сам',
    interrupted: 'Прервано',
    noUtteranceHint: 'Пока нет реплик',
    captionsOffHint: 'Включите субтитры (C)',
    originalCaption: 'Субтитры',
    errorDetails: 'Подробности',
    captionsOffTitle: 'Субтитры выключены',
    captionsOffPrefix: 'Нажмите',
    captionsOffKey: 'C',
    captionsOffSuffix: 'в Google Meet, чтобы включить субтитры.',
    noProviderTitle: 'Подключите AI-провайдера',
    noProviderBody: 'В настройках войдите в аккаунт, укажите ключ API или подключите локальную модель.',
    extensionUpdated: 'Studios обновился. Перезагрузите вкладку, чтобы подсказки снова работали.',
  },
  gate: {
    consentTitle: 'Нужно ваше разрешение',
    consentBody: 'Studios не читает субтитры этого звонка, пока вы не разрешите текущее подключение.',
  },
  actions: {
    showPartialAnswer: 'Показать ответ',
    answerLatest: 'Ответить',
    stop: 'Стоп',
    copy: 'Копировать',
    copied: 'Скопировано',
    collapse: 'Свернуть',
    visibilityTooltip: (shortcut, collapsed) =>
      shortcut
        ? `${collapsed ? 'Показать окно' : 'Свернуть в значок'} · ${shortcut} — скрыть полностью`
        : `${collapsed ? 'Показать окно' : 'Свернуть в значок'} · скрыть полностью через значок расширения`,
    show: 'Показать',
    openSettings: 'Открыть настройки',
    openSettingsHint: 'Нажмите значок Studios на панели браузера, чтобы открыть настройки.',
    retry: 'Повторить',
    displaySettings: 'Внешний вид',
    prevAnswer: 'Предыдущий ответ',
    nextAnswer: 'Следующий ответ',
    jumpToBottom: 'К концу',
    backToLive: 'К текущему',
    reloadTab: 'Перезагрузить',
    dismiss: 'Закрыть',
    openConsent: 'Разрешить в настройках',
  },
  display: {
    opacity: 'Прозрачность',
    fontSize: 'Шрифт',
  },
  screen: {
    button: 'Скрин экрана',
    capturing: 'Снимаю…',
    buttonTooltip: (shortcut) =>
      shortcut ? `Скрин экрана (${shortcut})` : 'Скрин экрана',
    confirm: (service) => `Снимок этой вкладки будет отправлен в ${service}. Studios его не сохраняет.`,
    send: 'Отправить',
    cancel: 'Отмена',
    shortcutHint: (shortcut) =>
      shortcut
        ? `Чтобы разрешить снимки в этой вкладке, нажмите ${shortcut} или значок Studios на панели браузера.`
        : 'Чтобы разрешить снимки в этой вкладке, нажмите значок Studios на панели браузера.',
    useScreenOnCall: (shortcut) =>
      shortcut ? `На звонках используйте ${shortcut} — Скрин экрана.` : 'На звонках используйте «Скрин экрана».',
    failed: 'Не удалось сделать снимок. Откройте вкладку со звонком и попробуйте ещё раз.',
    marker: 'Скрин экрана',
  },
  context: {
    pause: 'Пауза',
    resume: 'Продолжить',
    paused: 'Пауза',
    confirmInSettings: 'Подтвердить',
    docCount: (n) => formatSlavicCount(n, 'файл', 'файла', 'файлов'),
    sentChip: (n) => `Отправлено: ${formatSlavicCount(n, 'файл', 'файла', 'файлов')}`,
  },
  errors: ERROR_STRINGS_RU.errors,
  providerDetails: ERROR_STRINGS_RU.providerDetails,
  retryAfter: ERROR_STRINGS_RU.retryAfter,
  usage: {
    ...ERROR_STRINGS_RU.usage,
    viewLimitsButton: 'Мои лимиты ChatGPT',
    lowLimitBadge: (percent) => `Лимит ${percent}%`,
    lowLimitTooltip: (percent, reset) =>
      reset
        ? `Осталось ${percent}% лимита ChatGPT. Сброс через ${reset}.`
        : `Осталось ${percent}% лимита ChatGPT.`,
  },
  mascot: {
    petAction: 'Погладить Тишу',
    emptyListeningTitle: 'Тиша прислушивается',
  },
};

export const OVERLAY_UK: OverlaySurfaceStrings = {
  brand: 'Studios',
  status: {
    listening: 'Слухаю',
    capturing: 'Знімаю…',
    reading: 'Розпізнаю текст…',
    thinking: 'Думаю…',
    streaming: 'Відповідаю',
    captionsOff: 'Субтитри вимк.',
    noProvider: 'Немає провайдера',
    consentRequired: 'Потрібен дозвіл',
    error: 'Помилка',
    fallbackModel: 'запасна',
  },
  empty: {
    listeningAuto: 'Слухаю субтитри. Відповідь зʼявиться, коли пролунає питання.',
    listeningManualNoShortcut: 'Автовідповідь вимкнена. Натисніть «Відповісти».',
    listeningManualWithShortcut: (shortcut) => `Автовідповідь вимкнена. Натисніть «Відповісти» або ${shortcut}.`,
    thinking: 'Готую відповідь…',
    withdrawn: 'Спікер відповів сам',
    interrupted: 'Перервано',
    noUtteranceHint: 'Поки немає реплік',
    captionsOffHint: 'Увімкніть субтитри (C)',
    originalCaption: 'Субтитри',
    errorDetails: 'Подробиці',
    captionsOffTitle: 'Субтитри вимкнено',
    captionsOffPrefix: 'Натисніть',
    captionsOffKey: 'C',
    captionsOffSuffix: 'у Google Meet, щоб увімкнути субтитри.',
    noProviderTitle: 'Підключіть AI-провайдера',
    noProviderBody: 'У налаштуваннях увійдіть в обліковий запис, укажіть ключ API або підключіть локальну модель.',
    extensionUpdated: 'Studios оновився. Перезавантажте вкладку, щоб підказки знову працювали.',
  },
  gate: {
    consentTitle: 'Потрібен ваш дозвіл',
    consentBody: 'Studios не читає субтитри цього дзвінка, доки ви не дозволите поточне підключення.',
  },
  actions: {
    showPartialAnswer: 'Показати відповідь',
    answerLatest: 'Відповісти',
    stop: 'Стоп',
    copy: 'Копіювати',
    copied: 'Скопійовано',
    collapse: 'Згорнути',
    visibilityTooltip: (shortcut, collapsed) =>
      shortcut
        ? `${collapsed ? 'Показати вікно' : 'Згорнути у значок'} · ${shortcut} — сховати повністю`
        : `${collapsed ? 'Показати вікно' : 'Згорнути у значок'} · сховати повністю через значок розширення`,
    show: 'Показати',
    openSettings: 'Відкрити налаштування',
    openSettingsHint: 'Натисніть значок Studios на панелі браузера, щоб відкрити налаштування.',
    retry: 'Повторити',
    displaySettings: 'Вигляд',
    prevAnswer: 'Попередня відповідь',
    nextAnswer: 'Наступна відповідь',
    jumpToBottom: 'До кінця',
    backToLive: 'До поточної',
    reloadTab: 'Перезавантажити',
    dismiss: 'Закрити',
    openConsent: 'Дозволити в налаштуваннях',
  },
  display: {
    opacity: 'Прозорість',
    fontSize: 'Шрифт',
  },
  screen: {
    button: 'Знімок екрана',
    capturing: 'Знімаю…',
    buttonTooltip: (shortcut) =>
      shortcut ? `Знімок екрана (${shortcut})` : 'Знімок екрана',
    confirm: (service) => `Знімок цієї вкладки буде надіслано до ${service}. Studios його не зберігає.`,
    send: 'Надіслати',
    cancel: 'Скасувати',
    shortcutHint: (shortcut) =>
      shortcut
        ? `Щоб дозволити знімки в цій вкладці, натисніть ${shortcut} або значок Studios на панелі браузера.`
        : 'Щоб дозволити знімки в цій вкладці, натисніть значок Studios на панелі браузера.',
    useScreenOnCall: (shortcut) =>
      shortcut ? `На дзвінках використовуйте ${shortcut} — Знімок екрана.` : 'На дзвінках використовуйте «Знімок екрана».',
    failed: 'Не вдалося зробити знімок. Відкрийте вкладку з дзвінком і спробуйте ще раз.',
    marker: 'Знімок екрана',
  },
  context: {
    pause: 'Пауза',
    resume: 'Продовжити',
    paused: 'Пауза',
    confirmInSettings: 'Підтвердити',
    docCount: (n) => formatSlavicCount(n, 'файл', 'файли', 'файлів'),
    sentChip: (n) => `Надіслано: ${formatSlavicCount(n, 'файл', 'файли', 'файлів')}`,
  },
  errors: ERROR_STRINGS_UK.errors,
  providerDetails: ERROR_STRINGS_UK.providerDetails,
  retryAfter: ERROR_STRINGS_UK.retryAfter,
  usage: {
    ...ERROR_STRINGS_UK.usage,
    viewLimitsButton: 'Мої ліміти ChatGPT',
    lowLimitBadge: (percent) => `Ліміт ${percent}%`,
    lowLimitTooltip: (percent, reset) =>
      reset
        ? `Залишилось ${percent}% ліміту ChatGPT. Скидання через ${reset}.`
        : `Залишилось ${percent}% ліміту ChatGPT.`,
  },
  mascot: {
    petAction: 'Погладити Тишу',
    emptyListeningTitle: 'Тиша прислухається',
  },
};

/** What differs on the Zoom web client: how to turn captions on. */
export const OVERLAY_ZOOM: Record<AnswerLanguage, StringOverrides<OverlaySurfaceStrings>> = {
  en: {
    empty: {
      captionsOffHint: 'Turn on captions in Zoom',
      captionsOffPrefix: 'Click Captions (CC) in the Zoom toolbar or look under More.',
      captionsOffKey: null,
      captionsOffSuffix: '',
    },
  },
  ru: {
    empty: {
      captionsOffHint: 'Включите субтитры в Zoom',
      captionsOffPrefix: 'Нажмите «Субтитры» (CC) на нижней панели Zoom или найдите их в меню «Ещё».',
      captionsOffKey: null,
      captionsOffSuffix: '',
    },
  },
  uk: {
    empty: {
      captionsOffHint: 'Увімкніть субтитри в Zoom',
      captionsOffPrefix: 'Натисніть «Субтитри» (CC) на нижній панелі Zoom або знайдіть їх у меню «Більше».',
      captionsOffKey: null,
      captionsOffSuffix: '',
    },
  },
};

const OVERLAY_DICTIONARIES: Record<MeetingPlatform, Record<AnswerLanguage, OverlaySurfaceStrings>> = {
  meet: { en: OVERLAY_EN, ru: OVERLAY_RU, uk: OVERLAY_UK },
  zoom: {
    en: withOverrides(OVERLAY_EN, OVERLAY_ZOOM.en),
    ru: withOverrides(OVERLAY_RU, OVERLAY_ZOOM.ru),
    uk: withOverrides(OVERLAY_UK, OVERLAY_ZOOM.uk),
  },
};

export function getOverlayStrings(language: AnswerLanguage, platform: MeetingPlatform = 'meet'): OverlaySurfaceStrings {
  return OVERLAY_DICTIONARIES[platform][language];
}

export { formatProviderError };
