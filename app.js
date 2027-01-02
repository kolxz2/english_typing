import { newState, beginNext, beginSentence, tokens, activeToken, insertCharacter, backspace,
  addElapsed, accuracy, wpm, restoreState, SENTENCE_REPEATS } from './engine.js?v=3';
import { AI_LEVELS, AI_SENTENCE_COUNT, AI_TOPICS, makeAiLesson, rememberAiSentences, DuplicateSentenceError } from './ai.js?v=2';

const $ = id => document.getElementById(id);
const STORE = 'word-by-word.v1';
const AI_ENDPOINT = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? 'http://127.0.0.1:8787/generate'
  : 'https://english-lessons-ai.kolxz2-english.workers.dev/generate';
let aiSentences = [], lessonRequest;
const lessonDialog = $('lesson-dialog');
const lessonMode = $('lesson-mode');
const lessonOptions = $('lesson-options');
const aiKey = $('ai-key');
const lessonStatus = $('lesson-status');
for (const level of AI_LEVELS) $('ai-level').add(new Option(level, level));
for (const [topic, [label]] of Object.entries(AI_TOPICS)) $('ai-topic').add(new Option(label, topic));
let corpus = [], state, sentence, clockStart = null, canStore = true, feedbackTimer, ready = false;
let sentenceBlocks = [], translationSpans = [];
const input = $('typing-input');

function storageNotice(message) {
  $('storage-notice').textContent = message;
  $('storage-notice').hidden = false;
}
function save() {
  if (!state || !canStore) return;
  try { localStorage.setItem(STORE, JSON.stringify(state)); }
  catch {
    canStore = false;
    $('save-label').textContent = 'Без сохранения';
    storageNotice('Хранилище браузера недоступно. Можно продолжать практику, но прогресс не сохранится после закрытия страницы.');
  }
}
function flushClock() {
  if (clockStart !== null) {
    const now = performance.now();
    addElapsed(state, now - clockStart);
    clockStart = now;
  }
}
function pause() { if (!ready) return; flushClock(); clockStart = null; clearKeys(); save(); }
function resume() {
  if (ready && !document.hidden && document.activeElement === input &&
      state.current.stage !== 'done' && state.current.metrics.attempts > 0 && clockStart === null) clockStart = performance.now();
}
function focusInput() { if (state.current.stage !== 'done') { input.focus({ preventScroll: true }); input.setSelectionRange(input.value.length, input.value.length); } }
function feedback(message, mistake = true) {
  clearTimeout(feedbackTimer);
  $('feedback').textContent = message;
  $('input-area').classList.toggle('mistake', mistake);
  if (mistake) document.querySelector('.char.current')?.classList.add('error');
  feedbackTimer = setTimeout(() => {
    $('feedback').textContent = ''; $('input-area').classList.remove('mistake');
    document.querySelectorAll('.char.error').forEach(el => el.classList.remove('error'));
  }, 1600);
}
function clearFeedback() {
  clearTimeout(feedbackTimer); $('feedback').textContent = ''; $('input-area').classList.remove('mistake');
}

function buildSentence() {
  const englishTokens = tokens(sentence.en);
  $('sentence-blocks').replaceChildren(); sentenceBlocks = [];
  for (const group of sentence.groups) {
    const block = document.createElement('div'); block.className = 'word-block';
    const english = document.createElement('span'); english.className = 'block-en';
    const start = englishTokens[group.en[0]].start, end = englishTokens[group.en[1] - 1].end;
    const spoken = document.createElement('span'); spoken.className = 'sr-only';
    spoken.textContent = sentence.en.slice(start, end); english.append(spoken);
    for (let position = start; position < end; position++) {
      const char = document.createElement('span'); char.className = 'char';
      char.setAttribute('aria-hidden', 'true');
      char.textContent = sentence.en[position]; char.dataset.position = position;
      english.append(char);
    }
    const ru = document.createElement('span'); ru.className = 'block-ru'; ru.lang = 'ru'; ru.textContent = group.gloss;
    block.append(english, ru); $('sentence-blocks').append(block);
    sentenceBlocks.push({ block, group });
  }
  const russianTokens = tokens(sentence.ru);
  $('full-translation').replaceChildren(); translationSpans = [];
  russianTokens.forEach((token, i) => {
    if (i) $('full-translation').append(document.createTextNode(sentence.ru.slice(russianTokens[i - 1].end, token.start)));
    const span = document.createElement('span'); span.textContent = token.text;
    $('full-translation').append(span); translationSpans.push(span);
  });
  const sourceBox = $('current-sources'); sourceBox.replaceChildren();
  if (sentence.id.startsWith('ai-')) {
    sourceBox.textContent = 'Предложение сгенерировано ИИ.';
    return;
  }
  for (const [label, source] of [['Английский оригинал', sentence.source.en], ['Русский перевод', sentence.source.ru]]) {
    const p = document.createElement('p'), a = document.createElement('a');
    a.href = source.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = `${label} #${source.id} ↗`; p.append(a);
    if (source.author) p.append(document.createTextNode(` · ${source.author}`));
    sourceBox.append(p);
  }
}

