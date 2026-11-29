import type { ProviderId } from '@/src/core/contracts';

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
