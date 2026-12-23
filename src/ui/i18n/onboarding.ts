import type { AnswerLanguage } from '@/src/core/contracts';
import type { StringOverrides } from './format';

export interface OnboardingSurfaceStrings {
  onboarding: {
    pageTitle: string;
    skip: string;
    back: string;
    next: string;
    stepOf: (step: number, total: number) => string;
    welcomeTitle: string;
    welcomeBody: string;
    connectTitle: string;
    connectSubtitle: string;
    chatgptHint: string;
    orDivider: string;
    geminiTitle: string;
    geminiBadge: string;
    geminiGetKey: string;
    geminiLimitNote: string;
    moreProviders: string;
    connectedStatus: (providerName: string, model: string) => string;
    connectNextHint: string;
    captionsTitle: string;
    captionsSubtitle: string;
    captionsButtonPrefix: string;
    captionsButtonMiddle: string;
    /** The key that turns captions on, shown between middle and suffix; null when there is none. */
    captionsKey: string | null;
    captionsButtonSuffix: string;
    captionsLanguageHint: string;
    /** An extra step shown when not empty (Zoom: join from the browser). */
    captionsBrowserHint: string;
    captionsMockLang: string;
    doneTitle: string;
    doneBody: string;
    doneHowtoOverlay: string;
    doneHowtoAnswer: string;
    doneHowtoAnswerUnassigned: string;
    doneHowtoScreen: string;
    doneHowtoTest: string;
    doneHowtoHide: string;
    doneHowtoHideUnassigned: string;
    doneSoloTest: (shortcut: string) => string;
    doneSoloTestNoShortcut: string;
    openTestCall: string;
    goToSettings: string;
  };
}

export const ONBOARDING_EN: OnboardingSurfaceStrings = {
  onboarding: {
    pageTitle: 'Welcome to Studios',
    skip: 'Skip',
    back: 'Back',
    next: 'Next',
    stepOf: (step, total) => `Step ${step} of ${total}`,
    welcomeTitle: 'Hi! I’m Tisha from Studios',
    welcomeBody: 'Studios reads captions in Google Meet or Zoom, spots questions and suggests answers in an overlay during your call.',
    connectTitle: 'Connect an AI provider',
    connectSubtitle: 'Keys and tokens stay in your browser.',
    chatgptHint: 'Use your ChatGPT plan without a separate API key',
    orDivider: 'or',
    geminiTitle: 'Gemini',
    geminiBadge: 'Free key',
    geminiGetKey: 'Get a key',
    geminiLimitNote: 'Free with daily limits. Studios switches models automatically.',
    moreProviders: 'Other providers',
    connectedStatus: (provider, model) => `Connected to ${provider} · ${model}`,
    connectNextHint: 'Connect a provider to continue',
    captionsTitle: 'Turn on captions in Google Meet',
    captionsSubtitle: 'Studios reads caption text only. It doesn’t record audio.',
    captionsButtonPrefix: 'Click',
    captionsButtonMiddle: 'in the Meet toolbar or press',
    captionsKey: 'C',
    captionsButtonSuffix: 'during your call.',
    captionsLanguageHint: 'Set the Meet caption language to match the conversation (English, Russian or Ukrainian).',
    captionsBrowserHint: '',
    captionsMockLang: 'Captions: EN / RU / UK',
    doneTitle: 'You’re all set!',
    doneBody: 'Tisha is ready to help in Google Meet.',
    doneHowtoOverlay: 'The overlay appears in Google Meet when captions are on',
    doneHowtoAnswer: 'answer the latest phrase now',
    doneHowtoAnswerUnassigned: 'Click Answer in the overlay to answer the latest phrase',
    doneHowtoScreen: 'ask about the screen during a call',
    doneHowtoTest: 'answer a practice question on another tab',
    doneHowtoHide: 'hide or show the overlay',
    doneHowtoHideUnassigned: 'Use the extension icon to hide or show the overlay',
    doneSoloTest: (shortcut) =>
      `To try it on your own, turn on captions, ask a question and press ${shortcut}.`,
    doneSoloTestNoShortcut:
      'To try it on your own, turn on captions, ask a question and click Answer.',
    openTestCall: 'Start a test call',
    goToSettings: 'Go to settings',
  },
};

