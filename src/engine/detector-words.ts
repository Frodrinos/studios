/**
 * Word lists and patterns for the local rule-based question detector.
 *
 * Regex patterns run on `normalizeForDetector()` output (lower case, `ё` → `е`). Word sets are
 * built from `foldWord()` keys, so each entry also matches its surzhyk / ASR spelling variants.
 */

/** Normalizes text for case- and orthography-insensitive RU / UK / EN matching. */
export function normalizeForDetector(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[’`ʼ‘]/g, "'")
    .replace(/(\p{L})\1{2,}/gu, '$1') // "нууу", "ээээ", "дааа"
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Folds one normalized word to a spelling-insensitive key: RU / UK vowel pairs (`ы і → и`, `э є → е`),
 * `ґ → г`, `ъ → ь`, no apostrophes, and no doubled letters ("класс" = "клас").
 */
export function foldWord(word: string): string {
  return word
    .replace(/['-]/g, '')
    .replace(/ї/g, 'йи')
    .replace(/є/g, 'йе')
    .replace(/[ыі]/g, 'и')
    .replace(/э/g, 'е')
    .replace(/ґ/g, 'г')
    .replace(/ъ/g, 'ь')
    .replace(/(\p{L})\1+/gu, '$1');
}

const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/).map(foldWord));

/** Hesitations and discourse fillers: not content words, transparent for clause positions. */
export const FILLERS = words(`
  э ээ эм ем е мм м хм ну типа короче вот значит ага угу ой ох эх ех окей ок ладно так да вообще
  слушай слушайте смотри смотрите слухай слухайте дивись дивіться ось от
  um uh hmm well okay ok yeah so like
`);

/** Conjunctions and transitions after which a new clause (and possibly a question) starts. */
export const CLAUSE_LINKS = words(`
  а и но але та й і тогда тоді теперь тепер итак отже потом потім затем далее далі сейчас зараз
  пожалуйста ласка and but then now
`);

export const QUESTION_OPENERS = words('скажите подскажите скажи подскажи скажіть підкажіть підкажи');
export const HOW_WORDS = words('как як');
export const QUESTION_PREPOSITIONS = words('в во о об на по с со из из-за от для при к до про за під від з із через у');

/** Unambiguous dictionary interrogative words across RU, UK, and EN (plus colloquial forms). */
export const STRONG_INTERROGATIVES = words(`
  почему зачем откуда куда сколько скока скоко насколько отчего почем нафига
  какой какая какое какие каким каких какую каком какому какими какого каков какова каково каковы
  чей чья чье чьи чьего чьей чьим чьих кого кому кем чем
  чому чом навіщо нащо звідки куди скільки скіки скіко наскільки нафіга
  який яка яке які яким яких яку якому якою якими якого якої якій
  чий чия чиє чиї чийого кого кому ким чим
  why where when which who whom whose
`);

/** Real words one edit away from a strong interrogative ("столько" vs "сколько"): never fuzzy-matched. */
export const FUZZY_EXCLUSIONS = words('столько стільки оттуда отсюда несколько настолько настільки посему');

/** Words that act as interrogatives in question position or as conjunctions/relatives otherwise. */
export const CONTEXTUAL_INTERROGATIVES = words(`
  что шо што шта чо че чего чему как где когда кто который которая которое которые
  що чого як де коли хто котрий котра котре котрі котрій
  what how whats hows whos wheres whens whys
`);

/** Contextual interrogatives that are mostly conjunctions mid-sentence ("когда мы закончим"). */
export const CONJUNCTION_LIKE = words('когда коли который которая которое которые котрий котра котре котрі котрій');

/** Personal pronouns that follow a contextual interrogative in a question ("як він оновиться"). */
export const PRONOUNS = words(`
  я ты он она оно мы вы они его ее их ему ей им мне тебе нам вам вас нас меня тебя
  ти він вона воно ми ви вони його її їх йому їй їм мені тобі мене тебе
  you we they he she it
`);

/** Tokens after which a contextual interrogative stays indefinite ("что то", "какой нибудь"). */
export const INDEFINITE_PARTICLES = words('то нибудь либо небудь будь');

/** Closed-class auxiliaries/modals/particles that disambiguate a contextual interrogative clause. */
export const QUESTION_AUXILIARIES = words(`
  бы будет будут станет станут можно нужно надо есть еще именно тут здесь это такое
  би буде будуть стане стануть можна треба потрібно є ще саме тут це таке
  is are was were do does did will would can could should may might about if
`);

/** Curated academic, seminar, and interview task verbs (singular and plural imperatives). */
export const IMPERATIVE_VERBS = words(`
  объясни объясните поясни поясните расскажи расскажите опиши опишите уточни уточните ответь ответьте
  назови назовите перечисли перечислите вспомни вспомните поделись поделитесь
  приведи приведите предложи предложите сформулируй сформулируйте подбери подберите составь составьте
  найди найдите посчитай посчитайте вычисли вычислите реши решите докажи докажите выведи выведите оцени оцените разложи разложите
  сравни сравните разбери разберите выбери выберите обоснуй обоснуйте покажи покажите напиши напишите перепиши перепишите попробуй попробуйте
  определи определите проверь проверьте переведи переведите сведи сведите нарисуй нарисуйте изобрази изобразите
  построй постройте начерти начертите упрости упростите преобразуй преобразуйте проанализируй проанализируйте
  придумай придумайте спроектируй спроектируйте реализуй реализуйте исправь исправьте дополни дополните
  поясни поясніть розкажи розкажіть опиши опишіть розтлумач розтлумачте продемонструй продемонструйте уточни уточніть
  назви назвіть перелічи перелічіть згадай згадайте поділись поділіться
  наведи наведіть запропонуй запропонуйте сформулюй сформулюйте добери доберіть підбери підберіть побудуй побудуйте склади складіть
  знайди знайдіть обчисли обчисліть порахуй порахуйте розв'яжи розв'яжіть доведи доведіть виведи виведіть оціни оцініть визнач визначте
  порівняй порівняйте розбери розберіть розбий розбийте виділи виділіть розташуй розташуйте обґрунтуй обґрунтуйте
  покажи покажіть напиши напишіть запиши запишіть перефразуй перефразуйте спробуй спробуйте
  перевір перевірте переклади перекладіть намалюй намалюйте зобрази зобразіть накресли накресліть спрости спростіть
  проаналізуй проаналізуйте придумай придумайте виправ виправте доповни доповніть
  explain describe compare define calculate compute solve prove derive implement propose formulate evaluate estimate analyze analyse summarize design justify simplify demonstrate outline
`);

/** Imperative-looking forms that are discourse asides or apologies, not tasks. */
export const NON_TASK_IMPERATIVES = words(`
  видите слышите смотрите слушайте посмотрите извините простите давайте хотите говорите
  обратите заметьте учтите имейте представьте представь поверь поверьте запомните поймите
  бачите дивіться подивіться слухайте вибачте пробачте зверніть врахуйте майте уявіть уяви повір повірте запам'ятайте
`);

/** Nouns that end like an imperative singular ("случай" ~ "посчитай"). */
export const IMPERATIVE_LOOKALIKES = words('случай урожай обычай сарай трамвай китай негодяй давай випадок звичай продажи');

/** Modal verbs that turn a following infinitive into a request ("можете объяснить"). */
export const REQUEST_MODALS = words('можете можешь можно могли сможете сможешь можеш можна зможете зможеш змогли');
/** Necessity words that turn a following infinitive into a task ("нужно найти"). */
export const NEED_MODALS = words('нужно надо необходимо требуется треба потрібно необхідно');
/** Words skipped between a modal and its infinitive. */
export const MODAL_GAP_WORDS = words('ли бы б пожалуйста будь ласка мне нам вам тебе вы ты мені тобі ви ти please');
/** Discourse infinitives after a necessity word ("надо сказать"). */
export const DISCOURSE_INFINITIVES = words('сказать отметить заметить признать понимать помнить учитывать сказати зазначити визнати розуміти пам\'ятати враховувати');

/** Nouns, numerals and adverbs that end like an infinitive. */
export const INFINITIVE_LOOKALIKES = words(`
  путь суть сеть мать нить треть ртуть плоть муть пять опять девять десять дети пути сети мить п'ять діти
`);

/**
 * Meeting logistics and physical-world objects (stems, matched as word prefixes). Weak cues such as
 * morphology-only imperatives and modal requests are dropped when an utterance mentions one.
 */
export const LOGISTICS_STEMS = words(`
  камер микрофон мікрофон наушник навушник гарнитур вкладк ссылк посилан линк лінк чат плюсик табличк
  двер окн вікн кватирк перерыв перерв обед обід кофе кав чай звонк звонок дзвінк дзвінок созвон
  приглашен запрошен листівк открытк перепустк лифт курьер розетк переходник перехідник
  экран екран презентац демонстрац шумодав микро мікро телефон ноутбук встреч зустріч
  фамили прізвищ дежурн черговий староста старост справк довідк
`);
/** Logistics words matched exactly because their stems are ambiguous ("запис" vs "записано"). */
export const LOGISTICS_WORDS = words('запис запись записи запису фото фотку');
/** Logistics actions (stems): a weak imperative / modal cue is dropped when its own verb is one. */
export const LOGISTICS_VERB_STEMS = words(`
  подожд погод зачека почека начн начина почн почина продолжим продолжаем продовжимо продовжуємо перейд переход
  вернемс повернемос включ выключ вимкн увімкн отключ подключ підключ присоедин приєдна расшар розшар
  сядьте сідай пересяд перешл скинь кинь надішл отправ відправ зайд зайт заход заходь
  пропал пропав зависл отвалил відвалив
`);
/** Letters allowed after a logistics stem ("камерой", "подождите"). */
export const LOGISTICS_MAX_SUFFIX = 4;

/** Confirmation tags that are not questions on their own ("Правда?", "Ясно?"). */
export const TAG_WORDS = words(`
  да правда так ясно понятно хорошо ок окей ага нет верно согласны ладно ведь же ж вот ну а и договорились
  ні зрозуміло добре еге гаразд згода вірно домовились right ok okay yes no clear yeah agreed
`);

/** A trailing agreement tag carries the `?` of a logistics statement ("…скинете на почту, договорились?"). */
export const AGREEMENT_TAG_RE =
  /(?<=\p{L}[\s,]*)(?:договорились|домовились|ладно|хорошо|окей|ок|добре|гаразд|лады|годится|норм|нормально)\s*\?/gu;

export const IMPERATIVE_PHRASE_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})(?:сделай(?:те)?\s+вывод|зроби(?:ть|іть)?\s+висновок|дай(?:те)?\s+(?:ответ|відповідь|определение|визначення))(?!\p{L})/u,
  /(?<!\p{L})(?:хотел\p{L}*|хочу|хотим|хотілося|хотів|хотіла|хочемо)\s+(?:бы\s+|б\s+)?(?:услышать|узнать|послушать|почути|дізнатися|послухати)(?!\p{L})/u,
  /(?<!\p{L})(?:ваше|твое|ваша|твоя|твоє)\s+(?:мнение|думка|мнения|бачення|видение)(?!\p{L})/u,
  /^(?:please\s+)?(?:walk|talk)\s+(?:me|us)\s+through\b/u,
  /(?<!\p{L})(?:tell\s+(?:me|us)|give\s+(?:me\s+|us\s+)?an?\s+example|write\s+a|show\s+(?:me\s+|us\s+)?how|name\s+(?:the|a|two|three)|list\s+the|find\s+the)(?!\p{L})/u,
];

/** Plural / polite imperatives (any position): "сведите", "набросайте", "прикиньте", "зробіть", "представьтесь". */
export const PLURAL_IMPERATIVE_RE = /(?:ите|йте|ьте|іть|итесь|йтесь|ьтесь|іться|йтеся|ьтеся)$/u;
/** UK plural imperatives after a consonant ("перевірте", "визначте", "підважте", "виправте"); clause-initial only. */
export const UK_CONSONANT_IMPERATIVE_RE = /[рчжшв]те$/u;
/**
 * Singular imperatives recognised by their ending only when the word starts with a verbal prefix
 * ("перекажи", "напиши", "оставь", "проверь", "отсей"); clause-initial only.
 */
export const PREFIXED_SINGULAR_IMPERATIVE_RE = /(?:[жш]и|[ао]вь|ерь|(?<!е)[слвб]ей)$/u;
export const VERB_PREFIX_RE = /^(?:пере|недо|при|про|пре|под|під|над|раз|рас|роз|вы|ви|за|на|до|от|від|об|о|по|с|со|у|в|во|вз|воз|из|ис)\p{L}{3}/u;
/** Singular imperatives of `-ать / -овать` verbs ("нарисуй", "посчитай"); clause-initial only. */
export const SINGULAR_IMPERATIVE_RE = /(?:[ауя]й|[ауя]йся)$/u;
/** UK first-person plural imperatives ("розгляньмо", "порахуймо"); clause-initial only. */
export const LETS_IMPERATIVE_RE = /(?:ймо|імо|ьмо)$/u;
/** Infinitives: "-ть / -ти" after a vowel or й, "-чь", reflexive "-ться / -тись / -тися". */
export const INFINITIVE_RE = /(?:[аеиоуыэюяіїй]ть|[аеиоуыэюяіїй]ти|идти|чь|ться|тись|тися)$/u;
/** First-person plural future after "давайте" ("выведем", "розглянемо"). */
export const FIRST_PLURAL_RE = /(?:ем|им|ймо|емо|имо|імо|ьмо)$/u;
/** Finite verb endings after a clause-initial contextual interrogative ("що отримаємо", "что делает"). */
export const FINITE_VERB_RE = /(?:ет|ит|ут|ют|ат|ят|ем|им|ете|ите|ешь|ишь|тся|ться|емо|имо|ємо|їмо|ить|еть|ать|ять|ює|ує|ає|яє)$/u;

export const ENGLISH_AUXILIARIES = words(`
  am is are was were do does did have has had can could may might must shall will would should
  isnt arent wasnt werent dont doesnt didnt havent hasnt hadnt cant couldnt wont wouldnt shouldnt
`);
export const ENGLISH_SUBJECTS = words('i you we it they this that there he she');
/** Determiners and quantifiers that unambiguously open an inverted English noun-phrase subject. */
export const ENGLISH_DETERMINERS = words(`
  the a an this that these those my your our their his her its any some all each every both no one
  anyone anybody anything everyone everybody everything someone somebody something nobody nothing
`);
/** Auxiliaries that also open common noun phrases (month "May", name "Will") when followed by a bare noun. */
export const ENGLISH_AMBIGUOUS_AUX = words('may will');
/** Modal and do-support auxiliaries that cannot govern a finite past-tense verb predicate. */
export const ENGLISH_MODAL_OR_DO = words(`
  do does did can could may might must shall will would should
  dont doesnt didnt cant couldnt wont wouldnt shouldnt
`);
/** Base verbs ending in -ed that are NOT past tense ("succeed", "need", "embed"). */
export const ENGLISH_BASE_ED_VERBS = words('need feed seed bleed speed succeed proceed exceed embed shed wed heed breed');
/** Common irregular English past-tense forms that cannot follow a modal or do-support auxiliary. */
export const ENGLISH_IRREGULAR_PAST = words(`
  was were had did went came made said took gave got left found told became began wrote spoke ran
  sat stood kept held brought thought knew felt saw heard met paid sent built spent lost won sold
  fell rose grew drew drove broke chose wore
`);
/** Words right before a WH-word that embed a clause rather than addressing a vocative ("see what is…"). */
export const ENGLISH_EMBEDDING_HEADS = words(`
  know knows knew see sees saw check checks show shows explain explains explained tell tells told
  understand remember think believe notice mention describe discuss mean means depends matters
  is are was were be about of on in for to with from by at
`);

export const YES_NO_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})(?!(?:вряд|едва)\s+ли)\p{L}+\s+ли(?!\p{L})/u,
  /^(?:(?:а|і|та|ну)\s+)?чи\s+\p{L}+/u,
  /(?<!\p{L})чи\s+(?:мож|варто|є|буде|треба|потріб|не\s)/u,
  /(?<!\p{L})(?:или|або|чи)\s+(?:нет|не|как|что|да|ні|як|що|так)(?:\s*[?.!]|$)/u,
];

/** Intonation-only questions to the listener: "у вас есть опыт…", "ти працював з…"; implicit confusion. */
export const ADDRESS_QUESTION_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})у\s+(?:вас|тебя|тебе)\s+(?:есть|был|была|были|было|є|був|була|були|було)(?!\p{L})/u,
  /(?<!\p{L})(?:не\s+(?:совсем\s+|очень\s+|до\s+конца\s+|зовсім\s+|дуже\s+)?(?:понял\p{L}*|понятно|ясно|розумію|зрозумів|зрозуміла|зрозуміло)|непонятно|незрозуміло)(?!\p{L})/u,
];
/** Second-person past / present-singular verbs (not "вы получите", which is usually future) after a clause-initial "ты / вы / ти / ви" ("вы работали", "ти знаєш"). */
export const SECOND_PERSON_VERB_RE = /(?:л|ла|ли|ло|ав|ив|ів|ешь|ишь|єш|еш|иш)$/u;
export const SECOND_PERSON_PRONOUNS = words('ты вы ти ви');

export const FOLLOW_UP_PATTERNS: readonly RegExp[] = [
  /^(?:(?:а|и|і|ну|тогда|тоді)\s+)+(?:если|якщо)(?!\p{L})/u,
  /^any\s+(?:other\s+)?(?:examples?|alternatives?|ideas?|thoughts?)\b/u,
  /^(?:what|how)\s+about\b/u,
  /^(?:what|and)\s+if\b/u,
];

/** Mid-utterance contrastive hypotheticals ("…ну а если взять больше"), not plain "и если": a weak cue. */
export const MID_FOLLOW_UP_RE = /(?<!\p{L})(?:а|а\s+що|а\s+что)\s+(?:если|якщо)(?!\p{L})/u;

/** Fixed non-interrogative conjunctions, idioms and hesitation fillers stripped before contextual scans. */
export const NON_QUESTION_IDIOMS: readonly RegExp[] = [
  /(?<!\p{L})(?:потому\s+что|тому\s+що|так\s+что|так\s+що|то\s+что|те\s+що|тем\s+что|тим\s+що|при\s+том\s+что|для\s+того\s+чтобы)(?!\p{L})/gu,
  /(?<!\p{L})(?:так\s+(?:же\s+)?(?:как|як)|как\s+(?:только|раз|говорится|есть|(?:его|ее|их)\s+там)|як\s+(?:тільки|раз|кажуть|є)|там\s+(?:где|де)|тогда\s+когда|тоді\s+коли|после\s+того\s+как|після\s+того\s+як|только\s+что|ни\s+(?:к|при)\s+(?:чему|чем)|ні\s+до\s+чого|до\s+(?:чего|чого)\s+(?:же|ж))(?!\p{L})/gu,
  /(?<!\p{L})(?:как|як)\s+(?:я\s+|мы\s+|вы\s+|ми\s+|ви\s+)?(?:уже\s+|вже\s+)?(?:говорил\p{L}*|сказал\p{L}*|видим|видите|знаете|помните|договаривались|обсуждали|казав\p{L}*|казал\p{L}*|бачимо|бачите|знаєте|пам'ятаєте|домовлялися|обговорювали)(?!\p{L})/gu,
  // Correlatives: "столько раз, сколько нужно", "такий самий, який був".
  /(?<=(?:столько|стільки)(?:\s+\p{L}+){0,4}[\s,]+)(?:сколько|скільки)(?!\p{L})/gu,
  /(?<=(?:такой|такая|такое|такие|такий|така|таке|такі)(?:\s+\p{L}+){0,3}[\s,]+)(?:какой|какая|какое|какие|який|яка|яке|які)(?!\p{L})/gu,
  /(?<!\p{L})(?:все|всё|усе|значит|означает|значить|означає|думаю|думаем|считаю|знаю|знаем|вижу|видим|понял\p{L}?|кажется|оказалось|сказал\p{L}?|говорит|говорят|уверен\p{L}?|надеюсь|помню|главное|важно|думаю|вважаю|бачу|зрозумів|зрозуміла|здається|виявилося|сказав|сказала|кажуть|впевнен\p{L}*|сподіваюся|пам'ятаю|головне|важливо)[\s,]+(?:что|шо|що)(?!\p{L})/gu,
  // Evaluative and perception complements: "спасибо, что подождали", "слышно, как я шуршу", "я в курсе, что…".
  /(?<!\p{L})(?:спасибо|хорошо|жаль|рад|рада|дякую|добре|шкода|радий|в\s+курсе|в\s+курсі|слышно|видно|чутно|помітно|заметно|известно|відомо)[\s,]+(?:что|шо|що|как|як)(?!\p{L})/gu,
];

/**
 * Call audio/video/screen check phrases. Only applied to short utterances (<= 8 words)
 * that contain no content interrogative or task imperative.
 */
export const SHORT_TECH_CHECK_PATTERNS: readonly RegExp[] = [
  /\b(?:see (?:the|my) slides|(?:my|your|the) (?:microphone|mic|audio|camera) (?:working|on|off)|hear (?:us|everyone))\b/u,
  /(?<!\p{L})(?:слышно|чутно|чути\s+мене|алло|раз\s+раз|раз\s+два|расшар\p{L}*|hear\s+me|see\s+my\s+screen|screen\s+share|share\s+(?:my|your)\s+screen|on\s+mute|unmute|muted)(?!\p{L})/u,
  /(?<!\p{L})(?:видно|видать|видите|видишь|бачиш|бачите|бачать)\s+(?:\p{L}+\s+){0,3}(?:экран\p{L}*|екран\p{L}*|презентац\p{L}*|демонстрац\p{L}*|окн\p{L}*|окош\p{L}*|вікн\p{L}*|віконц\p{L}*|курсор\p{L}*|слайд\p{L}*|вкладк\p{L}*|рабоч\p{L}*\s+стол\p{L}*|робоч\p{L}*\s+стіл)(?!\p{L})/u,
  /(?<!\p{L})(?:слышите|слышишь|слышно|чуєте|чуєш|чутно)\s+(?:\p{L}+\s+){0,3}(?:эхо|ехо|відлун\p{L}*|шум|гул|свист\p{L}*|фон|треск|тріск|писк\p{L}*)(?!\p{L})/u,
];

/** Generic greeting / social small-talk phrases. Only applied to short utterances (<= 8 words). */
export const SHORT_SMALL_TALK_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})(?:как\s+(?:дела|погода|выходные)|як\s+(?:справи|погода|вихідні)|how\s+are\s+you|how\s+is\s+the\s+weather|how\s+was\s+your\s+weekend)(?!\p{L})/u,
];

/** Greetings, thanks and farewells: never forwarded in `max` sensitivity when short and cue-free. */
export const SHORT_GREETING_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})(?:привет\p{L}*|здравствуй\p{L}*|здрасьте|здрасте|драсьте|добр\p{L}+\s+(?:день|вечер|утро|ранок|вечір)|доброе\s+утро|до\s+(?:встречи|свидания|завтра|понедельника|побачення|зустрічі|понеділка)|спасибо|благодарю|хорошего\s+\p{L}+|пока|вітаю|привіт\p{L}*|дякую|гарн\p{L}+\s+\p{L}+|бувайте|hi|hello|bye|thanks|thank\s+you|good\s+(?:morning|evening|afternoon))(?!\p{L})/u,
];

export const ENGLISH_WH = words('what how why where when which who whom whose');
export const ENGLISH_RHETORICAL = /\b(?:who cares|why bother|what could go wrong|who would doubt)\b/u;

/** Rhetorical particles and idioms: lower confidence rather than dropping the candidate. */
export const RHETORICAL_PATTERNS: readonly RegExp[] = [
  /(?<!\p{L})(?:разве|неужели|кто\s+бы\s+сомневался|какой\s+смысл|куда\s+уж|стоило\s+ли)(?!\p{L})/u,
  /(?<!\p{L})(?:хіба|невже|хто\s+б\s+міг\s+подумати|який\s+сенс|куди\s+вже)(?!\p{L})/u,
  ENGLISH_RHETORICAL,
  // Exclamative "же": "кто ж откажется", "де ж подівся", "какой же это эксперимент" (not the follow-up "а как же …").
  /(?<!\p{L}|(?<!\p{L})а\s)(?:как|что|где|куда|кто|какой|какая|какое|кому|чего|чем|як|що|шо|де|куди|хто|який|яка|яке|чого|чим)\s+(?:же|ж)(?!\p{L})/u,
  // Proverb and idiom markers: "а судьи кто, как говорится", "кому, как не нам", "где это видано".
  /(?<!\p{L})(?:как\s+говорится|як\s+кажуть|як\s+то\s+кажуть|(?:кто|кому|кого|хто|кому|кого)\s+как\s+не|(?:хто|кому|кого)\s+як\s+не|где\s+это\s+видано|де\s+таке\s+бачено)(?!\p{L})/u,
  // "какой из меня художник", "яка з мене співачка".
  /(?<!\p{L})(?:какой|какая|какое|какие|який|яка|яке|які)\s+(?:из|с|з)\s+(?:меня|тебя|него|нее|нас|вас|мене|тебе|нього|неї)(?!\p{L})/u,
];

/** General self-answer / dismissal words after an internal `?` (lowers confidence). */
export const SELF_ANSWER_TAIL_PATTERN =
  /(?<!\p{L})(?:конечно|очевидно|никакой|едва\s+ли|никто|ничего|певно|звісно|жодного|зовсім\s+ні|аж\s+ніяк|ніхто|нічого|obviously|of\s+course|clearly|none|nobody|nothing)(?!\p{L})/u;

// Discourse frames: embedded interrogatives, self-answers, follow-ups.

/** Presentative particles: "вот как это работает", "ось чому…" introduce a statement, not a question. */
export const PRESENTATIVES = words('вот ось оце ото осьо');
/** UK interrogatives after the presentative "от" ("от як воно…"); RU "от" is a preposition ("от чего"). */
export const UK_PRESENTATIVE_TARGETS = words('як що шо чому де хто коли куди');
/** Correlative demonstratives in oblique cases right before a relative: "тому, кто…", "тех, кто…", "про те, де…". */
export const CORRELATIVES = words('того тому том тем тех тим тих тієї тої той');
/** Nominative / accusative correlatives, a relative only after a preposition ("про то, почему"). */
export const CORRELATIVE_NOMINATIVES = words('то те');
/** The correlative that closes a free relative: "кто платит, тот и выбирает". */
export const CORRELATIVE_ANSWERS = words('тот той та те ті то');
/** Oblique-case interrogatives that head a question after a preposition ("с чего", "за счёт чего"). */
export const OBLIQUE_INTERROGATIVES = words('чего чему чого');
/** Nouns that turn a preposition into a compound one ("за счёт", "з допомогою", "в связи с"). */
export const COMPOUND_PREPOSITION_HEADS = words("счет рахунок помощью допомогою основе основі связи зв'язку отношению відношенню");
/** "Интересно, кто…": a wondering frame that makes a following interrogative a real question. */
export const WONDER_WORDS = words('интересно любопытно цікаво');
/** Conditional conjunctions: an interrogative after the condition heads the main clause ("если …, что вернёт…"). */
export const CONDITIONALS = words('если якщо коли б якби если бы');
/** First-person subjects and possessives that open a narrated statement ("я записал, где…", "мой дед помнил, какой…"). */
export const FIRST_PERSON_FRAMES = words('я мы ми мой моя мое мои мій моє мої наш наша наше наши наші');
export const FIRST_PERSON_SUBJECTS = words('я мы ми');
/** Stems after which an embedded interrogative is still a question: wanting, asking, wondering, checking. */
export const QUESTION_FRAME_STEMS = words('хоч хотел хотіл хотів спрос спраш запит пита интерес цікав уточн правильн');
export const NEGATIONS = words('не ні ни нет немає нема');
/** Predicatives that govern an embedded interrogative ("видно, как…", "понятно, где…"). */
export const PREDICATIVES = words('видно понятно ясно известно неважно важно слышно чутно відомо зрозуміло помітно заметно');
/** Negative pronouns and adverbs that answer a preceding question in the same turn ("а кому охота… никому"). */
export const NEGATIVE_ANSWERS = words(`
  никто никому никого ничего ничем никак нигде никуда никогда никакой
  ніхто нікому нікого нічого нічим ніяк ніде нікуди ніколи жодного жоден
`);
/** "Why" interrogatives: a causal or purpose clause after them in the same turn is the speaker's own answer. */
export const WHY_WORDS = words('почему зачем отчего чего чому навіщо нащо чом чого нафига нафіга');
/** Prepositions that make an oblique "что" a "why" ("к чему", "для чего", "с чего"). */
export const WHY_PREPOSITIONS = words('к для за с з от від до');
export const CAUSAL_MARKERS = words('потому бо оскільки поскольку');
export const PURPOSE_MARKERS = words('чтобы чтоб щоб затем');
/** Particles that introduce the speaker's own answer: "зачем мы делили, да чтобы…". */
export const ANSWER_PARTICLES = words('да та ну а так');
/** Words after "да" that make it a coordinator ("да и", "да ещё"), not an answer. */
export const DA_COORDINATED = words('и й і еще ще');
/** Openers of a self-answer after `?`: "Да буквально всё", "Это измерение…", "Отож.", "Годі про це." */
export const ANSWER_OPENERS = words(`
  да нет так ні неа конечно звісно авжеж отож очевидно ось вот это це то и і
  такой такая такое такие така таке такі годі хватит досить довольно
`);
/** First-person plural / singular verb forms: the speaker moves on ("оставляем", "будемо знімати", "сідаймо", "продолжаю"). */
export const FIRST_PERSON_VERB_RE = /(?:[аяу]ем|[днмжш]ем|емо|ємо|имо|ймо|ьмо|імо|аю|яю)$/u;
/** Elliptical follow-up openers after earlier speech: "даже вот тот крайний", "тоді назад уже ніяк". */
export const ELLIPTICAL_OPENERS = words('тогда тоді даже навіть тобто');
/** "The same for …" follow-ups: "через один так само буде", "то же самое для отрицательных". */
export const SAMENESS_RE =
  /(?<!\p{L})(?:тоже|теж|також|аналогично|аналогічно|так\s+же|то\s+же|так\s+само|те\s+саме|то\s+саме|так\s+и|так\s+і)(?!\p{L})/u;
/** "Бывало у вас…", "Вам траплялося…": a question about the listener's experience, without `?` in captions. */
export const EXPERIENCE_VERBS = words('бывало случалось приходилось доводилось бувало траплялося траплялось доводилося випадало приходилося');
/** Experience verbs that ask with an infinitive alone ("За выпуск в одиночку доводилось отвечать"). */
export const EXPERIENCE_INFINITIVE_VERBS = words('доводилось доводилося случалось траплялося траплялось випадало');
/** The utterance speaks to the listener. */
export const SECOND_PERSON_MARKERS = words('вам вас тебе тебя ты вы тобі ти ви');
/** The speaker talks about themselves: an experience verb with one of these narrates. */
export const FIRST_PERSON_MARKERS = words('я мне меня мы нам нас мені мене ми');
/** "Ваш следующий шаг", "…, ваші дії": the listener's decision asked for after a scenario. */
export const SECOND_PERSON_POSSESSIVES = words('ваш ваша ваше ваши твой твоя твое твои ваші твій твоє твої');
export const DECISION_NOUNS = words('шаг шаги действия выбор вариант решение ответ план версия крок кроки дії вибір варіант рішення відповідь версія');
/** "як розподілили б", "какую протестили бы": the conditional particle after a past verb. */
export const CONDITIONAL_PARTICLES = words('бы б би');
/** "как сказал бы классик": a quotation frame, not a question. */
export const SPEECH_VERB_RE = /^(?:сказал|сказав|выразил|висловив|висловила|казав|казала|говорил)/u;
/** Acknowledgements that never make an elliptical follow-up ("тогда всё", "тоді зрозуміло"). */
export const ACKNOWLEDGEMENTS = words('все усе всего хорошо понятно ясно ладно спасибо дякую добре гаразд супер отлично чудово договорились домовились');
/** Who / when interrogatives: with meeting logistics in a short utterance they ask about the meeting itself. */
export const WHO_WHEN = words('кто хто кого кому когда коли котрій которой котором');
/** "Во сколько", "о котрій": clock-time questions. */
export const TIME_PREPOSITIONS = words('во в о об');
export const HOW_MANY = words('сколько скільки');
/** "Than" after a comparative ("проще, чем кажется", "швидше, чим"): not an interrogative. */
export const THAN = words('чем чим');
export const COMPARATIVE_RE = /(?:ее|ей|ше|же|ще|іше|ейше|айше)$/u;
/** Object pronouns that make "как его" a hesitation filler unless a verb follows ("этот как его бейдж"). */
export const OBJECT_PRONOUNS = words('его ее их його її');
/** Second-person objects of a possessive "у вас / в тебе" address. */
export const SECOND_PERSON_OBJECTS = words('вас тебя тебе');
/** Past tense ("записал", "установили", "занотувала", UK "сказав"). */
export const PAST_VERB_RE = /(?:[аеиоуыяюіїэ]л|[аеиоуыяюіїэ]ла|[аеиоуыяюіїэ]ли|[аеиоуыяюіїэ]ло|лся|лась|лись|лося|лася|[аиуя]в)$/u;
/** First-person singular present ("знаю", "бачу", "вижу"), excluding accusative nouns ("задачу", "встречу", "функцию"). */
export const FIRST_SINGULAR_RE = /(?:аю|яю|ую|юю|ею|[^а]жу|(?<!д)ачу|[^ае]чу|[^а]шу)$/u;

/** Latin transliteration of RU / UK letters, used to match a display name typed in either script. */
const TRANSLIT: Readonly<Record<string, string>> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ъ: '', ы: 'y', э: 'e', ю: 'yu', я: 'ya',
};

/**
 * Spelling-insensitive Latin key of a name or word, so "Дмитро", "Dmytro" and "Dmitro" match:
 * transliterated, `x → ks`, `kh / g → h`, `y → i`, no doubled letters.
 */
export function nameKey(word: string): string {
  return [...word.toLowerCase()]
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join('')
    .replace(/[^a-z]/g, '')
    .replace(/x/g, 'ks')
    .replace(/kh|g/g, 'h')
    .replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

/**
 * RU / UK first names with their usual short and affectionate forms and Latin spellings: a teacher says
 * "Саш" or "Діма" to a student whose Google account reads "Олександр" or "Dmitry". Any form of a group
 * stands for any other. Forms that are common words are left out ("Тёма" is "тема", "Света", "Слава").
 * A truncated vocative ("Жень", "Кать") matches only as written: its stem is a short common word.
 */
const NAME_FORMS: readonly string[] = [
  'александр александра олександр олександра alexander alexandra саша сашко сашка саня сань санёк шура',
  'алексей олексій alexei alexey oleksii лёша льоша альоша алёша',
  'андрей андрій andrei andrii andrew андрюша',
  'анастасия анастасія anastasia anastasiia настя насть настюша',
  'анна ганна anna hanna аня ганя',
  'богдан bohdan бодя',
  'валентин валентина valentyn valentin valentina валя',
  'василий василь vasyl vasily вася',
  'виктор віктор viktor victor витя вітя',
  'виталий віталій vitalii vitaly виталик віталік',
  'владимир володимир vladimir volodymyr володя вова',
  'владислав vladyslav vladislav влад',
  'дарья дарина дарія daria dariia даша',
  'дмитрий дмитро dmitry dmitrii dmytro дима діма димон дімон митя',
  'евгений евгения євген євгенія yevhen yevheniia evgeny evgenia eugene женя жень женька жека',
  'екатерина катерина kateryna ekaterina katerina катя кать катюша катруся',
  'елена олена olena elena лена',
  'елизавета єлизавета yelyzaveta elizaveta лиза ліза',
  'иван іван ivan ваня вань',
  'ирина ірина iryna irina ира іра',
  'константин костянтин kostiantyn konstantin костя кость',
  'ксения ксенія kseniia ksenia ксюша',
  'максим maksym maxim макс',
  'мария марія maria mariia маша марійка',
  'михаил михайло mykhailo mikhail michael миша',
  'наталья наталия наталія natalia nataliia наташа',
  'николай микола mykola nikolai коля коль',
  'ольга olha olga оля',
  'павел павло pavlo pavel паша',
  'пётр петро petro pyotr петя',
  'сергей сергій serhii sergey сережа',
  'софия софья софія sofiia sofia соня',
  'станислав станіслав stanislav стас',
  'татьяна тетяна tetiana tatiana таня тань',
  'юлия юлія yuliia yulia юля',
  'юрий юрій yurii yuri юра',
  'ярослав yaroslav ярик',
];
/** Name form keys; an exact-only form (a truncated vocative) starts with `=`. */
const NAME_FORM_KEYS = NAME_FORMS.map((forms) =>
  forms.split(' ').map((form) => `${form.endsWith('ь') ? '=' : ''}${nameKey(normalizeForDetector(form))}`),
);

/** Whether a word is the name form `key` or an inflection of it ("Дмитре", "Сашко", and "Саш" for "Саша"). */
export function matchesNameForm(word: string, key: string): boolean {
  if (key.startsWith('=')) return word === key.slice(1);
  const stem = key.length >= 4 ? key.replace(/[aeiou]$/, '') : key;
  return word === key || (word.startsWith(stem) && word.length - stem.length <= 2);
}

/** Whether a word is a form of a known RU / UK first name ("Женю", "Олександре", "Саш"). */
export function isNameForm(word: string): boolean {
  const key = nameKey(word);
  return key.length >= 3 && NAME_FORM_KEYS.some((group) => group.some((form) => matchesNameForm(key, form)));
}

/** Keys of every form of a first name: the name itself and, when it is a known name, its other forms. */
export function nameForms(firstName: string): string[] {
  const key = nameKey(firstName);
  if (key.length < 3) return [];
  const forms = new Set([key]);
  for (const group of NAME_FORM_KEYS) {
    if (group.some((form) => matchesNameForm(key, form))) for (const form of group) forms.add(form);
  }
  return [...forms];
}

const QUESTION_LEAD = '(?:(?:а|и|і|ну|так|итак|отже|so|well|now)[,\\s]+)?';
const ANSWER_LEAD = '(?:(?:ну|так|вот|ну\\s+вот|собственно|по\\s+сути|ось|от|власне|well|so|basically|actually)[,\\s]+)?';
const DEFINITION_QUESTION = new RegExp(`^${QUESTION_LEAD}(?:что такое |що таке |what (?:is|are) )`, 'u');
const DEFINITION_ANSWER = new RegExp(`^${ANSWER_LEAD}(?:(?:это|це)(?:\\s*[—–-]\\s*|\\s+)|(?:it|that) is |(?:it|that)'s |they are |they're )`, 'u');
const REASON_QUESTION = new RegExp(`^${QUESTION_LEAD}(?:почему |зачем |чому |навіщо |why )`, 'u');
const REASON_ANSWER = new RegExp(`^${ANSWER_LEAD}(?:потому что |тому що |because )`, 'u');
const UNCERTAIN_DEFINITION = /^(?:не|ли|может|можливо|зависит|залежить|нужно|треба|not|probably|maybe|depends|why)(?!\p{L})|(?<!\p{L})(?:ли|или|чи|або|or|вопрос(?:ы|а|ом)?|питання|question)(?!\p{L})/u;
const EXPLICIT_ANSWER = new RegExp(`^${ANSWER_LEAD}(?:(?:ответ|відповідь)\\s*[:—–-]\\s*\\p{L}|the answer is\\s+\\p{L})`, 'u');
const SELF_ANSWER_POLARITY = /^(?:[,\s]+(?:нет|да|ні|так|not|no|yes))?$/u;

/** A stricter version of the detector's self-answer cue for cancelling a running answer. */
export function isClearSelfAnswer(question: string, following: string, complete: boolean): boolean {
  const start = normalizeForDetector(question);
  const tail = normalizeForDetector(following);
  if (!start.includes('?') || !tail || tail.includes('?')) return false;
  if (EXPLICIT_ANSWER.test(tail)) return true;

  const standalone = tail.replace(/[.!…]+$/, '');
  const dismissal = complete && RHETORICAL_PATTERNS.some((pattern) => pattern.test(start))
    ? SELF_ANSWER_TAIL_PATTERN.exec(standalone)
    : null;
  if (dismissal && dismissal.index === 0 && SELF_ANSWER_POLARITY.test(standalone.slice(dismissal[0].length))) {
    return true;
  }

  const matched =
    (DEFINITION_QUESTION.test(start) && DEFINITION_ANSWER.exec(tail)) ||
    (REASON_QUESTION.test(start) && REASON_ANSWER.exec(tail));
  if (!matched) return false;
  const body = tail.slice(matched[0].length);
  // Growing captions need more evidence before their next punctuation is known.
  const words = body.match(/\p{L}+/gu)?.filter((word) => !/^(?:a|an|the)$/.test(word));
  return !UNCERTAIN_DEFINITION.test(body) && (words?.length ?? 0) >= (complete ? 2 : 3);
}
