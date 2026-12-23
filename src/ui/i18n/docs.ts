/**
 * Localized UI copy (EN / RU / UK) for Context documents across Status, Settings,
 * Upload helper, and skip-reason reporting.
 */
import type { AnswerLanguage } from '@/src/core/contracts';
import type { SkipReason } from '@/src/docs/types';
import { formatSlavicCount } from './format';

export interface DocsUiStrings {
  sectionTitle: string;
  policyNote: string;
  defaultSetName: string;
  offOption: string;
  noneLabel: string;
  manageButton: string;
  addButton: string;
  statusActive: string;
  statusPaused: string;
  statusNeedsConfirm: string;
  pauseButton: string;
  resumeButton: string;
  turnOffButton: string;
  useSetButton: string;
  confirmResumeButton: string;
  confirmButton: string;
  keepOffButton: string;
  confirmCloudMessage: (recipient: string) => string;
  confirmLocalEndpointMessage: (recipient: string) => string;
  confirmChromeAiMessage: string;
  pausedSwitchedHint: string;
  needsConsentHint: string;
  noConnectionHint: string;
  setLabel: string;
  newSetButton: string;
  newSetPlaceholder: string;
  createSetButton: string;
  renameSetButton: string;
  saveNameButton: string;
  deleteSetButton: string;
  deleteSetConfirm: (name: string) => string;
  deleteAllButton: string;
  deleteAllConfirm: string;
  cancelButton: string;
  deleteButton: string;
  addFilesButton: string;
  addFolderZipButton: string;
  pasteButton: string;
  pasteTitlePlaceholder: string;
  pasteBodyPlaceholder: string;
  pasteAddButton: string;
  searchPlaceholder: string;
  emptySetHint: string;
  noSetsHint: string;
  parsedLocallyNote: string;
  privacyLinkLabel: string;
  removedSecrets: string;
  truncatedBadge: string;
  ocrBadge: (pages: number) => string;
  removeDocLabel: (title: string) => string;
  toggleDocLabel: (title: string) => string;
  formatDocCount: (count: number) => string;
  formatTokensShort: (tokens: number) => string;
  formatStorageUsed: (usedMb: string, maxMb: string) => string;
  progressReading: (done: number, total: number, file?: string) => string;
  progressOcr: (page: number, total: number, file?: string) => string;
  progressIndexing: (file?: string) => string;
  skippedCount: (count: number) => string;
  showReasons: string;
  hideReasons: string;
  skipReasons: Record<SkipReason, string>;
  legacyDocHint: string;
  uploadHelper: {
    title: (setName: string) => string;
    dropHeadline: string;
    dropFormats: string;
    chooseFiles: string;
    chooseFolder: string;
    queueLabel: (count: number) => string;
    readyLabel: (tokens: string) => string;
    footerNote: string;
    doneButton: string;
    interrupted: string;
    noSetError: string;
  };
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(1)}k`;
  return `~${tokens}`;
}

export const DOCS_STRINGS_EN: DocsUiStrings = {
  sectionTitle: 'Context documents',
  policyNote: 'Use where AI help is allowed.',
  defaultSetName: 'Study materials',
  offOption: 'Off',
  noneLabel: 'None',
  manageButton: 'Manage',
  addButton: '+ Add',
  statusActive: 'Active',
  statusPaused: 'Paused',
  statusNeedsConfirm: 'Confirm AI',
  pauseButton: 'Pause',
  resumeButton: 'Resume',
  turnOffButton: 'Off',
  useSetButton: 'Use this set',
  confirmResumeButton: 'Confirm & resume',
  confirmButton: 'Use with this AI',
  keepOffButton: 'Keep off',
  confirmCloudMessage: (recipient) =>
    `For each answer, Studios sends ${recipient} the full text of the files if it fits, or matching passages otherwise. File names may be included.`,
  confirmLocalEndpointMessage: (recipient) =>
    `For each answer, Studios sends ${recipient} the full text of the files if it fits, or matching passages otherwise. File names may be included.`,
  confirmChromeAiMessage:
    'For each answer, Chrome built-in AI receives the full text of the files if it fits, or matching passages otherwise. File names may be included. Everything stays on this device.',
  pausedSwitchedHint: 'Paused after switching AI connection. Confirm to send files to this AI.',
  needsConsentHint: 'Grant consent for the active AI connection before activating documents.',
  noConnectionHint: 'Connect an AI provider first to use context documents.',
  setLabel: 'Set',
  newSetButton: 'New',
  newSetPlaceholder: 'e.g. Lab 4: Sorting',
  createSetButton: 'Create',
  renameSetButton: 'Rename',
  saveNameButton: 'Save',
  deleteSetButton: 'Delete set',
  deleteSetConfirm: (name) => `Delete “${name}” and all its local files?`,
  deleteAllButton: 'Delete all',
  deleteAllConfirm: 'Delete all local document sets and search indexes?',
  cancelButton: 'Cancel',
  deleteButton: 'Delete',
  addFilesButton: 'Files',
  addFolderZipButton: 'Folder / ZIP',
  pasteButton: 'Paste',
  pasteTitlePlaceholder: 'Title (e.g. lab_notes.md)',
  pasteBodyPlaceholder: 'Paste lecture notes, problem statement, or code…',
  pasteAddButton: 'Add note',
  searchPlaceholder: 'Filter files…',
  emptySetHint: 'Add files, a project folder/ZIP, or paste notes.',
  noSetsHint: 'Create a set for a class, lab, or project to ground answers in your notes.',
  parsedLocallyNote: 'Parsed locally · raw files are not kept.',
  privacyLinkLabel: 'Privacy policy',
  removedSecrets: 'Some secrets were removed',
  truncatedBadge: 'Truncated',
  ocrBadge: (pages) => `OCR ${pages}p`,
  removeDocLabel: (title) => `Remove ${title}`,
  toggleDocLabel: (title) => `Include ${title}`,
  formatDocCount: (n) => (n === 1 ? '1 file' : `${n} files`),
  formatTokensShort: (t) => `${formatCompactTokens(t)} tok`,
  formatStorageUsed: (used, max) => `${used} / ${max} MB`,
  progressReading: (done, total, file) => `Reading ${done}/${total}${file ? ` · ${file}` : ''}`,
  progressOcr: (page, total, file) => `OCR page ${page}/${total}${file ? ` · ${file}` : ''}`,
  progressIndexing: (file) => `Indexing${file ? ` · ${file}` : '…'}`,
  skippedCount: (n) => (n === 1 ? '1 file skipped' : `${n} files skipped`),
  showReasons: 'Show reasons',
  hideReasons: 'Hide reasons',
  skipReasons: {
    secret: 'Skipped: looks like a secret or key file',
    duplicate: 'Skipped: already in this set',
    'dot-dir': 'Skipped: hidden dot-file or folder',
    'ignored-dir': 'Skipped: dependency or build folder',
    lockfile: 'Skipped: lockfile',
    minified: 'Skipped: minified bundle',
    sourcemap: 'Skipped: source map',
    binary: 'Skipped: binary file',
    unsupported: 'Skipped: unsupported file format',
    'too-large': 'Skipped: exceeds size limit',
    'unsafe-path': 'Skipped: unsafe path',
    'zip-limit': 'Skipped: archive safety limit reached',
    encrypted: 'Skipped: password-protected or encrypted',
    macro: 'Skipped: macro-enabled Office file',
    empty: 'Skipped: no readable text found',
    'set-limit': 'Skipped: set limit reached',
    'library-limit': 'Skipped: 50 MB library limit reached',
    'parse-error': 'Skipped: could not read file',
  },
  legacyDocHint: 'Legacy .doc/.ppt is unsupported — save as .docx/.pptx or .pdf.',
  uploadHelper: {
    title: (name) => `Add to “${name}”`,
    dropHeadline: 'Drop files, folders, or ZIP here',
    dropFormats: 'PDF, DOCX, PPTX, TXT, MD, code, images, ZIP',
    chooseFiles: 'Choose files',
    chooseFolder: 'Choose folder',
    queueLabel: (count) => `Added (${count})`,
    readyLabel: (tokens) => `Ready · ${tokens}`,
    footerNote: 'Parsed on this device. Raw files are not kept.',
    doneButton: 'Done',
    interrupted: 'Import interrupted. Try again.',
    noSetError: 'Could not open the target set. Close this window and try again.',
  },
};

export const DOCS_STRINGS_RU: DocsUiStrings = {
  sectionTitle: 'Документы для контекста',
  policyNote: 'Используйте там, где помощь ИИ разрешена.',
  defaultSetName: 'Материалы',
  offOption: 'Выкл',
  noneLabel: 'Нет',
  manageButton: 'Настроить',
  addButton: '+ Добавить',
  statusActive: 'Активен',
  statusPaused: 'Пауза',
  statusNeedsConfirm: 'Подтвердить ИИ',
  pauseButton: 'Пауза',
  resumeButton: 'Продолжить',
  turnOffButton: 'Выкл',
  useSetButton: 'Использовать набор',
  confirmResumeButton: 'Подтвердить',
  confirmButton: 'Использовать с этим ИИ',
  keepOffButton: 'Не включать',
  confirmCloudMessage: (recipient) =>
    `Для каждого ответа Studios отправляет в ${recipient} полный текст файлов, если он помещается, иначе — подходящие фрагменты. Могут передаваться и имена файлов.`,
  confirmLocalEndpointMessage: (recipient) =>
    `Для каждого ответа Studios отправляет в ${recipient} полный текст файлов, если он помещается, иначе — подходящие фрагменты. Могут передаваться и имена файлов.`,
  confirmChromeAiMessage:
    'Для каждого ответа встроенный ИИ Chrome получает полный текст файлов, если он помещается, иначе — подходящие фрагменты. Могут передаваться и имена файлов. Всё остаётся на устройстве.',
  pausedSwitchedHint: 'На паузе после смены подключения ИИ. Подтвердите отправку для нового ИИ.',
  needsConsentHint: 'Сначала подтвердите согласие для активного ИИ-подключения.',
  noConnectionHint: 'Сначала подключите ИИ-провайдера, чтобы использовать документы.',
  setLabel: 'Набор',
  newSetButton: 'Новый',
  newSetPlaceholder: 'Например, Лаба 4: Сортировка',
  createSetButton: 'Создать',
  renameSetButton: 'Переименовать',
  saveNameButton: 'Сохранить',
  deleteSetButton: 'Удалить набор',
  deleteSetConfirm: (name) => `Удалить «${name}» и все его локальные файлы?`,
  deleteAllButton: 'Удалить всё',
  deleteAllConfirm: 'Удалить все локальные наборы документов и индексы поиска?',
  cancelButton: 'Отмена',
  deleteButton: 'Удалить',
  addFilesButton: 'Файлы',
  addFolderZipButton: 'Папка / ZIP',
  pasteButton: 'Вставить',
  pasteTitlePlaceholder: 'Название (например, notes.md)',
  pasteBodyPlaceholder: 'Вставьте конспект, условие задачи или код…',
  pasteAddButton: 'Добавить',
  searchPlaceholder: 'Фильтр файлов…',
  emptySetHint: 'Добавьте файлы, папку/ZIP проекта или вставьте текст.',
  noSetsHint: 'Создайте набор для курса, лабы или проекта, чтобы ответы опирались на ваши материалы.',
  parsedLocallyNote: 'Обработка локально · исходные файлы не хранятся.',
  privacyLinkLabel: 'Политика конфиденциальности',
  removedSecrets: 'Некоторые секреты удалены',
  truncatedBadge: 'Обрезан',
  ocrBadge: (pages) => `OCR ${pages} с.`,
  removeDocLabel: (title) => `Удалить ${title}`,
  toggleDocLabel: (title) => `Включить ${title}`,
  formatDocCount: (n) => formatSlavicCount(n, 'файл', 'файла', 'файлов'),
  formatTokensShort: (t) => t >= 1000
    ? `~${(t / 1000).toFixed(1).replace('.', ',')} тыс. токенов`
    : `~${formatSlavicCount(t, 'токен', 'токена', 'токенов')}`,
  formatStorageUsed: (used, max) => `${used} / ${max} МБ`,
  progressReading: (done, total, file) => `Чтение ${done}/${total}${file ? ` · ${file}` : ''}`,
  progressOcr: (page, total, file) => `OCR стр. ${page}/${total}${file ? ` · ${file}` : ''}`,
  progressIndexing: (file) => `Индексация${file ? ` · ${file}` : '…'}`,
  skippedCount: (n) => (n === 1 ? 'Пропущен 1 файл' : `Пропущено файлов: ${n}`),
  showReasons: 'Причины',
  hideReasons: 'Скрыть',
  skipReasons: {
    secret: 'Пропущен: похож на файл с ключами или секретами',
    duplicate: 'Пропущен: уже есть в этом наборе',
    'dot-dir': 'Пропущен: скрытый файл или папка',
    'ignored-dir': 'Пропущен: папка зависимостей или сборки',
    lockfile: 'Пропущен: lock-файл',
    minified: 'Пропущен: минифицированный бандл',
    sourcemap: 'Пропущен: source map',
    binary: 'Пропущен: бинарный файл',
    unsupported: 'Пропущен: неподдерживаемый формат',
    'too-large': 'Пропущен: превышен лимит размера',
    'unsafe-path': 'Пропущен: небезопасный путь',
    'zip-limit': 'Пропущен: достигнут лимит безопасности архива',
    encrypted: 'Пропущен: защищён паролем или зашифрован',
    macro: 'Пропущен: файл Office с макросами',
    empty: 'Пропущен: читаемый текст не найден',
    'set-limit': 'Пропущен: достигнут лимит набора',
    'library-limit': 'Пропущен: достигнут лимит библиотеки 50 МБ',
    'parse-error': 'Пропущен: не удалось прочитать файл',
  },
  legacyDocHint: 'Старый .doc/.ppt не поддерживается — сохраните как .docx/.pptx или .pdf.',
  uploadHelper: {
    title: (name) => `Добавить в «${name}»`,
    dropHeadline: 'Перетащите файлы, папки или ZIP сюда',
    dropFormats: 'PDF, DOCX, PPTX, TXT, MD, код, изображения, ZIP',
    chooseFiles: 'Выбрать файлы',
    chooseFolder: 'Выбрать папку',
    queueLabel: (count) => `Добавлено (${count})`,
    readyLabel: (tokens) => `Готово · ${tokens}`,
    footerNote: 'Обработка на этом устройстве. Исходные файлы не сохраняются.',
    doneButton: 'Готово',
    interrupted: 'Импорт прерван. Повторите попытку.',
    noSetError: 'Не удалось открыть набор. Закройте окно и попробуйте снова.',
  },
};

export const DOCS_STRINGS_UK: DocsUiStrings = {
  sectionTitle: 'Документи для контексту',
  policyNote: 'Використовуйте там, де допомога ШІ дозволена.',
  defaultSetName: 'Матеріали',
  offOption: 'Вимк',
  noneLabel: 'Немає',
  manageButton: 'Керувати',
  addButton: '+ Додати',
  statusActive: 'Активний',
  statusPaused: 'Пауза',
  statusNeedsConfirm: 'Підтвердити ШІ',
  pauseButton: 'Пауза',
  resumeButton: 'Продовжити',
  turnOffButton: 'Вимк',
  useSetButton: 'Використати набір',
  confirmResumeButton: 'Підтвердити',
  confirmButton: 'Використати з цим ШІ',
  keepOffButton: 'Не вмикати',
  confirmCloudMessage: (recipient) =>
    `Для кожної відповіді Studios надсилає до ${recipient} повний текст файлів, якщо він уміщується, інакше — відповідні уривки. Також можуть передаватися назви файлів.`,
  confirmLocalEndpointMessage: (recipient) =>
    `Для кожної відповіді Studios надсилає до ${recipient} повний текст файлів, якщо він уміщується, інакше — відповідні уривки. Також можуть передаватися назви файлів.`,
  confirmChromeAiMessage:
    'Для кожної відповіді вбудований ШІ Chrome отримує повний текст файлів, якщо він уміщується, інакше — відповідні уривки. Також можуть передаватися назви файлів. Усе залишається на пристрої.',
  pausedSwitchedHint: 'На паузі після зміни підключення ШІ. Підтвердіть надсилання для нового ШІ.',
  needsConsentHint: 'Спочатку надайте згоду для активного ШІ-підключення.',
  noConnectionHint: 'Спочатку підключіть ШІ-провайдера, щоб використовувати документи.',
  setLabel: 'Набір',
  newSetButton: 'Новий',
  newSetPlaceholder: 'Наприклад, Лаба 4: Сортування',
  createSetButton: 'Створити',
  renameSetButton: 'Перейменувати',
  saveNameButton: 'Зберегти',
  deleteSetButton: 'Видалити набір',
  deleteSetConfirm: (name) => `Видалити «${name}» та всі його локальні файли?`,
  deleteAllButton: 'Видалити все',
  deleteAllConfirm: 'Видалити всі локальні набори документів та індекси пошуку?',
  cancelButton: 'Скасувати',
  deleteButton: 'Видалити',
  addFilesButton: 'Файли',
  addFolderZipButton: 'Тека / ZIP',
  pasteButton: 'Вставити',
  pasteTitlePlaceholder: 'Назва (наприклад, notes.md)',
  pasteBodyPlaceholder: 'Вставте конспект, умову задачі або код…',
  pasteAddButton: 'Додати',
  searchPlaceholder: 'Фільтр файлів…',
  emptySetHint: 'Додайте файли, теку/ZIP проєкту або вставте текст.',
  noSetsHint: 'Створіть набір для курсу, лаби чи проєкту, щоб відповіді спиралися на ваші матеріали.',
  parsedLocallyNote: 'Обробка локально · вихідні файли не зберігаються.',
  privacyLinkLabel: 'Політика конфіденційності',
  removedSecrets: 'Деякі секрети видалено',
  truncatedBadge: 'Обрізано',
  ocrBadge: (pages) => `OCR ${pages} с.`,
  removeDocLabel: (title) => `Видалити ${title}`,
  toggleDocLabel: (title) => `Увімкнути ${title}`,
  formatDocCount: (n) => formatSlavicCount(n, 'файл', 'файли', 'файлів'),
  formatTokensShort: (t) => t >= 1000
    ? `~${(t / 1000).toFixed(1).replace('.', ',')} тис. токенів`
    : `~${formatSlavicCount(t, 'токен', 'токени', 'токенів')}`,
  formatStorageUsed: (used, max) => `${used} / ${max} МБ`,
  progressReading: (done, total, file) => `Читання ${done}/${total}${file ? ` · ${file}` : ''}`,
  progressOcr: (page, total, file) => `OCR стор. ${page}/${total}${file ? ` · ${file}` : ''}`,
  progressIndexing: (file) => `Індексація${file ? ` · ${file}` : '…'}`,
  skippedCount: (n) => (n === 1 ? 'Пропущено 1 файл' : `Пропущено файлів: ${n}`),
  showReasons: 'Причини',
  hideReasons: 'Сховати',
  skipReasons: {
    secret: 'Пропущено: схоже на файл із ключами чи секретами',
    duplicate: 'Пропущено: вже є в цьому наборі',
    'dot-dir': 'Пропущено: прихований файл або тека',
    'ignored-dir': 'Пропущено: тека залежностей або збірки',
    lockfile: 'Пропущено: lock-файл',
    minified: 'Пропущено: мініфікований бандл',
    sourcemap: 'Пропущено: source map',
    binary: 'Пропущено: бінарний файл',
    unsupported: 'Пропущено: непідтримуваний формат',
    'too-large': 'Пропущено: перевищено ліміт розміру',
    'unsafe-path': 'Пропущено: небезпечний шлях',
    'zip-limit': 'Пропущено: досягнуто ліміт безпеки архіву',
    encrypted: 'Пропущено: захищено паролем або зашифровано',
    macro: 'Пропущено: файл Office із макросами',
    empty: 'Пропущено: читабельний текст не знайдено',
    'set-limit': 'Пропущено: досягнуто ліміт набору',
    'library-limit': 'Пропущено: досягнуто ліміт бібліотеки 50 МБ',
    'parse-error': 'Пропущено: не вдалося прочитати файл',
  },
  legacyDocHint: 'Старий .doc/.ppt не підтримується — збережіть як .docx/.pptx або .pdf.',
  uploadHelper: {
    title: (name) => `Додати до «${name}»`,
    dropHeadline: 'Перетягніть файли, теки або ZIP сюди',
    dropFormats: 'PDF, DOCX, PPTX, TXT, MD, код, зображення, ZIP',
    chooseFiles: 'Обрати файли',
    chooseFolder: 'Обрати теку',
    queueLabel: (count) => `Додано (${count})`,
    readyLabel: (tokens) => `Готово · ${tokens}`,
    footerNote: 'Обробка на цьому пристрої. Вихідні файли не зберігаються.',
    doneButton: 'Готово',
    interrupted: 'Імпорт перервано. Спробуйте ще раз.',
    noSetError: 'Не вдалося відкрити набір. Закрийте вікно й спробуйте ще раз.',
  },
};

export const DOCS_STRINGS: Record<AnswerLanguage, DocsUiStrings> = {
  en: DOCS_STRINGS_EN,
  ru: DOCS_STRINGS_RU,
  uk: DOCS_STRINGS_UK,
};

export function getDocsStrings(language: AnswerLanguage): DocsUiStrings {
  return DOCS_STRINGS[language];
}