export const ONBOARDING_RU: OnboardingSurfaceStrings = {
  onboarding: {
    pageTitle: 'Studios — Добро пожаловать',
    skip: 'Пропустить',
    back: 'Назад',
    next: 'Далее',
    stepOf: (step, total) => `Шаг ${step} из ${total}`,
    welcomeTitle: 'Привет! Я Тиша из Studios',
    welcomeBody: 'Studios читает субтитры в Google Meet или Zoom, замечает вопросы и сразу подсказывает ответы в окне поверх звонка.',
    connectTitle: 'Подключите ИИ',
    connectSubtitle: 'Ключи и токены хранятся только в вашем браузере.',
    chatgptHint: 'Через ваш тариф ChatGPT — без отдельного ключа API',
    orDivider: 'или',
    geminiTitle: 'Gemini',
    geminiBadge: 'Бесплатный ключ',
    geminiGetKey: 'Получить ключ',
    geminiLimitNote: 'Бесплатно, но с дневным лимитом — Studios переключает модели автоматически.',
    moreProviders: 'Другие провайдеры',
    connectedStatus: (provider, model) => `Подключено: ${provider} · ${model}`,
    connectNextHint: 'Подключите провайдера, чтобы продолжить',
    captionsTitle: 'Включите субтитры в Google Meet',
    captionsSubtitle: 'Studios читает только текст субтитров — звук не записывается.',
    captionsButtonPrefix: 'Нажмите кнопку',
    captionsButtonMiddle: 'на нижней панели Meet или клавишу',
    captionsKey: 'C',
    captionsButtonSuffix: 'во время звонка.',
    captionsLanguageHint: 'Установите язык субтитров в Meet таким же, на котором идёт звонок (русский, украинский или английский).',
    captionsBrowserHint: '',
    captionsMockLang: 'Субтитры: RU / UK / EN',
    doneTitle: 'Всё готово!',
    doneBody: 'Тиша начеку и готова помогать на звонках в Google Meet.',
    doneHowtoOverlay: 'Окно с ответами появляется в Google Meet, когда включены субтитры',
    doneHowtoAnswer: 'ответить на последнюю фразу сейчас',
    doneHowtoAnswerUnassigned: 'Кнопка «Ответить» в окне — ответить на последнюю фразу сейчас',
    doneHowtoScreen: 'задать вопрос по экрану на звонке',
    doneHowtoTest: 'решить тренировочное задание в другой вкладке',
    doneHowtoHide: 'скрыть или показать окно',
    doneHowtoHideUnassigned: 'Значок расширения — скрыть или показать окно',
    doneSoloTest: (shortcut) =>
      `Проверить можно в одиночку: включите субтитры, скажите вопрос и нажмите ${shortcut}.`,
    doneSoloTestNoShortcut:
      'Проверить можно в одиночку: включите субтитры, скажите вопрос и нажмите «Ответить».',
    openTestCall: 'Открыть тестовый звонок',
    goToSettings: 'Перейти в настройки',
  },
};

