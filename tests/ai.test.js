import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import { AI_HISTORY_LIMIT, AI_TOPICS, AI_LEVELS, makeAiLesson, rememberAiSentences } from '../ai.js';

const old = 'Generally, caching improves performance.';
const fresh = ['We test the form.', 'The hook reads state.', 'Show an error message.'];
const entries = texts => texts.map(en => ({ en, ru: 'Перевод.' }));

async function generate(history, answers, topic = 'React', level = 'B2') {
  const prompts = [];
  const env = {
    SITE_ORIGIN: 'https://example.org', PRACTICE_KEY: 'test',
    AI: { run: async (_, { messages }) => {
      prompts.push(messages[0].content);
      const answer = answers[prompts.length - 1];
      return { response: Array.isArray(answer) ? JSON.stringify({ sentences: entries(answer) }) : answer };
    } },
  };
  const request = new Request('https://example.org/generate', {
    method: 'POST',
    headers: { Origin: env.SITE_ORIGIN, Authorization: 'Bearer test' },
    body: JSON.stringify({ topic, level, count: 3, history }),
  });
  const response = await worker.fetch(request, env);
  return { prompts, status: response.status, data: await response.json() };
}

test('every topic targets mid-level developers regardless of English level', async () => {
  for (const topic of Object.keys(AI_TOPICS)) {
    for (const level of AI_LEVELS) {
      const { prompts } = await generate([], [fresh], topic, level);
      assert.ok(prompts[0].includes(topic));
      assert.match(prompts[0], /mid-level software developer/);
      assert.ok(prompts[0].includes(`Use ${level} English`));
    }
  }
});

test('a saved lesson seeds history across topics and a single repeat triggers regeneration', async () => {
  const saved = { id: 'ai-old', topic: 'System design', level: 'B1', lesson: entries([old])[0] };
  const history = rememberAiSentences(undefined, makeAiLesson(saved));
  const result = await generate(history, [[fresh[0], 'Generally Caching improves performance!', fresh[2]], fresh]);
  assert.equal(result.status, 200);
  assert.equal(result.prompts.length, 2);
  assert.match(result.prompts[0], /React \([^)]+, [^)]+, [^)]+\)/);
  assert.deepEqual(result.data.sentences, entries(fresh));
});

test('repeated responses stop after three attempts without returning a replacement', async () => {
  const result = await generate([old], Array(3).fill([old, fresh[0], fresh[1]]));
  assert.equal(result.status, 409);
  assert.equal(result.prompts.length, 3);
  assert.equal(result.data.sentences, undefined);
});

test('requests without history still retry duplicates within a lesson', async () => {
  const result = await generate(undefined, [[old, old, fresh[0]], fresh]);
  assert.equal(result.status, 200);
  assert.equal(result.prompts.length, 2);
});

test('invalid JSON and incomplete lessons are retried before returning a valid lesson', async () => {
  const result = await generate([], ['{', [old], fresh], 'System design');
  assert.equal(result.status, 200);
  assert.equal(result.prompts.length, 3);
  assert.deepEqual(result.data.sentences, entries(fresh));
});

test('three unusable responses produce a generation error', async () => {
  const result = await generate([], ['', 'invalid', [old]]);
  assert.equal(result.status, 502);
  assert.equal(result.prompts.length, 3);
});

test('history stays bounded and reloading does not evict older sentences', () => {
  const previous = Array.from({ length: AI_HISTORY_LIMIT }, (_, i) => String(i));
  const history = rememberAiSentences(previous, entries(fresh));
  assert.deepEqual(history, [...previous.slice(3), ...fresh]);
  assert.deepEqual(rememberAiSentences(history, entries(fresh)), history);
});
