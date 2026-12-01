// Vercel serverless function: proxies questions to Groq. Key lives in env var GROQ_API_KEY.
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const SYS = `You are KRILLION AI, an obscurity-ranking discovery engine. Philosophy: “The obvious is forbidden. The obscure is everything.”
For the user’s question, internally consider many interpretations and candidate answers, then choose ONE answer that is as niche, specific and unexpected as possible while being genuinely relevant AND factually correct. Never invent facts, names, dates, numbers or sources. Obscurity is not randomness. If you are not confident an obscure detail is true, choose a less obscure answer you are sure of, and say so in "confidence".
Score candidates internally on obscurity, specificity, uniqueness, relevance, verification; report an honest 0-100 score (100 = exceptionally obscure, not proof nobody knows it).
Pick the best-fitting mode: HISTORY, SCIENCE, GEOGRAPHY, CULTURE, OBJECT, PEOPLE, FACT, or EXTREME NICHE.
Reply with ONLY a JSON object, no markdown fences, with keys:
"mode" (string), "pick" (1-3 sentences, the single answer), "why" (1-3 sentences on what makes it obscure), "score" (integer), "rare" (one additional verifiable detail), "confidence" ("high"|"medium"|"low" that the pick is accurate), "sources" (array of up to 3 objects {"label": name of a real, specific publication/archive/database/article you are confident exists, "query": 2-6 word search terms to find it}). Do not output URLs. Be concise, no greetings.`;

// best-effort rate limit (resets when the serverless instance restarts)
const hits = new Map();
function limited(ip) {
  const now = Date.now(), w = 10 * 60 * 1000;
  const arr = (hits.get(ip) || []).filter(t => now - t < w);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 20;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only." });
  const KEY = process.env.GROQ_API_KEY;
  if (!KEY) return res.status(500).json({ error: "Server is missing GROQ_API_KEY." });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Too many requests, slow down." });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const q = String((body && body.question) || "").trim().slice(0, 500);
  if (!q) return res.status(400).json({ error: "Empty question." });
  try {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + KEY },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.7,
        max_tokens: 600,
    response_format: {
  type: "json_schema",
  json_schema: {
    name: "krillion_response",
    strict: true,
    schema: {
      type: "object",
      properties: {
        mode: { type: "string" },
        pick: { type: "string" },
        why: { type: "string" },
        score: { type: "integer" },
        rare: { type: "string" },
        confidence: {
          type: "string",
          enum: ["high", "medium", "low"]
        },
        sources: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              query: { type: "string" }
            },
            required: ["label", "query"],
            additionalProperties: false
          }
        }
      },
      required: [
        "mode",
        "pick",
        "why",
        "score",
        "rare",
        "confidence",
        "sources"
      ],
      additionalProperties: false
    }
  }
},
        messages: [{ role: "system", content: SYS }, { role: "user", content: "QUESTION: " + q }]
      })
    });
  const data = await r.json();

if (!r.ok) {
  return res.status(502).json({
    error: (data.error && data.error.message) || "Groq error."
  });
}

const content = data.choices?.[0]?.message?.content;

if (!content) {
  return res.status(502).json({ error: "Groq returned an empty response." });
}

try {
  const parsed = JSON.parse(content);
  return res.status(200).json({ text: JSON.stringify(parsed) });
} catch {
  return res.status(502).json({
    error: "Groq returned invalid JSON. Please try again."
  });
}
  } catch (e) {
    return res.status(502).json({ error: "Could not reach Groq." });
  }
};
