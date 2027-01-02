import { tokens } from './engine.js?v=3';

export const AI_SENTENCE_COUNT = 3;
export const AI_HISTORY_LIMIT = 60;

function sentenceKey(en) {
  return en.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function rememberAiSentences(history, sentences) {
  const previous = Array.isArray(history) ? history.filter(text => typeof text === 'string' && text.length <= 160) : [];
  return [...new Set([...previous, ...sentences.map(s => s.en)])].slice(-AI_HISTORY_LIMIT);
}

export class DuplicateSentenceError extends Error {}

export const AI_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const AI_TOPICS = {
  Python: ['Python и бэкенд', 'REST APIs, SQL transactions, async tasks, testing, and latency troubleshooting'],
  React: ['React и фронтенд', 'state, hooks, fetching, forms, errors, performance, and testing'],
  DevOps: ['DevOps и эксплуатация', 'Docker, CI/CD, logs, metrics, migrations, and rollback'],
  'System design': ['Системный дизайн', 'requirements, data modeling, caching, queues, scaling, and reliability'],
  'Mobile development': ['Мобильная разработка', 'offline sync, navigation, app state, push notifications, and testing'],
  'Customer integrations': ['Работа с заказчиками и интеграции', 'customer requirements, APIs, pilots, demos, and success criteria'],
};

function makeAiSentence(entry, level, id) {
  const { en, ru, parts } = entry ?? {};
  if (typeof en !== 'string' || en.length > 160 ||
      !/^[A-Z][A-Za-z0-9 ,.!?;:'"()-]*[.!?]$/.test(en) || en.includes('  ') ||
      typeof ru !== 'string' || !/[а-яё]/iu.test(ru) || ru !== ru.trim() || ru.length > 250) {
    throw new Error('Invalid AI sentence');
  }
  const english = tokens(en);
  if (english.length < 2 || english.length > 24) throw new Error('Invalid sentence length');
  const normalizeRussian = word => word.toLowerCase().replace(/[^а-яё0-9-]/gu, '');
  const russian = tokens(ru).map(item => normalizeRussian(item.text));
  const aligned = Array.isArray(parts) && parts.every(part => Array.isArray(part) &&
    part.length === 2 && part.every(text => typeof text === 'string' && text.trim() === text && text.length > 0)) &&
    parts.map(part => part[0]).join(' ') === en;
  let start = 0;
  const groups = aligned ? parts.map(([phrase, gloss]) => {
    const end = start + tokens(phrase).length;
    const words = tokens(gloss).map(item => normalizeRussian(item.text));
    const match = russian.findIndex((_, i) => words.every((word, j) => word && russian[i + j] === word));
    const group = { en: [start, end], ru: match < 0 ? [] : words.map((_, i) => match + i), gloss };
    start = end;
    return group;
  }) : [{ en: [0, english.length], ru: [], gloss: '' }];
  return { id, en, ru, level, groups };
}

export function makeAiLesson(saved, history = []) {
  if (!saved || !AI_LEVELS.includes(saved.level) ||
      typeof saved.id !== 'string' || !saved.id.startsWith('ai-')) throw new Error('Invalid AI lesson');
  if (saved.lesson && !saved.sentences) return [makeAiSentence(saved.lesson, saved.level, saved.id)];
  const { id, level, sentences } = saved;
  if (!Array.isArray(sentences) || sentences.length !== AI_SENTENCE_COUNT) throw new Error('Invalid lesson size');
  const generated = sentences.map((entry, index) => makeAiSentence(entry, level, `${id}-${index}`));
  const seen = new Set(history.map(sentenceKey));
  for (const sentence of generated) {
    const key = sentenceKey(sentence.en);
    if (seen.has(key)) throw new DuplicateSentenceError('Duplicate AI sentences');
    seen.add(key);
  }
  return generated;
}
