import type { AnswerLanguage, ProviderId } from '@/src/core/contracts';
import type { StringOverrides } from './format';

export interface SettingsSurfaceStrings {
  settings: {
    providerLabel: string;
    signInOpenRouter: string;
    signingIn: string;
    oauthConnected: string;
    oauthFailed: string;
    apiKeyLabel: string;
    apiKeyPlaceholder: string;
    apiKeyOptional: string;
    showKey: string;
    hideKey: string;
    baseUrlLabel: string;
    baseUrlPlaceholder: string;
    modelLabel: string;
    loadModels: string;
    loadingModels: string;
    checkConnection: string;
    checking: string;
    assistantSection: string;
    languageLabel: string;
    interfaceLanguage: string;
    /** The Meet / Zoom switch, in Settings and on the onboarding welcome step. */
    platformLabel: string;
    /** Shown while Zoom is picked: only the browser web client works. */
    platformZoomNote: string;
    /** The user declined the Zoom permission: Studios stays on Meet. */
    platformDeclined: string;
    /** Zoom is picked but its permission was removed (for example in chrome://extensions). */
    platformAccessMissing: string;
    platformAllow: string;
    matchQuestion: string;
    styleLabel: string;
    styleShort: string;
    styleDetailed: string;
    autoAnswerLabel: string;
    autoAnswerDesc: string;
    sensitivityLabel: string;
    sensitivityBalanced: string;
    sensitivityBalancedDesc: string;
    sensitivityMax: string;
    sensitivityMaxDesc: string;
    ignoreSelfLabel: string;
    ignoreSelfDesc: string;
    topicLabel: string;
    topicHint: string;
    topicPlaceholder: string;
    overlaySection: string;
    overlayVisibleLabel: string;
    overlayHiddenSummary: string;
    animationsLabel: string;
    animationsDesc: string;
    diagnostics: {
      title: string;
      /** Followed by the support email (and the GitHub Issues link when it exists). */
      writeTo: string;
      issuesLink: string;
      copy: string;
      copied: string;
      copyError: string;
    };
    saveError: string;
    permissionDenied: string;
    enterApiKey: string;
    connections: {
      sectionTitle: string;
      emptyState: string;
      activeLabel: string;
      makeActive: string;
      deleteData: string;
      deletingData: string;
      deleteConfirmTitle: string;
      deleteConfirmBody: (providerName: string) => string;
      deleteConfirmCancel: string;
      deleteConfirmAction: string;
      addSectionTitle: string;
      addSectionSubtitle: string;
      orWithApiKey: string;
      geminiAutoFallback: string;
      geminiExhausted: (models: string, resetDuration: string) => string;
    };
    chatgpt: {
      continueButton: string;
      signingIn: string;
      cancelSignIn: string;
      accountFallback: string;
      signOut: string;
      signingOut: string;
      welcomeTitle: string;
      welcomeBody: string;
      gotIt: string;
      signOutUnconfirmed: string;
      errors: {
        'permission-denied': string;
        closed: string;
        interrupted: string;
        denied: string;
        'plan-not-enabled': string;
        network: string;
        failed: string;
      };
    };
    chromeAi: {
      title: string;
      badge: string;
      description: string;
      readyLabel: string;
      useButton: string;
      connecting: string;
      downloadableHint: string;
      officialLink: string;
      docsLink: string;
      checkButton: string;
      checkingButton: string;
      recheckButton: string;
      downloadingHint: string;
      connectedLabel: string;
      cardSubtitle: string;
      unavailableInSettings: string;
    };
  };
  modelPicker: {
    searchPlaceholder: string;
    clearSearch: string;
    loading: string;
    emptyList: string;
    emptySearch: string;
    resetSearch: string;
    retry: string;
    selectPlaceholder: string;
    moreModels: (count: number) => string;
    contextWindow: (size: string) => string;
    paidDescription: string;
    badges: {
      recommended: string;
      selected: string;
      fast: string;
      reasoning: string;
      free: string;
      preview: string;
      paid: string;
    };
  };
  providerPicker: {
    items: Record<ProviderId, { description: string; badge: string }>;
  };
  mascot: {
    emptyConnectionsTitle: string;
    settingsSaved: string;
  };
}