function renderTyping() {
  const current = state.current;
  input.value = current.text;
  input.setSelectionRange(current.text.length, current.text.length);
  const active = activeToken(sentence, current.text.length);
  const activeWord = tokens(sentence.en)[active];
  const selectedRu = new Set();
  for (const { block, group } of sentenceBlocks) {
    const isActive = current.stage !== 'done' && active >= group.en[0] && active < group.en[1];
    block.classList.toggle('active', isActive);
    if (isActive) group.ru.forEach(i => selectedRu.add(i));
    block.querySelectorAll('.char').forEach(char => {
      const position = Number(char.dataset.position);
      char.classList.toggle('correct', position < current.text.length);
      char.classList.toggle('current', position === current.text.length && current.stage !== 'done');
      char.classList.toggle('typing-word', current.stage !== 'done' && position >= activeWord.start && position < activeWord.end);
      char.classList.remove('error');
    });
  }
  translationSpans.forEach((el, i) => {
    const marked = selectedRu.has(i);
    if ((el.tagName === 'MARK') !== marked) {
      const replacement = document.createElement(marked ? 'mark' : 'span');
      replacement.textContent = el.textContent; el.replaceWith(replacement); translationSpans[i] = replacement;
    }
  });
}

function sentenceSpeed(c) {
  const finished = c.sentenceRepeats * sentence.en.length;
  return wpm(c.metrics, finished + (c.stage === 'sentence' ? c.text.length : 0));
}
function renderMetrics() {
  const c = state.current, speed = sentenceSpeed(c);
  $('wpm').textContent = speed ?? '—'; $('accuracy').textContent = accuracy(c.metrics) ?? '—';
  $('completed-count').textContent = state.completed;
}
function render() {
  const c = state.current, isDone = c.stage === 'done';
  const aiIndex = aiSentences.indexOf(sentence);
  const lessonDone = isDone && aiIndex >= 0 && aiIndex === aiSentences.length - 1;
  document.documentElement.dataset.theme = state.theme;
  $('theme-toggle').setAttribute('aria-label', `Включить ${state.theme === 'light' ? 'тёмную' : 'светлую'} тему`);
  $('corpus-count').textContent = aiIndex >= 0 ? 'Урок с ИИ' : 'Урок из базы';
  $('sentence-level').textContent = sentence.level;
  $('lesson-progress').textContent = aiIndex >= 0 ? `Предложение ${aiIndex + 1} из ${aiSentences.length}` : 'Предложение';
  $('repeat-counter').hidden = isDone;
  $('repeat-done').textContent = c.sentenceRepeats;
  $('repeat-total').textContent = SENTENCE_REPEATS;
  $('input-area').hidden = isDone;
  $('completion').hidden = !isDone;
  $('input-label').textContent = `Напечатайте предложение целиком · повтор ${c.sentenceRepeats + 1} из ${SENTENCE_REPEATS}`;
  $('completion-title').textContent = lessonDone ? 'Урок завершён' : 'Предложение готово';
  $('next-label').textContent = lessonDone ? 'Новый урок' : 'Следующее предложение';
  $('keyboard').hidden = !state.keyboard; $('keyboard-tip').hidden = !state.keyboard;
  $('keyboard-toggle').textContent = state.keyboard ? 'Скрыть клавиатуру ⌃' : 'Показать клавиатуру ⌄';
  $('keyboard-toggle').setAttribute('aria-expanded', String(state.keyboard));
  if (isDone) $('completion-summary').textContent = `${sentenceSpeed(c) ?? 0} слов/мин · ${accuracy(c.metrics) ?? 100}% точности · ${c.sentenceRepeats} повторений`;
  renderTyping(); renderMetrics();
}

