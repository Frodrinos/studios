import type { AnswerLanguage } from '@/src/core/contracts';
import { formatCompactCount, pluralSlavic, type StringOverrides } from './format';

export interface PopupSurfaceStrings {
  popup: {
    tabStatus: string;
    tabSettings: string;
    viewSwitchLabel: string;
    onMeet: string;
    notOnMeet: string;
    captionsLabel: string;
    captionsOn: string;
    captionsOff: string;
    captionsUnknown: string;
    providerLabel: string;
    notConfigured: string;
    overlayVisibleLabel: string;
    overlayHiddenPrefix: string;
    shortcutUnassigned: string;
    shortcutConfigure: string;
    autoAnswerLabel: string;
    topicLabel: string;
    topicHint: string;
    topicPlaceholder: string;
    topicSave: string;
    topicSaved: string;
    topicEdit: string;
    topicClear: string;
    connectProvider: string;
    finishSetup: string;
  };
  usage: {
    todayLabel: string;
    thisCallLabel: string;
    remainingLabel: string;
    formatAnswers: (count: number) => string;
    formatTokens: (totalTokens: number) => string;
  };
  mascot: {
    popupReady: string;
    popupNeedCaptions: string;
    popupNeedProvider: string;
    popupIdle: string;
  };
}

export const POPUP_EN: PopupSurfaceStrings = {
  popup: {
    tabStatus: 'Status',
    tabSettings: 'Settings',
    viewSwitchLabel: 'Section',
    onMeet: 'Google Meet tab',
    notOnMeet: 'Open Google Meet',
    captionsLabel: 'Captions',
    captionsOn: 'On',
    captionsOff: 'Off (press C)',
    captionsUnknown: 'Waiting for a call',
    providerLabel: 'Provider',
    notConfigured: 'Not configured',
    overlayVisibleLabel: 'Show overlay in Meet',
    overlayHiddenPrefix: 'Hidden',
    shortcutUnassigned: 'no shortcut assigned',
    shortcutConfigure: 'Configure',
    autoAnswerLabel: 'Auto-answer',
    topicLabel: 'Meeting topic',
    topicHint: 'Give the model context for more accurate answers',
    topicPlaceholder: 'For example, React project review',
    topicSave: 'Save topic',
    topicSaved: 'Saved',
    topicEdit: 'Edit topic',
    topicClear: 'Clear topic',
    connectProvider: 'Connect AI',
    finishSetup: 'Finish setup',
  },
  usage: {
    todayLabel: 'Today',
    thisCallLabel: 'This call',
    remainingLabel: 'Remaining allowance',
    formatAnswers: (count) => `${count} ${count === 1 ? 'answer' : 'answers'}`,
    formatTokens: (total) => `${formatCompactCount(total)} ${total === 1 ? 'token' : 'tokens'}`,
  },
  mascot: {
    popupReady: 'Tisha is listening to the call',
    popupNeedCaptions: 'Tisha is waiting for Meet captions',
    popupNeedProvider: 'Connect AI to wake Tisha',
    popupIdle: 'Tisha is resting until your next call',
  },
};

export const POPUP_RU: PopupSurfaceStrings = {
  popup: {
    tabStatus: 'Статус',
    tabSettings: 'Настройки',
    viewSwitchLabel: 'Раздел',
    onMeet: 'Вкладка Google Meet',
    notOnMeet: 'Откройте Google Meet',
    captionsLabel: 'Субтитры',
    captionsOn: 'Включены',
    captionsOff: 'Выключены (нажмите C)',
    captionsUnknown: 'Ожидание звонка',
    providerLabel: 'Провайдер',
    notConfigured: 'Не настроен',
    overlayVisibleLabel: 'Окно на Meet',
    overlayHiddenPrefix: 'Скрыто',
    shortcutUnassigned: 'сочетание не назначено',
    shortcutConfigure: 'Настроить',
    autoAnswerLabel: 'Автоответ',
    topicLabel: 'Тема звонка',
    topicHint: 'Подсказка для ИИ — ответы будут точнее',
    topicPlaceholder: 'Например: созвон по React-проекту',
    topicSave: 'Сохранить тему',
    topicSaved: 'Сохранено',
    topicEdit: 'Изменить тему',
    topicClear: 'Очистить тему',
    connectProvider: 'Подключить ИИ',
    finishSetup: 'Завершить настройку',
  },
  usage: {
    todayLabel: 'Сегодня',
    thisCallLabel: 'Этот звонок',
    remainingLabel: 'Осталось лимита',
    formatAnswers: (count) => `${count} ${pluralSlavic(count, 'ответ', 'ответа', 'ответов')}`,
    formatTokens: (total) => `${formatCompactCount(total)} ${total >= 1000 ? 'токенов' : pluralSlavic(total, 'токен', 'токена', 'токенов')}`,
  },
  mascot: {
    popupReady: 'Тиша начеку и слушает звонок',
    popupNeedCaptions: 'Тиша ждёт субтитры в Meet',
    popupNeedProvider: 'Подключите ИИ, чтобы разбудить Тишу',
    popupIdle: 'Тиша отдыхает до следующего звонка',
  },
};