export const SETTINGS_EN: SettingsSurfaceStrings = {
  settings: {
    providerLabel: 'Provider',
    signInOpenRouter: 'Sign in with OpenRouter',
    signingIn: 'Connecting…',
    oauthConnected: 'OpenRouter key received.',
    oauthFailed: 'Couldn’t sign in with OpenRouter.',
    apiKeyLabel: 'API key',
    apiKeyPlaceholder: 'sk-…',
    apiKeyOptional: 'Optional',
    showKey: 'Show key',
    hideKey: 'Hide key',
    baseUrlLabel: 'Server URL',
    baseUrlPlaceholder: 'http://localhost:11434',
    modelLabel: 'Model',
    loadModels: 'Refresh list',
    loadingModels: 'Loading…',
    checkConnection: 'Test connection',
    checking: 'Checking…',
    assistantSection: 'Assistant',
    languageLabel: 'Answer language',
    interfaceLanguage: 'Interface language',
    platformLabel: 'Meeting platform',
    platformZoomNote:
      'Studios works in the Zoom web client (app.zoom.us). If your meeting is already open, reload the tab.',
    platformDeclined: 'Studios needs access to zoom.us to read Zoom captions. Google Meet is still selected.',
    platformAccessMissing: 'Allow access to zoom.us so Studios can read Zoom captions.',
    platformAllow: 'Allow',
    matchQuestion: 'Match question',
    styleLabel: 'Answer style',
    styleShort: 'Short',
    styleDetailed: 'Detailed',
    autoAnswerLabel: 'Answer questions automatically',
    autoAnswerDesc: 'Turn this off to answer only when you click Answer or press Alt+A.',
    sensitivityLabel: 'Sensitivity',
    sensitivityBalanced: 'Balanced',
    sensitivityBalancedDesc: 'Studios filters out statements locally to send fewer requests.',
    sensitivityMax: 'Maximum',
    sensitivityMaxDesc:
      'The model decides when to answer, even if captions are unclear. This sends more requests and uses up free limits faster.',
    ignoreSelfLabel: 'Ignore my speech',
    ignoreSelfDesc: 'Skip captions that Meet marks as yours.',
    topicLabel: 'Meeting topic',
    topicHint: 'Give the model context for more accurate answers',
    topicPlaceholder: 'For example, React project review',
    overlaySection: 'Meet overlay',
    overlayVisibleLabel: 'Show overlay in Meet',
    overlayHiddenSummary: 'Hidden',
    animationsLabel: 'Animations',
    animationsDesc: 'Turn off to improve performance on slower computers',
    diagnostics: {
      title: 'Report a problem',
      writeTo: 'Contact us',
      issuesLink: 'GitHub Issues',
      copy: 'Copy report details',
      copied: 'Copied',
      copyError: 'Couldn’t copy the report.',
    },
    saveError: 'Couldn’t save settings.',
    permissionDenied: 'Allow access to the provider’s domain to save this connection.',
    enterApiKey: 'Enter your API key.',
    connections: {
      sectionTitle: 'Connections',
      emptyState: 'No saved connections. Sign in with ChatGPT or add an API key below.',
      activeLabel: 'Active',
      makeActive: 'Make active',
      deleteData: 'Delete data',
      deletingData: 'Deleting…',
      deleteConfirmTitle: 'Delete connection data?',
      deleteConfirmBody: (provider) =>
        `This will remove the key, tokens and permissions for ${provider} from this browser.`,
      deleteConfirmCancel: 'Cancel',
      deleteConfirmAction: 'Delete data',
      addSectionTitle: 'Add a connection',
      addSectionSubtitle: 'ChatGPT, OpenRouter, API keys and local models',
      orWithApiKey: 'or use an API key',
      geminiAutoFallback: 'Switch free models automatically',
      geminiExhausted: (models, resetDuration) =>
        `Daily limit reached for ${models} · resets in ${resetDuration}`,
    },
    chatgpt: {
      continueButton: 'Continue with ChatGPT',
      signingIn: 'Connecting to ChatGPT…',
      cancelSignIn: 'Cancel',
      accountFallback: 'ChatGPT account',
      signOut: 'Sign out',
      signingOut: 'Signing out…',
      welcomeTitle: 'You’re using your ChatGPT plan',
      welcomeBody: 'Studios answers count toward your ChatGPT plan limits. Manage access and limits in ChatGPT settings.',
      gotIt: 'Got it',
      signOutUnconfirmed: 'You’re signed out on this device. OpenAI hasn’t confirmed that the session ended. You can disconnect the app in ChatGPT settings.',
      errors: {
        'permission-denied': 'Allow access to OpenAI domains and 127.0.0.1 to sign in with ChatGPT.',
        closed: 'The ChatGPT sign-in tab closed before you finished signing in.',
        interrupted: 'ChatGPT sign-in was interrupted. Start again.',
        denied: 'Access to ChatGPT was denied.',
        'plan-not-enabled': 'Studios couldn’t access your ChatGPT plan. Sign in again or choose another connection below.',
        network: 'Couldn’t reach OpenAI. Check your internet connection.',
        failed: 'Couldn’t sign in with ChatGPT. Try again.',
      },
    },
    chromeAi: {
      title: 'Chrome built-in AI',
      badge: 'Free · on device',
      description: 'Works without an account or API key. Your data stays on this device.',
      readyLabel: 'Gemini Nano is ready.',
      useButton: 'Use this model',
      connecting: 'Connecting…',
      downloadableHint:
        'Install Gemini Nano (about 2–3 GB) on Google’s official Chrome page, then come back and click Check and connect. Studios won’t download it for you.',
      officialLink: 'Open Google Chrome AI',
      docsLink: 'Google’s requirements and instructions',
      checkButton: 'Check and connect',
      checkingButton: 'Checking…',
      recheckButton: 'Check again',
      downloadingHint:
        'Chrome is downloading Gemini Nano in the background. When it finishes, click Check and connect.',
      connectedLabel: 'Connected',
      cardSubtitle: 'On device · no key',
      unavailableInSettings:
        'Chrome built-in AI is unavailable in this browser or on this device. Choose another provider above.',
    },
  },
  modelPicker: {
    searchPlaceholder: 'Search models…',
    clearSearch: 'Clear search',
    loading: 'Loading models…',
    emptyList: 'No models available',
    emptySearch: 'No matching models',
    resetSearch: 'Reset search',
    retry: 'Retry',
    selectPlaceholder: 'Choose a model',
    moreModels: (count) => `More models (${count})`,
    contextWindow: (size) => `${size} context`,
    paidDescription: 'Requires an API key with billing enabled',
    badges: {
      recommended: 'Recommended',
      selected: 'Selected',
      fast: 'Fast',
      reasoning: 'Reasoning',
      free: 'Free',
      preview: 'Preview',
      paid: 'Paid',
    },
  },
  providerPicker: {
    items: {
      gemini: {
        description: 'Fast Google Flash models on the free tier',
        badge: 'Free key available',
      },
      openrouter: {
        description: 'One key for Claude, GPT, Gemini and more',
        badge: 'Includes free models',
      },
      openai: {
        description: 'Direct access to OpenAI models',
        badge: 'API key',
      },
      groq: {
        description: 'Fast inference for open Llama models',
        badge: 'API key',
      },
      deepseek: {
        description: 'Low-cost DeepSeek models',
        badge: 'API key',
      },
      ollama: {
        description: 'Run models on your computer (localhost)',
        badge: 'Local · offline',
      },
      'openai-compatible': {
        description: 'Any endpoint that supports /v1/chat/completions',
        badge: 'Custom server',
      },
      anthropic: {
        description: 'Direct access to Claude models',
        badge: 'API key',
      },
      chatgpt: {
        description: 'Use your ChatGPT plan for requests',
        badge: 'ChatGPT plan',
      },
      'chrome-ai': {
        description: 'Built-in Gemini Nano without an account or key',
        badge: 'Free · on device',
      },
    },
  },
  mascot: {
    emptyConnectionsTitle: 'Tisha is napping',
    settingsSaved: 'Purr! Settings saved',
  },
};

