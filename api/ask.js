
// KRILLION AI — Vercel serverless API

const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const SYS = `
You are KRILLION AI, an obscurity-ranking discovery engine.

PHILOSOPHY:
The obvious is forbidden. The obscure is everything.

Your job is to find ONE highly niche, specific, unexpected answer
that is genuinely relevant to the user's question.

RULES:
- Never invent facts, names, dates, numbers or sources.
- Obscurity is not randomness.
- If uncertain, choose a less obscure but accurate answer.
- Score obscurity from 0 to 100.
- Obscurity score is NOT factual confidence.
- Return exactly one answer.
- Keep answers concise.
- Pick must contain 1-3 sentences.
- Why must contain 1-3 sentences.
- Sources may contain up to 3 real, specific publications,
  archives or databases.
- Never invent sources.

RESPONSE FORMAT:
Return a JSON object with exactly these keys:
mode, pick, why, score, rare, confidence, sources.

mode must be one of:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE,
OBJECT, PEOPLE, FACT, EXTREME NICHE.

confidence must be:
high, medium or low.

sources must be an array of objects containing:
label and query.

Return JSON only. No markdown or extra text.
`;

const schema = {
  type: "object",
  properties: {
    mode: {
      type: "string",
      enum: [
        "HISTORY",
        "SCIENCE",
        "GEOGRAPHY",
        "CULTURE",
        "OBJECT",
        "PEOPLE",
        "FACT",
        "EXTREME NICHE"
      ]
    },
    pick: { type: "string" },
    why: { type: "string" },
    score: {
      type: "integer",
      minimum: 0,
      maximum: 100
    },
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
};

// Basic rate limiting
const hits = new Map();

function limited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;

  const arr = (hits.get(ip) || [])
    .filter(t => now - t < windowMs);

  arr.push(now);
  hits.set(ip, arr);

  return arr.length > 20;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "POST only."
    });
  }

  const KEY = process.env.GROQ_API_KEY;

  if (!KEY) {
    return res.status(500).json({
      error: "Server is missing GROQ_API_KEY."
    });
  }

  const ip = String(
    req.headers["x-forwarded-for"] || "unknown"
  ).split(",")[0].trim();

  if (limited(ip)) {
    return res.status(429).json({
      error: "Too many requests. Slow down."
    });
  }

  let body = req.body;

  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const q = String(
    (body && body.question) || ""
  ).trim().slice(0, 500);

  if (!q) {
    return res.status(400).json({
      error: "Empty question."
    });
  }

  try {
    const r = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + KEY
        },
        body: JSON.stringify({
          model: MODEL,
          temperature: 0.7,
          max_tokens: 1200,

          response_format: {
            type: "json_schema",
            json_schema: {
              name: "krillion_response",
              strict: true,
              schema
            }
          },

          messages: [
            {
              role: "system",
              content: SYS
            },
            {
              role: "user",
              content: "QUESTION: " + q
            }
          ]
        })
      }
    );

    const data = await r.json();

    // Show useful Groq error details
    if (!r.ok) {
      return res.status(502).json({
        error: data.error?.message || "Groq error.",
        groq_details: data.error || null,
        failed_generation:
          data.error?.failed_generation || null,
        type: data.error?.type || null,
        code: data.error?.code || null
      });
    }

    const choice = data.choices?.[0];
    const content = choice?.message?.content;

    if (!content) {
      return res.status(502).json({
        error: "Groq returned an empty response.",
        finish_reason: choice?.finish_reason || null
      });
    }

    let parsed;

    try {
      parsed = JSON.parse(content);
    } catch {
      return res.status(502).json({
        error: "Groq returned invalid JSON.",
        failed_generation: content
      });
    }

    // Validate the response before sending it
    const requiredKeys = [
      "mode",
      "pick",
      "why",
      "score",
      "rare",
      "confidence",
      "sources"
    ];

    const valid =
      requiredKeys.every(key =>
        Object.prototype.hasOwnProperty.call(parsed, key)
      ) &&
      typeof parsed.pick === "string" &&
      typeof parsed.why === "string" &&
      Number.isInteger(parsed.score) &&
      parsed.score >= 0 &&
      parsed.score <= 100 &&
      Array.isArray(parsed.sources);

    if (!valid) {
      return res.status(502).json({
        error: "Groq response did not match Krillion's format.",
        failed_generation: content
      });
    }

    return res.status(200).json({
      text: JSON.stringify(parsed)
    });

  } catch (e) {
    return res.status(502).json({
      error: "Could not reach Groq.",
      details: e.message
    });
  }
};
