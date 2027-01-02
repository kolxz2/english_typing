import { AI_LEVELS, AI_SENTENCE_COUNT, AI_TOPICS, AI_HISTORY_LIMIT, makeAiLesson, DuplicateSentenceError } from "../ai.js";

function chooseAspects(topic, count) {
  const aspects = AI_TOPICS[topic][1].split(/, (?:and )?/);
  return Array.from({ length: count }, () => aspects.splice(Math.floor(Math.random() * aspects.length), 1)[0]);
}

const technicalLevel = "Write for a mid-level software developer who independently owns a feature or service. In each sentence, connect a specific action or decision to a concrete problem, constraint, or outcome. Avoid textbook definitions, generic claims, and company-wide strategy. Adjust only the wording and grammar to the English level, keeping the engineering task at mid-level.";

const difficulty = {
  A1: "very short present-tense sentences with everyday words and at most one essential technical term",
  A2: "short sentences about routine tasks with simple connectors",
  B1: "clear sentences about familiar technical tasks, with basic reasons or results",
  B2: "12 to 20 words per sentence. Explain a concrete change and why it was needed. Use active verbs and specific technical details. Avoid generic openings like Generally, Initially or Often",
  C1: "precise interview sentences with varied clause structures and nuanced technical vocabulary",
  C2: "idiomatic, nuanced interview sentences with precise technical language and natural complex syntax",
};

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET") {
      return Response.json({ ready: Boolean(env.SITE_ORIGIN && env.PRACTICE_KEY) });
    }
    if (path !== "/generate") {
      return new Response(null, { status: 404 });
    }
    if (!env.SITE_ORIGIN || !env.PRACTICE_KEY) {
      return new Response(null, { status: 503 });
    }
    if (request.headers.get("Origin") !== env.SITE_ORIGIN) {
      return new Response(null, { status: 403 });
    }
    const headers = {
      "Access-Control-Allow-Origin": env.SITE_ORIGIN,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Cache-Control": "no-store",
    };
    const reply = (status, data) => Response.json(data, { status, headers });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return reply(405, { error: "Use POST" });
    if (request.headers.get("Authorization") !== "Bearer " + env.PRACTICE_KEY) {
      return reply(401, { error: "Invalid practice key" });
    }

    const input = await request.json().catch(() => null);
    if (typeof input?.topic !== "string" || !Object.hasOwn(AI_TOPICS, input.topic)) {
      return reply(400, { topics: Object.keys(AI_TOPICS) });
    }
    if (!AI_LEVELS.includes(input.level)) return reply(400, { error: "Invalid level" });
    const count = input.count ?? 1;
    if (count !== 1 && count !== AI_SENTENCE_COUNT) return reply(400, { error: "Invalid sentence count" });
    const history = input.history ?? [];
    if (!Array.isArray(history) || history.length > AI_HISTORY_LIMIT ||
        history.some(text => typeof text !== "string" || text.length > 160)) {
      return reply(400, { error: "Invalid sentence history" });
    }
    const shared = `${technicalLevel} Use ${input.level} English: ${difficulty[input.level]}. Use only common US keyboard characters in English. Start each English sentence with a capital letter and end with punctuation. Each must be at most 24 words and 160 characters. Provide "en" (the English sentence), "ru" (its natural Russian translation), and "parts" (an array of [English phrase, Russian gloss] pairs; the English phrases joined by single spaces must match "en" exactly, including punctuation).`;
    const makePrompt = subject => count === 1
      ? `Create one sentence about ${subject}. ${shared} Also include "word" (one useful word copied from the sentence without punctuation) and "gloss" (its contextual Russian translation). Return only one JSON object.`
      : `Create ${count} distinct, standalone sentences about ${subject} for technical English typing practice. Use one listed aspect per sentence in order. Describe concrete situations specific to this topic, with varied openings. ${shared} Return only a JSON object with a "sentences" array containing exactly ${count} objects. Do not include drills or vocabulary lists.`;
    const example = input.level === "B2" && count === 3
      ? ' Match the length and structure of this example object, using new content for each requested aspect: {"en":"We split the upload into smaller chunks because large files kept timing out.","ru":"Мы разбили загрузку на части поменьше, потому что при передаче больших файлов постоянно истекало время ожидания.","parts":[["We split","Мы разбили"],["the upload","загрузку"],["into smaller chunks","на части поменьше"],["because large files","потому что большие файлы"],["kept timing out.","постоянно превышали время ожидания."]]}'
      : "";
    let repeated = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const aspects = chooseAspects(input.topic, count);
        const prompt = makePrompt(`${input.topic} (${aspects.join(", ")})`) + example;
        const result = await env.AI.run(env.MODEL, {
          messages: [{ role: "user", content: prompt }],
          max_tokens: count === 1 ? 450 : 1500,
        });
        try {
          const raw = result?.response;
          if (!raw) continue;
          const data = typeof raw === "string"
            ? JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""))
            : raw;
          if (count === 1) return reply(200, { lesson: data });
          makeAiLesson({ id: "ai-response", level: input.level, sentences: data?.sentences }, history);
          return reply(200, { sentences: data.sentences });
        } catch (error) {
          if (error instanceof DuplicateSentenceError) repeated = true;
        }
      }
      return repeated ? reply(409, { error: "Repeated sentences" })
        : reply(502, { error: "Invalid AI response" });
    } catch (error) {
      console.error("Workers AI request failed", error.message);
      return reply(502, { error: "Generation failed. Check model availability and quota." });
    }
  },
};