export const ONBOARDING_UK: OnboardingSurfaceStrings = {
  onboarding: {
    pageTitle: 'Studios — Вітаємо',
    skip: 'Пропустити',
    back: 'Назад',
    next: 'Далі',
    stepOf: (step, total) => `Крок ${step} із ${total}`,
    welcomeTitle: 'Привіт! Я Тиша зі Studios',
    welcomeBody: 'Studios читає субтитри в Google Meet або Zoom, помічає питання й одразу підказує відповіді у вікні поверх дзвінка.',
    connectTitle: 'Підключіть ШІ',
    connectSubtitle: 'Ключі та токени зберігаються лише у вашому браузері.',
    chatgptHint: 'Через ваш тариф ChatGPT — без окремого ключа API',
    orDivider: 'або',
    geminiTitle: 'Gemini',
    geminiBadge: 'Безкоштовний ключ',
    geminiGetKey: 'Отримати ключ',
    geminiLimitNote: 'Безкоштовно, але з денним лімітом — Studios перемикає моделі автоматично.',
    moreProviders: 'Інші провайдери',
    connectedStatus: (provider, model) => `Підключено: ${provider} · ${model}`,
    connectNextHint: 'Підключіть провайдера, щоб продовжити',
    captionsTitle: 'Увімкніть субтитри в Google Meet',
    captionsSubtitle: 'Studios читає лише текст субтитрів — звук не записується.',
    captionsButtonPrefix: 'Натисніть кнопку',
    captionsButtonMiddle: 'на нижній панелі Meet або клавішу',
    captionsKey: 'C',
    captionsButtonSuffix: 'під час дзвінка.',
    captionsLanguageHint: 'Оберіть мову субтитрів у Meet таку саму, якою триває дзвінок (українська, російська або англійська).',
    captionsBrowserHint: '',
    captionsMockLang: 'Субтитри: UK / RU / EN',
    doneTitle: 'Усе готово!',
    doneBody: 'Тиша напоготові й готова допомагати на дзвінках у Google Meet.',
    doneHowtoOverlay: 'Вікно з відповідями зʼявляється в Google Meet, коли увімкнені субтитри',
    doneHowtoAnswer: 'відповісти на останню фразу зараз',
    doneHowtoAnswerUnassigned: 'Кнопка «Відповісти» у вікні — відповісти на останню фразу зараз',
    doneHowtoScreen: 'запитати про екран під час дзвінка',
    doneHowtoTest: 'розв’язати тренувальне завдання в іншій вкладці',
    doneHowtoHide: 'сховати або показати вікно',
    doneHowtoHideUnassigned: 'Значок розширення — сховати або показати вікно',
    doneSoloTest: (shortcut) =>
      `Перевірити можна наодинці: увімкніть субтитри, скажіть питання й натисніть ${shortcut}.`,
    doneSoloTestNoShortcut:
      'Перевірити можна наодинці: увімкніть субтитри, скажіть питання й натисніть «Відповісти».',
    openTestCall: 'Відкрити тестовий дзвінок',
    goToSettings: 'Перейти до налаштувань',
  },
};

/** What differs when Zoom is the platform. */
export const ONBOARDING_ZOOM: Record<AnswerLanguage, StringOverrides<OnboardingSurfaceStrings>> = {
  en: {
    onboarding: {
      captionsTitle: 'Turn on captions in Zoom',
      captionsButtonMiddle: 'in the Zoom toolbar or under More during your call.',
      captionsKey: null,
      captionsButtonSuffix: '',
      captionsLanguageHint:
        'Set the Zoom speaking language to match the conversation (English, Russian or Ukrainian).',
      captionsBrowserHint:
        'Studios works in the Zoom web client. Select “Join from your browser” in the invitation.',
      doneBody: 'Tisha is ready to help in Zoom.',
      doneHowtoOverlay: 'The overlay appears in Zoom when captions are on',
      openTestCall: 'Open Zoom in your browser',
    },
  },
  ru: {
    onboarding: {
      captionsTitle: 'Включите субтитры в Zoom',
      captionsButtonMiddle: 'на нижней панели Zoom (или в меню «Ещё») во время звонка.',
      captionsKey: null,
      captionsButtonSuffix: '',
      captionsLanguageHint:
        'Выберите в Zoom язык речи для субтитров — тот, на котором идёт звонок (русский, украинский или английский).',
      captionsBrowserHint:
        'Studios работает в Zoom в браузере: в приглашении выберите «Войти из браузера» (Join from your browser).',
      doneBody: 'Тиша начеку и готова помогать на звонках в Zoom.',
      doneHowtoOverlay: 'Окно с ответами появляется в Zoom, когда включены субтитры',
      openTestCall: 'Открыть Zoom в браузере',
    },
  },
  uk: {
    onboarding: {
      captionsTitle: 'Увімкніть субтитри в Zoom',
      captionsButtonMiddle: 'на нижній панелі Zoom (або в меню «Більше») під час дзвінка.',
      captionsKey: null,
      captionsButtonSuffix: '',
      captionsLanguageHint:
        'Оберіть у Zoom мову мовлення для субтитрів — ту, якою триває дзвінок (українська, російська або англійська).',
      captionsBrowserHint:
        'Studios працює в Zoom у браузері: у запрошенні оберіть «Приєднатися з браузера» (Join from your browser).',
      doneBody: 'Тиша напоготові й готова допомагати на дзвінках у Zoom.',
      doneHowtoOverlay: 'Вікно з відповідями зʼявляється в Zoom, коли увімкнені субтитри',
      openTestCall: 'Відкрити Zoom у браузері',
    },
  },
};