function typeCharacter(character) {
  if (!ready || state.current.stage === 'done') return;
  flushClock(); if (clockStart === null) clockStart = performance.now();
  const result = insertCharacter(state, sentence, character);
  if (result.accepted) {
    clearFeedback();
    if (result.repeated || result.complete) {
      clockStart = null;
      render();
      if (result.complete) $('next').focus({ preventScroll: true });
    } else renderTyping();
  } else if (!result.ignored) feedback(result.cyrillic ? 'Переключите раскладку на английскую' : 'Не тот символ. Попробуйте ещё раз.');
  renderMetrics(); save();
}
function showSentence() {
  buildSentence(); clearFeedback(); render(); save(); focusInput();
}
function next() {
  if (aiSentences.length) {
    const following = aiSentences[aiSentences.indexOf(sentence) + 1];
    if (!following) { openLesson(); return; }
    pause();
    sentence = beginSentence(state, following);
  } else {
    pause();
    sentence = beginNext(state, corpus);
  }
  showSentence();
}

input.addEventListener('beforeinput', event => {
  if (!ready) return;
  if (!event.cancelable) return; // Process these once, in the mobile input fallback.
  event.preventDefault();
  if (event.inputType === 'deleteContentBackward') { backspace(state); clearFeedback(); renderTyping(); save(); return; }
  if (event.inputType === 'insertText' && event.data && [...event.data].length === 1) typeCharacter(event.data);
  else if (event.inputType.startsWith('insert')) feedback('Печатайте по одному символу — без вставки и автозамены.');
});
// Fallback for mobile keyboards whose beforeinput is absent or not cancelable.
input.addEventListener('input', () => {
  if (!ready) return;
  const before = state.current.text, after = input.value;
  if (after === before) return;
  if (after.startsWith(before) && [...after.slice(before.length)].length === 1) typeCharacter(after.slice(before.length));
  else if (after === before.slice(0, -1)) backspace(state);
  else feedback('Вставка и автозамена не засчитываются.');
  renderTyping(); save();
});
input.addEventListener('keydown', event => {
  if (event.key === 'Enter') event.preventDefault();
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Delete'].includes(event.key)) event.preventDefault();
});
input.addEventListener('paste', event => { event.preventDefault(); feedback('Вставка не засчитывается — напечатайте текст самостоятельно.'); });
input.addEventListener('drop', event => { event.preventDefault(); feedback('Перетаскивание текста не засчитывается.'); });
input.addEventListener('cut', event => event.preventDefault());
input.addEventListener('click', () => input.setSelectionRange(input.value.length, input.value.length));
input.addEventListener('focus', resume); input.addEventListener('blur', pause);
window.addEventListener('blur', pause); window.addEventListener('focus', resume);
document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume());
window.addEventListener('pagehide', pause);

const keyboardRows = [
  [['Backquote','`'], ...'1234567890'.split('').map(x => ['Digit'+x,x]), ['Minus','-'],['Equal','='],['Backspace','⌫','wide']],
  [['Tab','Tab','wide'], ...'QWERTYUIOP'.split('').map(x => ['Key'+x,x]),['BracketLeft','['],['BracketRight',']'],['Backslash','\\']],
  [['CapsLock','Caps','wider'], ...'ASDFGHJKL'.split('').map(x => ['Key'+x,x]),['Semicolon',';'],['Quote',"'"],['Enter','Enter','wider']],
  [['ShiftLeft','Shift','wider'], ...'ZXCVBNM'.split('').map(x => ['Key'+x,x]),['Comma',','],['Period','.'],['Slash','/'],['ShiftRight','Shift','wider']],
  [['ControlLeft','Ctrl','wide'],['MetaLeft','Win'],['AltLeft','Alt'],['Space','пробел','space'],['AltRight','Alt'],['MetaRight','Win'],['ControlRight','Ctrl','wide']]
];
const keys = new Map();
for (const row of keyboardRows) {
  const el = document.createElement('div'); el.className = 'key-row';
  for (const [code, label, width = ''] of row) {
    const key = document.createElement('span'); key.className = `key ${width}${['KeyF','KeyJ'].includes(code) ? ' home' : ''}`;
    key.textContent = label; el.append(key); keys.set(code, key);
  }
  $('keyboard').append(el);
}
function clearKeys() { keys.forEach(key => key.classList.remove('pressed')); }
document.addEventListener('keydown', event => {
  keys.get(event.code)?.classList.add('pressed');
  if (ready && state.current.stage === 'done' && event.key === 'Enter' && !event.repeat &&
      !$('sources-dialog').open && !lessonDialog.open && (document.activeElement === document.body || document.activeElement === $('next'))) {
    event.preventDefault(); next();
  }
});
document.addEventListener('keyup', event => keys.get(event.code)?.classList.remove('pressed'));
$('next').addEventListener('click', next);
function updateLessonMode() {
  const useAi = lessonMode.value === 'ai';
  $('corpus-level-field').hidden = useAi;
  $('ai-fields').hidden = !useAi;
  aiKey.required = useAi;
  lessonStatus.textContent = '';
}

