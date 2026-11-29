import type { AnswerLanguage } from '@/src/core/contracts';
import {
  ERROR_STRINGS_RU,
  ERROR_STRINGS_UK,
  formatProviderError,
  type ErrorStrings,
  type ErrorUsageStrings,
} from './errors';

interface OverlayUsageStrings extends ErrorUsageStrings {
  viewLimitsButton: string;
  lowLimitBadge: (percent: number) => string;
  lowLimitTooltip: (percent: number, resetDuration?: string) => string;
}

interface OverlayMascotStrings {
  petAction: string;
  emptyListeningTitle: string;
}

/** Strings bundled into the Meet content script: overlay UI, errors, and provider details only. */
export interface OverlaySurfaceStrings extends ErrorStrings {
  brand: string;
  status: {
    listening: string;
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
    collapseTooltip: (shortcut: string | null) => string;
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
  usage: OverlayUsageStrings;
  mascot: OverlayMascotStrings;
}

export const OVERLAY_RU: OverlaySurfaceStrings = {
  brand: 'Studios',
  status: {
    listening: 'Слушаю',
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
    captionsOffSuffix: 'в Google Meet, чтобы включить субтитры.',
    noProviderTitle: 'Подключите AI-провайдера',
    noProviderBody: 'Выберите модель и ключ API в настройках, чтобы получать ответы.',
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
    collapseTooltip: (shortcut) =>
      shortcut
        ? `Свернуть в значок · ${shortcut} — скрыть полностью`
        : 'Свернуть в значок · скрыть полностью через значок расширения',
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
    captionsOffSuffix: 'у Google Meet, щоб увімкнути субтитри.',
    noProviderTitle: 'Підключіть AI-провайдера',
    noProviderBody: 'Оберіть модель і ключ API в налаштуваннях, щоб отримувати відповіді.',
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
    collapseTooltip: (shortcut) =>
      shortcut
        ? `Згорнути у значок · ${shortcut} — сховати повністю`
        : 'Згорнути у значок · сховати повністю через значок розширення',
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

const OVERLAY_DICTIONARIES: Record<AnswerLanguage, OverlaySurfaceStrings> = {
  ru: OVERLAY_RU,
  uk: OVERLAY_UK,
};

export function getOverlayStrings(language: AnswerLanguage): OverlaySurfaceStrings {
  return OVERLAY_DICTIONARIES[language];
}

export { formatProviderError };
