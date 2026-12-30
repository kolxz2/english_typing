import test from 'node:test';
import assert from 'node:assert/strict';
import { newState, beginNext, insertCharacter, backspace, activeToken,
  SENTENCE_REPEATS, restoreState, accuracy, wpm, addElapsed } from '../engine.js';

const sentence = { id: '1', en: "We haven't decided yet.", ru: 'Мы ещё не решили.', level: 'B1' };
const corpus = [sentence, { ...sentence, id: '2', level: 'B2' }, { ...sentence, id: '3' }];
function setup() { const state = newState(); beginNext(state, [sentence]); return state; }
function type(state, text) { for (const char of text) insertCharacter(state, sentence, char); }

test('starts with a sentence and completes only after five full repetitions', () => {
  const state = setup();
  assert.equal(SENTENCE_REPEATS, 5);
  assert.equal(state.current.stage, 'sentence');
  for (let i = 0; i < 5; i++) {
    type(state, sentence.en.slice(0, -1));
    assert.equal(state.current.sentenceRepeats, i);
    assert.equal(state.completed, 0);
    type(state, '.');
    assert.equal(state.current.sentenceRepeats, i + 1);
    assert.equal(state.current.text, i < 4 ? '' : sentence.en);
  }
  assert.equal(state.current.stage, 'done');
  insertCharacter(state, sentence, '.');
  assert.equal(state.completed, 1);
});

test('rejects mistakes, counts them, allows backspace, and accepts curly apostrophe', () => {
  const state = setup();
  assert.equal(insertCharacter(state, sentence, 'Ц').cyrillic, true);
  assert.equal(insertCharacter(state, sentence, 'w').accepted, false);
  type(state, 'We haven’t decided ye'); backspace(state); type(state, 'et.');
  assert.equal(state.current.sentenceRepeats, 1);
  assert.ok(accuracy(state.current.metrics) < 100);
});

test('sentence repetitions and partial text survive reload and reset when advancing', () => {
  const state = setup();
  for (let i = 0; i < 4; i++) type(state, sentence.en);
  type(state, 'We ');
  const restored = restoreState(JSON.stringify(state), corpus);
  assert.deepEqual(restored, state);
  type(restored, sentence.en.slice(3));
  assert.equal(restored.current.stage, 'done');
  assert.equal(restored.completed, 1);
  assert.equal(restored.current.metrics.correct, SENTENCE_REPEATS * sentence.en.length);
  beginNext(restored, corpus);
  assert.equal(restored.current.sentenceRepeats, 0);
});

test('migrates the warm-up and keeps existing completed sentences and aggregate statistics', () => {
  const state = setup();
  state.completed = 4;
  state.totals = { attempts: 100, correct: 95, elapsedMs: 25000 };
  Object.assign(state.current, { stage: 'word', repeats: 7, text: 'de' });
  const migrated = restoreState(JSON.stringify(state), corpus);
  assert.equal(migrated.current.stage, 'sentence');
  assert.equal(migrated.current.text, '');
  assert.equal(migrated.completed, 4);
  assert.deepEqual(migrated.totals, state.totals);
  Object.assign(state.current, { stage: 'done', sentenceRepeats: 3, text: sentence.en });
  assert.equal(restoreState(JSON.stringify(state), corpus).current.stage, 'done');
  delete state.current.sentenceRepeats;
  assert.equal(restoreState(JSON.stringify(state), corpus).current.sentenceRepeats, 1);
});

test('word boundaries retain preceding word until space is entered', () => {
  assert.equal(activeToken(sentence, 0), 0); assert.equal(activeToken(sentence, 2), 0);
  assert.equal(activeToken(sentence, 3), 1); assert.equal(activeToken(sentence, 9), 1);
  assert.equal(activeToken(sentence, 10), 1); assert.equal(activeToken(sentence, 11), 2);
});

test('queue exhausts each level before repeating; no adjacent cycle repeat', () => {
  const state = newState(), seen = [];
  for (let i = 0; i < 3; i++) seen.push(beginNext(state, corpus, () => .5).id);
  assert.equal(new Set(seen).size, 3);
  assert.notEqual(beginNext(state, corpus, () => .5).id, seen[2]);
  state.level = 'B2'; state.queue = [];
  assert.equal(beginNext(state, corpus).level, 'B2');
});

test('rejects damaged storage', () => {
  const state = setup();
  state.current.text = 'wrong';
  assert.equal(restoreState(JSON.stringify(state), corpus), null);
  assert.equal(restoreState('{broken', corpus), null);
  state.current.text = '';
  state.current.sentenceRepeats = 5;
  assert.equal(restoreState(JSON.stringify(state), corpus), null);
});

test('metrics use net typed characters and track time for the active sentence', () => {
  const state = setup();
  type(state, 'We '); addElapsed(state, 6000);
  assert.equal(wpm(state.current.metrics, state.current.text.length), 6);
  assert.equal(accuracy(state.current.metrics), 100);
  backspace(state); assert.equal(wpm(state.current.metrics, state.current.text.length), 4);
  assert.equal(state.totals.elapsedMs, 6000);
});