export const SETTINGS_RU: SettingsSurfaceStrings = {
  settings: {
    providerLabel: 'Провайдер',
    signInOpenRouter: 'Войти через OpenRouter',
    signingIn: 'Подключение…',
    oauthConnected: 'Ключ OpenRouter получен.',
    oauthFailed: 'Не удалось выполнить вход через OpenRouter.',
    apiKeyLabel: 'Ключ API',
    apiKeyPlaceholder: 'sk-…',
    apiKeyOptional: 'Необязательно',
    showKey: 'Показать ключ',
    hideKey: 'Скрыть ключ',
    baseUrlLabel: 'URL сервера',
    baseUrlPlaceholder: 'http://localhost:11434',
    modelLabel: 'Модель',
    loadModels: 'Обновить список',
    loadingModels: 'Загрузка…',
    checkConnection: 'Проверить',
    checking: 'Проверка…',
    assistantSection: 'Ассистент',
    languageLabel: 'Язык ответов',
    interfaceLanguage: 'Язык интерфейса',
    platformLabel: 'Где проходят звонки',
    platformZoomNote:
      'Studios работает в Zoom в браузере (app.zoom.us), не в приложении Zoom. Уже открытый звонок перезагрузите.',
    platformDeclined: 'Без доступа к zoom.us Studios не прочитает субтитры Zoom, поэтому остаётся в Google Meet.',
    platformAccessMissing: 'Нет доступа к zoom.us: Studios не видит субтитры Zoom.',
    platformAllow: 'Разрешить',
    matchQuestion: 'Как в вопросе',
    styleLabel: 'Стиль ответа',
    styleShort: 'Кратко',
    styleDetailed: 'Подробно',
    autoAnswerLabel: 'Автоответ на вопросы',
    autoAnswerDesc: 'Отвечать автоматически, иначе только по кнопке или Alt+A.',
    sensitivityLabel: 'Чувствительность',
    sensitivityBalanced: 'Сбалансированная',
    sensitivityBalancedDesc: 'Расширение само отсеивает не-вопросы. Меньше запросов к ИИ.',
    sensitivityMax: 'Максимальная',
    sensitivityMaxDesc:
      'Ловит любой вопрос, даже невнятный или с ошибками субтитров. ИИ сам решает, отвечать ли. Больше запросов — на бесплатных лимитах (например, Gemini) они закончатся быстрее.',
    ignoreSelfLabel: 'Игнорировать мою речь',
    ignoreSelfDesc: 'Не отвечать на реплики, которые Meet отмечает как ваши.',
    topicLabel: 'Тема звонка',
    topicHint: 'Подсказка для ИИ — ответы будут точнее',
    topicPlaceholder: 'Например: созвон по React-проекту',
    overlaySection: 'Окно поверх Meet',
    overlayVisibleLabel: 'Окно на Meet',
    overlayHiddenSummary: 'Скрыто',
    animationsLabel: 'Анимации',
    animationsDesc: 'Выключите на слабом компьютере',
    diagnostics: {
      title: 'Сообщить о проблеме',
      writeTo: 'Напишите нам:',
      issuesLink: 'GitHub Issues',
      copy: 'Скопировать данные отчёта',
      copied: 'Скопировано',
      copyError: 'Не удалось скопировать.',
    },
    saveError: 'Не удалось сохранить настройки.',
    permissionDenied: 'Нет доступа к домену провайдера. Разрешите доступ, чтобы сохранить.',
    enterApiKey: 'Введите ключ API.',
    connections: {
      sectionTitle: 'Подключения',
      emptyState: 'Нет сохранённых подключений. Войдите через ChatGPT или добавьте ключ API ниже.',
      activeLabel: 'Активно',
      makeActive: 'Сделать активным',
      deleteData: 'Удалить данные',
      deletingData: 'Удаление…',
      deleteConfirmTitle: 'Удалить данные подключения?',
      deleteConfirmBody: (provider) =>
        `Ключ, токены и разрешения для ${provider} будут удалены из этого браузера.`,
      deleteConfirmCancel: 'Отмена',
      deleteConfirmAction: 'Удалить данные',
      addSectionTitle: 'Добавить подключение',
      addSectionSubtitle: 'ChatGPT, OpenRouter, ключи API и локальные модели',
      orWithApiKey: 'или по ключу API',
      geminiAutoFallback: 'Автопереключение бесплатных моделей',
      geminiExhausted: (models, resetDuration) =>
        `Сегодня исчерпаны: ${models} · сброс через ${resetDuration}`,
    },
    chatgpt: {
      continueButton: 'Continue with ChatGPT',
      signingIn: 'Подключение к ChatGPT…',
      cancelSignIn: 'Отмена',
      accountFallback: 'Аккаунт ChatGPT',
      signOut: 'Выйти',
      signingOut: 'Выход…',
      welcomeTitle: 'Вы используете свой тариф ChatGPT',
      welcomeBody: 'Ответы Studios будут расходовать лимит вашего тарифа ChatGPT. Управлять доступом и лимитами можно в настройках ChatGPT.',
      gotIt: 'Понятно',
      signOutUnconfirmed: 'Вы вышли локально, но отзыв сессии в OpenAI не подтверждён. Вы можете отключить приложение в настройках ChatGPT.',
      errors: {
        'permission-denied': 'Разрешите доступ к доменам OpenAI и 127.0.0.1, чтобы войти через ChatGPT.',
        closed: 'Вкладка входа ChatGPT была закрыта до завершения авторизации.',
        interrupted: 'Вход через ChatGPT был прерван. Начните вход заново.',
        denied: 'Доступ к ChatGPT не был предоставлен.',
        'plan-not-enabled': 'Использование тарифа ChatGPT не было разрешено. Повторите вход или выберите другой способ подключения ниже.',
        network: 'Не удалось подключиться к OpenAI. Проверьте подключение к сети.',
        failed: 'Не удалось выполнить вход через ChatGPT. Попробуйте ещё раз.',
      },
    },
    chromeAi: {
      title: 'Встроенный ИИ Chrome',
      badge: 'Бесплатно · на устройстве',
      description: 'Работает без аккаунта и ключа — ничего не покидает компьютер.',
      readyLabel: 'Модель Gemini Nano готова к работе.',
      useButton: 'Использовать',
      connecting: 'Подключение…',
      downloadableHint:
        'Studios не скачивает модель (~2–3 ГБ) сам. Установите Gemini Nano на официальной странице Google Chrome, затем вернитесь и нажмите «Проверить и подключить».',
      officialLink: 'Открыть страницу Google Chrome AI',
      docsLink: 'Требования и инструкция Google',
      checkButton: 'Проверить и подключить',
      checkingButton: 'Проверка…',
      recheckButton: 'Проверить снова',
      downloadingHint:
        'Chrome загружает Gemini Nano в фоне. Дождитесь завершения и нажмите «Проверить и подключить».',
      connectedLabel: 'Подключено',
      cardSubtitle: 'На устройстве · без ключа',
      unavailableInSettings:
        'Встроенный ИИ Chrome недоступен в этом браузере или на этом устройстве. Выберите другого провайдера выше.',
    },
  },
  modelPicker: {
    searchPlaceholder: 'Поиск модели…',
    clearSearch: 'Очистить поиск',
    loading: 'Загрузка моделей…',
    emptyList: 'Нет доступных моделей',
    emptySearch: 'Модели не найдены',
    resetSearch: 'Сбросить поиск',
    retry: 'Повторить',
    selectPlaceholder: 'Выберите модель',
    moreModels: (count) => `Ещё модели (${count})`,
    contextWindow: (size) => `${size} контекст`,
    paidDescription: 'Нужен ключ с оплатой (billing)',
    badges: {
      recommended: 'Рекомендуем',
      selected: 'Выбрана',
      fast: 'Быстрая',
      reasoning: 'Думающая',
      free: 'Бесплатно',
      preview: 'Превью',
      paid: 'Платная',
    },
  },
  providerPicker: {
    items: {
      gemini: {
        description: 'Быстрые модели Google Flash на бесплатном тарифе',
        badge: 'Есть бесплатный ключ',
      },
      openrouter: {
        description: 'Единый ключ для Claude, GPT, Gemini и других',
        badge: 'Много моделей, есть бесплатные',
      },
      openai: {
        description: 'Прямой доступ к моделям OpenAI по ключу',
        badge: 'Ключ API',
      },
      groq: {
        description: 'Сверхбыстрый инференс открытых моделей Llama',
        badge: 'Ключ API',
      },
      deepseek: {
        description: 'Недорогие модели DeepSeek по ключу',
        badge: 'Ключ API',
      },
      ollama: {
        description: 'Запуск моделей на вашем компьютере (localhost)',
        badge: 'Локально, без интернета',
      },
      'openai-compatible': {
        description: 'Любой endpoint с поддержкой /v1/chat/completions',
        badge: 'Свой сервер',
      },
      anthropic: {
        description: 'Прямой доступ к моделям Claude по ключу',
        badge: 'Ключ API',
      },
      chatgpt: {
        description: 'Запросы за счёт вашего тарифа ChatGPT',
        badge: 'Тариф ChatGPT',
      },
      'chrome-ai': {
        description: 'Встроенный Gemini Nano без аккаунта и ключа',
        badge: 'Бесплатно, на устройстве',
      },
    },
  },
  mascot: {
    emptyConnectionsTitle: 'Тиша пока дремлет',
    settingsSaved: 'Мур! Всё сохранено',
  },
};

