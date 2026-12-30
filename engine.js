export const VERSION = 1;
export const SENTENCE_REPEATS = 5;
export const normalize = text => text.replace(/[’‘]/g, "'");
export const emptyMetrics = () => ({ attempts: 0, correct: 0, elapsedMs: 0 });
export const tokens = text => [...text.matchAll(/\S+/gu)].map(m => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function newState() {
  return { version: VERSION, level: 'all', theme: 'light', keyboard: true,
    queue: [], cycle: 0, current: null, completed: 0, totals: emptyMetrics() };
}

export function beginSentence(state, sentence) {
  state.current = { id: sentence.id, stage: 'sentence', sentenceRepeats: 0, text: '', metrics: emptyMetrics() };
  return sentence;
}

export function beginNext(state, corpus, random = Math.random) {
  const eligible = corpus.filter(s => state.level === 'all' || s.level === state.level);
  if (!eligible.length) throw new Error('No sentences for this level');
  const previous = state.current?.id;
  if (!state.queue.length) {
    state.queue = shuffle(eligible.map(s => s.id), random);
    if (state.queue.length > 1 && state.queue[0] === previous) state.queue.push(state.queue.shift());
    state.cycle++;
  }
  const nextId = state.queue.shift();
  const sentence = corpus.find(s => s.id === nextId);
  if (!sentence) throw new Error('Unknown sentence');
  return beginSentence(state, sentence);
}

export function activeToken(sentence, position) {
  const list = tokens(sentence.en);
  return Math.max(0, list.findIndex((t, i) => position < (list[i + 1]?.start ?? Infinity)));
}

// Wrong characters are attempts, but never become part of the accepted text.
export function insertCharacter(state, sentence, character) {
  const current = state.current;
  if (current.stage === 'done' || [...character].length !== 1) return { ignored: true };
  const { metrics } = current;
  metrics.attempts++; state.totals.attempts++;
  const expected = sentence.en[current.text.length];
  if (normalize(character) !== normalize(expected)) {
    return { accepted: false, cyrillic: /[а-яё]/iu.test(character) };
  }
  current.text += expected;
  metrics.correct++; state.totals.correct++;
  if (current.text === sentence.en) {
    current.sentenceRepeats++;
    if (current.sentenceRepeats < SENTENCE_REPEATS) {
      current.text = '';
      return { accepted: true, repeated: true, complete: false };
    }
    current.stage = 'done';
    state.completed++;
  }
  return { accepted: true, complete: current.stage === 'done' };
}

export function backspace(state) {
  if (state.current.stage !== 'done') state.current.text = state.current.text.slice(0, -1);
}

export function addElapsed(state, ms) {
  if (!state.current || state.current.stage === 'done') return;
  state.current.metrics.elapsedMs += ms;
  state.totals.elapsedMs += ms;
}

export function accuracy(metrics) {
  return metrics.attempts ? Math.round(metrics.correct / metrics.attempts * 100) : null;
}

export function wpm(metrics, netCharacters) {
  return metrics.elapsedMs > 0 && metrics.attempts > 0
    ? Math.round(netCharacters / 5 / (metrics.elapsedMs / 60000)) : null;
}

const finiteCount = x => Number.isFinite(x) && x >= 0;
function validMetrics(m) {
  return m && ['attempts', 'correct', 'elapsedMs'].every(k => finiteCount(m[k])) && m.correct <= m.attempts;
}

export function restoreState(raw, corpus, generated = []) {
  try {
    const s = JSON.parse(raw);
    if (!s || s.version !== VERSION || !['all', 'B1', 'B2'].includes(s.level) ||
        !['light', 'dark'].includes(s.theme) || typeof s.keyboard !== 'boolean' ||
        ![s.completed, s.cycle].every(finiteCount) || !validMetrics(s.totals)) return null;
    const eligible = corpus.filter(x => s.level === 'all' || x.level === s.level);
    const valid = new Set(eligible.map(x => x.id));
    if (!Array.isArray(s.queue) || s.queue.some(id => !valid.has(id)) || new Set(s.queue).size !== s.queue.length) return null;
    const c = s.current;
    const sentence = [...eligible, ...generated].find(x => x.id === c?.id);
    if (!sentence || s.queue.includes(c.id) || !['word', 'sentence', 'done'].includes(c.stage) ||
        !validMetrics(c.metrics) || typeof c.text !== 'string') return null;
    // Resume an old warm-up at the start of its sentence and keep previously finished sentences finished.
    if (c.stage === 'word') beginSentence(s, sentence);
    else {
      const repeats = c.sentenceRepeats ?? (c.stage === 'done' ? 1 : 0);
      if (!Number.isInteger(repeats) || repeats < 0 || repeats > SENTENCE_REPEATS ||
          !sentence.en.startsWith(c.text) ||
          (c.stage === 'done' ? repeats < 1 || c.text !== sentence.en :
            repeats === SENTENCE_REPEATS || c.text === sentence.en)) return null;
      s.current = { id: c.id, stage: c.stage, sentenceRepeats: repeats, text: c.text, metrics: c.metrics };
    }
    delete s.wordStats;
    delete s.repetitions;
    delete s.drillTotals;
    return s;
  } catch { return null; }
}
