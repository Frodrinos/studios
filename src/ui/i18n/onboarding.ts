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
    captionsButtonSuffix: string;
    captionsLanguageHint: string;
    captionsMockLang: string;
    doneTitle: string;
    doneBody: string;
    doneHowtoOverlay: string;
    doneHowtoAnswer: string;
    doneHowtoAnswerUnassigned: string;
    doneHowtoHide: string;
    doneHowtoHideUnassigned: string;
    doneSoloTest: (shortcut: string) => string;
    doneSoloTestNoShortcut: string;
    openTestCall: string;
    goToSettings: string;
  };
}

export const ONBOARDING_RU: OnboardingSurfaceStrings = {
  onboarding: {
    pageTitle: 'Studios — Добро пожаловать',
    skip: 'Пропустить',
    back: 'Назад',
    next: 'Далее',
    stepOf: (step, total) => `Шаг ${step} из ${total}`,
    welcomeTitle: 'Привет! Я Тиша из Studios',
    welcomeBody: 'Studios читает субтитры в Google Meet, замечает вопросы и сразу подсказывает ответы в окне поверх звонка.',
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
    captionsButtonSuffix: 'во время звонка.',
    captionsLanguageHint: 'Установите язык субтитров в Meet таким же, на котором идёт звонок (русский или украинский).',
    captionsMockLang: 'Субтитры: RU / UK',
    doneTitle: 'Всё готово!',
    doneBody: 'Тиша начеку и готова помогать на звонках в Google Meet.',
    doneHowtoOverlay: 'Окно с ответами появляется в Google Meet, когда включены субтитры',
    doneHowtoAnswer: 'ответить на последнюю фразу сейчас',
    doneHowtoAnswerUnassigned: 'Кнопка «Ответить» в окне — ответить на последнюю фразу сейчас',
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
    welcomeBody: 'Studios читає субтитри в Google Meet, помічає питання й одразу підказує відповіді у вікні поверх дзвінка.',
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
    captionsButtonSuffix: 'під час дзвінка.',
    captionsLanguageHint: 'Оберіть мову субтитрів у Meet таку саму, якою триває дзвінок (українська або російська).',
    captionsMockLang: 'Субтитри: UK / RU',
    doneTitle: 'Усе готово!',
    doneBody: 'Тиша напоготові й готова допомагати на дзвінках у Google Meet.',
    doneHowtoOverlay: 'Вікно з відповідями зʼявляється в Google Meet, коли увімкнені субтитри',
    doneHowtoAnswer: 'відповісти на останню фразу зараз',
    doneHowtoAnswerUnassigned: 'Кнопка «Відповісти» у вікні — відповісти на останню фразу зараз',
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