export const SETTINGS_UK: SettingsSurfaceStrings = {
  settings: {
    providerLabel: 'Провайдер',
    signInOpenRouter: 'Увійти через OpenRouter',
    signingIn: 'Підключення…',
    oauthConnected: 'Ключ OpenRouter отримано.',
    oauthFailed: 'Не вдалося увійти через OpenRouter.',
    apiKeyLabel: 'Ключ API',
    apiKeyPlaceholder: 'sk-…',
    apiKeyOptional: 'Необовʼязково',
    showKey: 'Показати ключ',
    hideKey: 'Сховати ключ',
    baseUrlLabel: 'URL сервера',
    baseUrlPlaceholder: 'http://localhost:11434',
    modelLabel: 'Модель',
    loadModels: 'Оновити список',
    loadingModels: 'Завантаження…',
    checkConnection: 'Перевірити',
    checking: 'Перевірка…',
    assistantSection: 'Асистент',
    languageLabel: 'Мова відповідей',
    interfaceLanguage: 'Мова інтерфейсу',
    platformLabel: 'Де проходять дзвінки',
    platformZoomNote:
      'Studios працює в Zoom у браузері (app.zoom.us), не в застосунку Zoom. Уже відкритий дзвінок перезавантажте.',
    platformDeclined: 'Без доступу до zoom.us Studios не прочитає субтитри Zoom, тому залишається в Google Meet.',
    platformAccessMissing: 'Немає доступу до zoom.us: Studios не бачить субтитрів Zoom.',
    platformAllow: 'Дозволити',
    matchQuestion: 'Як у питанні',
    styleLabel: 'Стиль відповіді',
    styleShort: 'Стисло',
    styleDetailed: 'Детально',
    autoAnswerLabel: 'Автовідповідь на питання',
    autoAnswerDesc: 'Відповідати автоматично, інакше лише за кнопкою або Alt+A.',
    sensitivityLabel: 'Чутливість',
    sensitivityBalanced: 'Збалансована',
    sensitivityBalancedDesc: 'Розширення самостійно відсіює не-питання. Менше запитів до ШІ.',
    sensitivityMax: 'Максимальна',
    sensitivityMaxDesc:
      'Ловить будь-яке питання, навіть невиразне або з помилками субтитрів. ШІ сам вирішує, чи відповідати. Більше запитів — на безкоштовних лімітах (наприклад, Gemini) вони закінчаться швидше.',
    ignoreSelfLabel: 'Ігнорувати мою мову',
    ignoreSelfDesc: 'Не відповідати на репліки, які Meet позначає як ваші.',
    topicLabel: 'Тема дзвінка',
    topicHint: 'Підказка для ШІ — відповіді будуть точнішими',
    topicPlaceholder: 'Наприклад: дзвінок по React-проєкту',
    overlaySection: 'Вікно поверх Meet',
    overlayVisibleLabel: 'Вікно на Meet',
    overlayHiddenSummary: 'Сховано',
    animationsLabel: 'Анімації',
    animationsDesc: 'Вимкніть на слабкому компʼютері',
    diagnostics: {
      title: 'Повідомити про проблему',
      writeTo: 'Напишіть нам:',
      issuesLink: 'GitHub Issues',
      copy: 'Скопіювати дані звіту',
      copied: 'Скопійовано',
      copyError: 'Не вдалося скопіювати.',
    },
    saveError: 'Не вдалося зберегти налаштування.',
    permissionDenied: 'Немає доступу до домену провайдера. Надайте дозвіл, щоб зберегти.',
    enterApiKey: 'Введіть ключ API.',
    connections: {
      sectionTitle: 'Підключення',
      emptyState: 'Немає збережених підключень. Увійдіть через ChatGPT або додайте ключ API нижче.',
      activeLabel: 'Активно',
      makeActive: 'Зробити активним',
      deleteData: 'Видалити дані',
      deletingData: 'Видалення…',
      deleteConfirmTitle: 'Видалити дані підключення?',
      deleteConfirmBody: (provider) =>
        `Ключ, токени та дозволи для ${provider} буде видалено з цього браузера.`,
      deleteConfirmCancel: 'Скасувати',
      deleteConfirmAction: 'Видалити дані',
      addSectionTitle: 'Додати підключення',
      addSectionSubtitle: 'ChatGPT, OpenRouter, ключі API та локальні моделі',
      orWithApiKey: 'або за ключем API',
      geminiAutoFallback: 'Автоперемикання безкоштовних моделей',
      geminiExhausted: (models, resetDuration) =>
        `Сьогодні вичерпано: ${models} · скидання через ${resetDuration}`,
    },
    chatgpt: {
      continueButton: 'Continue with ChatGPT',
      signingIn: 'Підключення до ChatGPT…',
      cancelSignIn: 'Скасувати',
      accountFallback: 'Обліковий запис ChatGPT',
      signOut: 'Вийти',
      signingOut: 'Вихід…',
      welcomeTitle: 'Ви використовуєте свій тариф ChatGPT',
      welcomeBody: 'Відповіді Studios витрачатимуть ліміт вашого тарифу ChatGPT. Керувати доступом і лімітами можна в налаштуваннях ChatGPT.',
      gotIt: 'Зрозуміло',
      signOutUnconfirmed: 'Ви вийшли локально, але відкликання сесії в OpenAI не підтверджено. Ви можете відключити застосунок у налаштуваннях ChatGPT.',
      errors: {
        'permission-denied': 'Надайте доступ до доменів OpenAI та 127.0.0.1, щоб увійти через ChatGPT.',
        closed: 'Вкладку входу ChatGPT було закрито до завершення авторизації.',
        interrupted: 'Вхід через ChatGPT перервано. Почніть вхід знову.',
        denied: 'Доступ до ChatGPT не було надано.',
        'plan-not-enabled': 'Використання тарифу ChatGPT не було дозволено. Повторіть вхід або оберіть інший спосіб підключення нижче.',
        network: 'Не вдалося підключитися до OpenAI. Перевірте підключення до мережі.',
        failed: 'Не вдалося увійти через ChatGPT. Спробуйте ще раз.',
      },
    },
    chromeAi: {
      title: 'Вбудований ШІ Chrome',
      badge: 'Безкоштовно · на пристрої',
      description: 'Працює без акаунта й ключа — нічого не покидає компʼютер.',
      readyLabel: 'Модель Gemini Nano готова до роботи.',
      useButton: 'Використовувати',
      connecting: 'Підключення…',
      downloadableHint:
        'Studios не завантажує модель (~2–3 ГБ) самостійно. Встановіть Gemini Nano на офіційній сторінці Google Chrome, потім поверніться й натисніть «Перевірити й підключити».',
      officialLink: 'Відкрити сторінку Google Chrome AI',
      docsLink: 'Вимоги та інструкція Google',
      checkButton: 'Перевірити й підключити',
      checkingButton: 'Перевірка…',
      recheckButton: 'Перевірити знову',
      downloadingHint:
        'Chrome завантажує Gemini Nano у фоні. Дочекайтеся завершення й натисніть «Перевірити й підключити».',
      connectedLabel: 'Підключено',
      cardSubtitle: 'На пристрої · без ключа',
      unavailableInSettings:
        'Вбудований ШІ Chrome недоступний у цьому браузері або на цьому пристрої. Оберіть іншого провайдера вище.',
    },
  },
  modelPicker: {
    searchPlaceholder: 'Пошук моделі…',
    clearSearch: 'Очистити пошук',
    loading: 'Завантаження моделей…',
    emptyList: 'Немає доступних моделей',
    emptySearch: 'Моделі не знайдено',
    resetSearch: 'Скинути пошук',
    retry: 'Повторити',
    selectPlaceholder: 'Оберіть модель',
    moreModels: (count) => `Більше моделей (${count})`,
    contextWindow: (size) => `${size} контекст`,
    paidDescription: 'Потрібен ключ з оплатою (billing)',
    badges: {
      recommended: 'Рекомендуємо',
      selected: 'Обрана',
      fast: 'Швидка',
      reasoning: 'Міркування',
      free: 'Безкоштовно',
      preview: 'Превʼю',
      paid: 'Платна',
    },
  },
  providerPicker: {
    items: {
      gemini: {
        description: 'Швидкі моделі Google Flash на безкоштовному тарифі',
        badge: 'Є безкоштовний ключ',
      },
      openrouter: {
        description: 'Єдиний ключ для Claude, GPT, Gemini та інших',
        badge: 'Багато моделей, є безкоштовні',
      },
      openai: {
        description: 'Прямий доступ до моделей OpenAI за ключем',
        badge: 'Ключ API',
      },
      groq: {
        description: 'Надшвидкий інференс відкритих моделей Llama',
        badge: 'Ключ API',
      },
      deepseek: {
        description: 'Недорогі моделі DeepSeek за ключем',
        badge: 'Ключ API',
      },
      ollama: {
        description: 'Запуск моделей на вашому компʼютері (localhost)',
        badge: 'Локально, без інтернету',
      },
      'openai-compatible': {
        description: 'Будь-який endpoint із підтримкою /v1/chat/completions',
        badge: 'Власний сервер',
      },
      anthropic: {
        description: 'Прямий доступ до моделей Claude за ключем',
        badge: 'Ключ API',
      },
      chatgpt: {
        description: 'Запити за рахунок вашого тарифу ChatGPT',
        badge: 'Тариф ChatGPT',
      },
      'chrome-ai': {
        description: 'Вбудований Gemini Nano без акаунта й ключа',
        badge: 'Безкоштовно, на пристрої',
      },
    },
  },
  mascot: {
    emptyConnectionsTitle: 'Тиша поки дрімає',
    settingsSaved: 'Мур! Усе збережено',
  },
};

/** What differs when Zoom is the platform. */
export const SETTINGS_ZOOM: Record<AnswerLanguage, StringOverrides<SettingsSurfaceStrings>> = {
  en: {
    settings: {
      ignoreSelfDesc: 'Skip captions that Zoom labels with your name in the full transcript.',
      overlaySection: 'Zoom overlay',
      overlayVisibleLabel: 'Show overlay in Zoom',
    },
  },
  ru: {
    settings: {
      ignoreSelfDesc: 'Не отвечать на реплики, которые Zoom подписывает вашим именем (видно в полной расшифровке).',
      overlaySection: 'Окно поверх Zoom',
      overlayVisibleLabel: 'Окно на Zoom',
    },
  },
  uk: {
    settings: {
      ignoreSelfDesc: 'Не відповідати на репліки, які Zoom підписує вашим іменем (видно в повній розшифровці).',
      overlaySection: 'Вікно поверх Zoom',
      overlayVisibleLabel: 'Вікно на Zoom',
    },
  },
};