export const POPUP_UK: PopupSurfaceStrings = {
  popup: {
    tabStatus: 'Статус',
    tabSettings: 'Налаштування',
    viewSwitchLabel: 'Розділ',
    onMeet: 'Вкладка Google Meet',
    notOnMeet: 'Відкрийте Google Meet',
    captionsLabel: 'Субтитри',
    captionsOn: 'Увімкнено',
    captionsOff: 'Вимкнено (натисніть C)',
    captionsUnknown: 'Очікування дзвінка',
    providerLabel: 'Провайдер',
    notConfigured: 'Не налаштовано',
    overlayVisibleLabel: 'Вікно на Meet',
    overlayHiddenPrefix: 'Сховано',
    shortcutUnassigned: 'сполучення не призначено',
    shortcutConfigure: 'Налаштувати',
    autoAnswerLabel: 'Автовідповідь',
    topicLabel: 'Тема дзвінка',
    topicHint: 'Підказка для ШІ — відповіді будуть точнішими',
    topicPlaceholder: 'Наприклад: дзвінок по React-проєкту',
    topicSave: 'Зберегти тему',
    topicSaved: 'Збережено',
    topicEdit: 'Змінити тему',
    topicClear: 'Очистити тему',
    connectProvider: 'Підключити ШІ',
    finishSetup: 'Завершити налаштування',
  },
  usage: {
    todayLabel: 'Сьогодні',
    thisCallLabel: 'Цей дзвінок',
    remainingLabel: 'Залишилось ліміту',
    formatAnswers: (count) => `${count} ${pluralSlavic(count, 'відповідь', 'відповіді', 'відповідей')}`,
    formatTokens: (total) => `${formatCompactCount(total)} ${total >= 1000 ? 'токенів' : pluralSlavic(total, 'токен', 'токени', 'токенів')}`,
  },
  mascot: {
    popupReady: 'Тиша напоготові й слухає дзвінок',
    popupNeedCaptions: 'Тиша чекає субтитри в Meet',
    popupNeedProvider: 'Підключіть ШІ, щоб розбудити Тишу',
    popupIdle: 'Тиша відпочиває до наступного дзвінка',
  },
};

/** What differs when Zoom is the platform. */
export const POPUP_ZOOM: Record<AnswerLanguage, StringOverrides<PopupSurfaceStrings>> = {
  en: {
    popup: {
      onMeet: 'Zoom tab',
      notOnMeet: 'Open Zoom',
      captionsOff: 'Off (click CC)',
      overlayVisibleLabel: 'Show overlay in Zoom',
    },
    mascot: { popupNeedCaptions: 'Tisha is waiting for Zoom captions' },
  },
  ru: {
    popup: {
      onMeet: 'Вкладка Zoom',
      notOnMeet: 'Откройте Zoom',
      captionsOff: 'Выключены (кнопка CC)',
      overlayVisibleLabel: 'Окно на Zoom',
    },
    mascot: { popupNeedCaptions: 'Тиша ждёт субтитры в Zoom' },
  },
  uk: {
    popup: {
      onMeet: 'Вкладка Zoom',
      notOnMeet: 'Відкрийте Zoom',
      captionsOff: 'Вимкнено (кнопка CC)',
      overlayVisibleLabel: 'Вікно на Zoom',
    },
    mascot: { popupNeedCaptions: 'Тиша чекає субтитри в Zoom' },
  },
};