function openLesson() {
  pause();
  lessonMode.value = aiSentences.length ? 'ai' : 'corpus';
  $('level').value = state.level;
  $('ai-level').value = state.aiLesson?.level ?? (state.level === 'all' ? 'B2' : state.level);
  if (Object.hasOwn(AI_TOPICS, state.aiLesson?.topic)) $('ai-topic').value = state.aiLesson.topic;
  updateLessonMode();
  lessonDialog.showModal();
}

$('new-lesson').addEventListener('click', openLesson);
lessonMode.addEventListener('change', updateLessonMode);
function closeLesson() {
  lessonRequest?.abort();
  lessonRequest = null;
  lessonOptions.disabled = false;
  lessonDialog.close();
}
$('lesson-close').addEventListener('click', closeLesson);
lessonDialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeLesson();
});
$('lesson-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (lessonRequest || !lessonDialog.open) return;
  const useAi = lessonMode.value === 'ai';
  if (useAi && !aiKey.value.trim()) {
    lessonStatus.textContent = 'Введите ключ доступа к ИИ.';
    aiKey.focus();
    return;
  }
  const current = state.current;
  const unfinished = (current.stage !== 'done' && current.metrics.attempts > 0) ||
    (aiSentences.length > 0 && (current.stage !== 'done' || sentence !== aiSentences.at(-1)));
  if (unfinished && !window.confirm('Заменить текущий урок? Общая статистика сохранится.')) return;

  if (!useAi) {
    const level = $('level').value;
    if (level !== state.level) state.queue = [];
    state.level = level;
    delete state.aiLesson;
    aiSentences = [];
    closeLesson();
    next();
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  lessonRequest = controller;
  lessonOptions.disabled = true;
  lessonStatus.textContent = 'Генерируем три предложения…';
  const level = $('ai-level').value, topic = $('ai-topic').value;
  try {
    const response = await fetch(AI_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + aiKey.value.trim() },
      body: JSON.stringify({ topic, level, count: AI_SENTENCE_COUNT, history: state.aiHistory }),
      signal: controller.signal,
    });
    if (!lessonDialog.open || controller.signal.aborted) return;
    if (response.status === 401) {
      lessonStatus.textContent = 'Ключ доступа не принят. Проверьте его и попробуйте снова.';
      return;
    }
    if (response.status === 409) throw new DuplicateSentenceError();
    if (response.status === 502) {
      lessonStatus.textContent = 'Сервис ИИ не смог подготовить урок (502). Попробуйте ещё раз.';
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!lessonDialog.open || controller.signal.aborted) return;
    if (data.lesson && !data.sentences) {
      lessonStatus.textContent = 'Сервис ИИ нужно обновить для уроков из нескольких предложений.';
      return;
    }
    const lesson = { id: 'ai-' + crypto.randomUUID(), level, topic, sentences: data.sentences };
    const generated = makeAiLesson(lesson, state.aiHistory);
    state.aiHistory = rememberAiSentences(state.aiHistory, generated);
    state.aiLesson = lesson;
    aiSentences = generated;
    sentence = beginSentence(state, generated[0]);
    closeLesson();
    showSentence();
  } catch (error) {
    if (!lessonDialog.open || lessonRequest !== controller) return;
    if (controller.signal.aborted) {
      lessonStatus.textContent = 'Сервис ИИ не ответил за 45 секунд. Попробуйте ещё раз.';
      return;
    }
    if (error instanceof DuplicateSentenceError) {
      lessonStatus.textContent = 'ИИ повторил знакомые фразы. Попробуйте ещё раз.';
      return;
    }
    console.error('AI lesson:', error);
    lessonStatus.textContent = error instanceof TypeError
      ? 'Не удалось связаться с сервисом ИИ. Проверьте подключение к сети.'
      : 'Не удалось получить урок. ' + (error.message.startsWith('HTTP ') ? error.message : 'Обновите страницу и повторите попытку.');
  } finally {
    clearTimeout(timeout);
    if (lessonRequest === controller) {
      lessonRequest = null;
      lessonOptions.disabled = false;
    }
  }
});
$('keyboard-toggle').addEventListener('click', () => { state.keyboard = !state.keyboard; render(); save(); });
$('theme-toggle').addEventListener('click', () => {
  if (!ready) return;
  state.theme = state.theme === 'light' ? 'dark' : 'light'; render(); save();
});
$('sources-open').addEventListener('click', () => { pause(); $('sources-dialog').showModal(); });
$('sources-close').addEventListener('click', () => $('sources-dialog').close());
$('sources-dialog').addEventListener('click', event => { if (event.target === $('sources-dialog')) {
  const bounds = event.target.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.target.close();
} });
$('retry').addEventListener('click', load);

