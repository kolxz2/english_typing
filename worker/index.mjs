import { AI_LEVELS, AI_SENTENCE_COUNT, AI_TOPICS, makeAiLesson } from "../ai.js";

const difficulty = {
  A1: "very short present-tense sentences with everyday words and at most one essential technical term",
  A2: "short sentences about routine tasks with simple connectors",
  B1: "clear sentences about familiar technical tasks, with basic reasons or results",
  B2: "natural interview sentences that explain a technical decision, problem, or trade-off",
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
    const subject = `${input.topic} (${AI_TOPICS[input.topic][1]})`;
    const shared = `Use ${input.level} English: ${difficulty[input.level]}. Use only common US keyboard characters in English. Start each English sentence with a capital letter and end with punctuation. Each must be at most 160 characters. Provide "en" (the English sentence), "ru" (its natural Russian translation), and "parts" (an array of [English phrase, Russian gloss] pairs; the English phrases joined by single spaces must match "en" exactly, including punctuation).`;
    const prompt = count === 1
      ? `Create one sentence about ${subject}. ${shared} Also include "word" (one useful word copied from the sentence without punctuation) and "gloss" (its contextual Russian translation). Return only one JSON object.`
      : `Create ${count} distinct, standalone sentences about different aspects of ${subject} for technical English typing practice. ${shared} Return only a JSON object with a "sentences" array containing exactly ${count} objects. Do not include drills or vocabulary lists.`;
    try {
      const result = await env.AI.run(env.MODEL, {
        messages: [{
          role: "user",
          content: prompt,
        }],
        max_tokens: count === 1 ? 450 : 1500,
      });
      if (!result?.response?.trim()) return reply(502, { error: "Empty AI response" });
      const data = JSON.parse(result.response.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
      if (count === 1) return reply(200, { lesson: data });
      makeAiLesson({ id: "ai-response", level: input.level, sentences: data.sentences });
      return reply(200, { sentences: data.sentences });
    } catch (error) {
      console.error("Workers AI request failed", error.message);
      return reply(502, { error: "Generation failed. Check model availability and quota." });
    }
  },
};
