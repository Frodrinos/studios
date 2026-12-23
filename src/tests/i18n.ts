/**
 * English, Russian and Ukrainian strings of the standalone Tests answer card.
 */
import type { AnswerLanguage } from '@/src/core/contracts';
import { formatSlavicCount } from '@/src/ui/i18n/format';

export interface TestsCardStrings {
  brand: string;
  status: {
    ocr: string;
    ocrDone: string;
    thinking: string;
    error: string;
    noProvider: string;
  };
  answer: {
    prefix: string;
  };
  context: {
    usingSet: (name: string, docCount: number) => string;
    sentChip: (count: number) => string;
    /** The documents changed while the answer was being prepared. */
    changed: string;
  };
  actions: {
    copy: string;
    copied: string;
    close: string;
    closeTooltip: (shortcut: string) => string;
    retry: string;
    openSettings: string;
    toggleHint: string;
  };
  notice: {
    text: (service: string) => string;
    send: string;
    cancel: string;
  };
  errors: {
    ocrFailed: string;
    invalidChoice: string;
    noTextNoVision: string;
    noProvider: string;
    generic: string;
  };
}

export const TESTS_STRINGS_EN: TestsCardStrings = {
  brand: 'Studios',
  status: {
    ocr: 'Reading text…',
    ocrDone: 'Text recognized',
    thinking: 'Thinking…',
    error: 'Error',
    noProvider: 'No provider',
  },
  answer: {
    prefix: 'Answer:',
  },
  context: {
    usingSet: (name, count) => `Context: ${name} (${count})`,
    sentChip: (n) => (n === 1 ? 'Sent with 1 file' : `Sent with ${n} files`),
    changed: 'Context documents changed while answering. Press Retry.',
  },
  actions: {
    copy: 'Copy',
    copied: 'Copied',
    close: 'Close',
    closeTooltip: (shortcut) => (shortcut ? `Close (${shortcut})` : 'Close'),
    retry: 'Retry',
    openSettings: 'Open settings',
    toggleHint: '— hide',
  },
  notice: {
    text: (service) => `A screenshot of this tab will be sent to ${service}. Studios won’t save it.`,
    send: 'Send',
    cancel: 'Cancel',
  },
  errors: {
    ocrFailed: 'Couldn’t read the text on screen. Make sure the question is clearly visible and try again.',
    invalidChoice: 'Couldn’t match the answer to the options on screen. Make sure all options are visible.',
    noTextNoVision:
      'No text was found and this model can’t read images. Choose a model that supports images in Settings.',
    noProvider: 'Connect an AI provider in Studios settings to answer test questions.',
    generic: 'Couldn’t get an answer. Try again.',
  },
};

export const TESTS_STRINGS_RU: TestsCardStrings = {
  brand: 'Studios',
  status: {
    ocr: 'Распознаю текст…',
    ocrDone: 'Текст распознан',
    thinking: 'Думаю…',
    error: 'Ошибка',
    noProvider: 'Нет провайдера',
  },
  answer: {
    prefix: 'Ответ:',
  },
  context: {
    usingSet: (name, count) => `Контекст: ${name} (${count})`,
    sentChip: (n) => `Отправлено: ${formatSlavicCount(n, 'файл', 'файла', 'файлов')}`,
    changed: 'Документы контекста изменились во время ответа. Нажмите «Повторить».',
  },
  actions: {
    copy: 'Копировать',
    copied: 'Скопировано',
    close: 'Закрыть',
    closeTooltip: (shortcut) => (shortcut ? `Закрыть (${shortcut})` : 'Закрыть'),
    retry: 'Повторить',
    openSettings: 'Открыть настройки',
    toggleHint: '— скрыть',
  },
  notice: {
    text: (service) => `Снимок этой вкладки будет отправлен в ${service}. Studios его не сохраняет.`,
    send: 'Отправить',
    cancel: 'Отмена',
  },
  errors: {
    ocrFailed: 'Не удалось распознать текст на экране. Убедитесь, что вопрос чётко виден, и попробуйте снова.',
    invalidChoice: 'Не удалось сопоставить ответ с вариантами на экране. Проверьте, что видны все варианты.',
    noTextNoVision:
      'Текст не распознан, а эта модель не видит изображения. Выберите модель с поддержкой картинок в настройках.',
    noProvider: 'Подключите AI-провайдера в настройках Studios, чтобы получать ответы на тесты.',
    generic: 'Не удалось получить ответ. Попробуйте ещё раз.',
  },
};

export const TESTS_STRINGS_UK: TestsCardStrings = {
  brand: 'Studios',
  status: {
    ocr: 'Розпізнаю текст…',
    ocrDone: 'Текст розпізнано',
    thinking: 'Думаю…',
    error: 'Помилка',
    noProvider: 'Немає провайдера',
  },
  answer: {
    prefix: 'Відповідь:',
  },
  context: {
    usingSet: (name, count) => `Контекст: ${name} (${count})`,
    sentChip: (n) => `Надіслано: ${formatSlavicCount(n, 'файл', 'файли', 'файлів')}`,
    changed: 'Документи контексту змінилися під час відповіді. Натисніть «Повторити».',
  },
  actions: {
    copy: 'Копіювати',
    copied: 'Скопійовано',
    close: 'Закрити',
    closeTooltip: (shortcut) => (shortcut ? `Закрити (${shortcut})` : 'Закрити'),
    retry: 'Повторити',
    openSettings: 'Відкрити налаштування',
    toggleHint: '— сховати',
  },
  notice: {
    text: (service) => `Знімок цієї вкладки буде надіслано до ${service}. Studios його не зберігає.`,
    send: 'Надіслати',
    cancel: 'Скасувати',
  },
  errors: {
    ocrFailed: 'Не вдалося розпізнати текст на екрані. Переконайтеся, що питання чітко видно, і спробуйте ще раз.',
    invalidChoice: 'Не вдалося зіставити відповідь із варіантами на екрані. Перевірте, чи видно всі варіанти.',
    noTextNoVision:
      'Текст не розпізнано, а ця модель не бачить зображення. Оберіть модель із підтримкою зображень у налаштуваннях.',
    noProvider: 'Підключіть AI-провайдера в налаштуваннях Studios, щоб отримувати відповіді на тести.',
    generic: 'Не вдалося отримати відповідь. Спробуйте ще раз.',
  },
};

export function getTestsStrings(language: AnswerLanguage): TestsCardStrings {
  return { en: TESTS_STRINGS_EN, ru: TESTS_STRINGS_RU, uk: TESTS_STRINGS_UK }[language];
}
