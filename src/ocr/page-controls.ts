/** Recognises text a test page puts around the question: answer fields, buttons, counters and timers. */

const wordSet = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/));

/** Words of the field or button the answer goes to. The question sits above it. */
const ANSWER_WORDS = wordSet(`
  answer answers type enter write save next submit send check confirm continue
  відповідь відповіді відповідей введіть напишіть впишіть зберегти далі наступне наступний наступна наступного
  надіслати відправити перевірити підтвердити продовжити
  ответ ответа ответы ответов введите напишите впишите сохранить далее дальше следующий следующая следующее
  следующему отправить проверить подтвердить продолжить
`);

const FIELD_WORDS = wordSet('type enter write введіть напишіть впишіть введите напишите впишите');

/** The other words such controls are made of. A line counts only when it has nothing else. */
const CONTROL_WORDS = wordSet(`
  the your my here and or to go of in text question questions quiz test task page previous back skip finish end clear
  reset choice choose select one more time left remaining point points score min sec menu home profile help log out exit
  ваш вашу ваша свою свій мій мою тут сюди та або до на із перейти текст тексту питання питанню питань запитання
  тест тесту завдання сторінка попереднє попередній попередня назад пропустити завершити закінчити очистити скинути
  вибір оберіть виберіть одну один одне декілька кілька час часу залишилось залишилося бал бали балів хв сек меню
  головна профіль допомога вийти увійти
  свой мой мою здесь сюда или из перейти вопрос вопросу вопроса вопросов теста задание страница предыдущий предыдущее
  предыдущая пропустить завершить закончить очистить сбросить выбор выберите одно один одну несколько время времени
  осталось балл балла баллов мин главная профиль помощь выйти войти
`);

/** OCR often loses the last letter of small button text ("далі" → "дал!"). */
const CUT_WORDS = new Set([...ANSWER_WORDS, ...CONTROL_WORDS].filter((word) => word.length >= 4).map((word) => word.slice(0, -1)));

// Single letters are conjunctions or misread icons.
const wordsOf = (line: string) => line.toLowerCase().normalize('NFC').match(/\p{L}{2,}/gu) ?? [];

/** Whether the line is only a field, button, counter or menu ("Введіть відповідь...", "Question 3 of 10"). */
export function isPageControl(line: string): boolean {
  const words = wordsOf(line);
  return words.length > 0 && words.every((word) => ANSWER_WORDS.has(word) || CONTROL_WORDS.has(word) || CUT_WORDS.has(word));
}

/** Whether the line is the field or button the answer goes to ("Type your answer", "Зберегти"). */
export function isAnswerControl(line: string): boolean {
  return isPageControl(line) && wordsOf(line).some((word) => ANSWER_WORDS.has(word));
}

/** Whether the line is the hint of a text field ("Введіть відповідь..."): its question is answered by typing. */
export function isTextField(line: string): boolean {
  return isPageControl(line) && wordsOf(line).some((word) => FIELD_WORDS.has(word));
}
