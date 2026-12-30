import { tokens } from './engine.js?v=2';

export function makeAiSentence(lesson, level, id) {
  const { en, ru, word, gloss, parts } = lesson ?? {};
  if (!['B1', 'B2'].includes(level) || typeof id !== 'string' || !id.startsWith('ai-') ||
      typeof en !== 'string' || en.length > 160 || !/^[A-Za-z0-9 ,.!?;:'"()-]+$/.test(en) ||
      typeof ru !== 'string' || !ru.trim() || ru.length > 250 ||
      typeof word !== 'string' || !/^[a-z][a-z'-]*$/i.test(word) ||
      typeof gloss !== 'string' || !gloss.trim() || gloss.length > 80) {
    throw new Error('Invalid lesson');
  }
  const english = tokens(en);
  const token = english.findIndex(item => item.text.replace(/^[^a-z]+|[^a-z]+$/gi, '') === word);
  if (token < 0 || english.length < 3 || english.length > 20) throw new Error('Invalid practice word');
  const russian = tokens(ru).map(item => item.text.toLowerCase().replace(/[.!?,]+$/g, ''));
  const aligned = Array.isArray(parts) && parts.every(part => Array.isArray(part) &&
    part.length === 2 && part.every(text => typeof text === 'string' && text.trim() && text.length <= 160)) &&
    parts.map(part => part[0]).join(' ') === en;
  let start = 0;
  const groups = aligned ? parts.map(([phrase, translation]) => {
    const end = start + tokens(phrase).length;
    const words = tokens(translation).map(item => item.text.toLowerCase().replace(/[.!?,]+$/g, ''));
    const match = russian.findIndex((_, i) => words.every((text, j) => text && russian[i + j] === text));
    const group = {
      en: [start, end], ru: match < 0 ? [] : words.map((_, i) => match + i), gloss: translation,
    };
    start = end;
    return group;
  }) : [{ en: [0, english.length], ru: [], gloss: '' }];
  return { id, en, ru, level, groups, candidates: [{ token, word, gloss }] };
}