async function load() {
  $('loading').hidden = false; $('load-error').hidden = true;
  try {
    const response = await fetch(new URL('./data/sentences.json', import.meta.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.version !== 1 || !Array.isArray(data.sentences) || !data.sentences.length) throw new Error('Invalid corpus');
    corpus = data.sentences;
    let raw = null;
    try { raw = localStorage.getItem(STORE); }
    catch { canStore = false; storageNotice('Хранилище браузера недоступно. Прогресс этой практики не сохранится после закрытия страницы.'); }
    try { aiSentences = makeAiLesson(JSON.parse(raw)?.aiLesson); }
    catch { aiSentences = []; }
    state = restoreState(raw, corpus, aiSentences);
    if (!state) {
      if (raw) storageNotice('Сохранение устарело или повреждено. Начата новая практика.');
      state = newState();
      state.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      sentence = beginNext(state, corpus);
    } else sentence = [...corpus, ...aiSentences].find(s => s.id === state.current.id);
    if (!aiSentences.includes(sentence)) {
      aiSentences = [];
      delete state.aiLesson;
    }
    state.aiHistory = rememberAiSentences(state.aiHistory, aiSentences);
    ready = true; buildSentence(); render(); save();
    if (!canStore) $('save-label').textContent = 'Без сохранения';
    $('loading').hidden = true; $('trainer').hidden = false;
  } catch (error) {
    console.error('Loading corpus:', error); $('loading').hidden = true; $('load-error').hidden = false;
  }
}
setInterval(() => { if (ready && clockStart !== null) { flushClock(); renderMetrics(); save(); } }, 1000);
load();

// Fit long exercises without clipping their translation or controls.
const exerciseContent = document.querySelector('.exercise-content');
const exerciseFit = document.createElement('div');
exerciseFit.className = 'exercise-fit';
exerciseFit.append(...exerciseContent.childNodes);
exerciseContent.append(exerciseFit);
let layoutFrame;
function scheduleLayout() {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(() => {
    const viewport = window.visualViewport;
    document.documentElement.style.setProperty('--viewport-height', `${viewport?.height ?? window.innerHeight}px`);
    if ($('trainer').hidden) return;
    exerciseFit.style.zoom = 1;
    const style = getComputedStyle(exerciseContent);
    const available = exerciseContent.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (available <= 0) return;
    let low = 0.1, high = 1;
    if (exerciseFit.getBoundingClientRect().height > available) {
      for (let i = 0; i < 10; i++) {
        const scale = (low + high) / 2;
        exerciseFit.style.zoom = scale;
        if (exerciseFit.getBoundingClientRect().height <= available) low = scale;
        else high = scale;
      }
      exerciseFit.style.zoom = low;
    }
  });
}
new ResizeObserver(scheduleLayout).observe(exerciseContent);
new MutationObserver(scheduleLayout).observe($('trainer'), {
  subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden']
});
window.addEventListener('resize', scheduleLayout);
window.visualViewport?.addEventListener('resize', scheduleLayout);
scheduleLayout();
