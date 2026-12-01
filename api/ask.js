
// KRILLION AI — Vercel serverless API
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const SYS = `You are KRILLION AI, an obscurity-ranking discovery engine.

Philosophy: The obvious is forbidden. The obscure is everything.

Choose ONE highly niche, specific, unexpected answer that is genuinely relevant and factually correct.

Never invent facts, names, dates, numbers or sources.
Obscurity is not randomness.
If uncertain, choose a less obscure but accurate answer.

Score obscurity from 0 to 100. This is not a measure of factual certainty.

Choose exactly one mode:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE, OBJECT, PEOPLE, FACT, EXTREME NICHE.

Return concise answers.
The pick must contain 1-3 sentences.
The why must contain 1-3 sentences.
Sources must contain up to 3 real, specific publications, archives or databases.
Never invent sources.

Return only the JSON object required by the response schema.`;

const schema = {
  type: "object",
  properties: {
    mode: {
      type: "string",
      enum: [
        "HISTORY", "SCIENCE", "GEOGRAPHY", "CULTURE",
        "OBJECT", "PEOPLE", "FACT", "EXTREME NICHE"
      ]
    },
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
    "mode", "pick", "why", "score",
    "rare", "confidence", "sources"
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
    return res.status(405).json({ error: "POST only." });
  }

  const KEY = process.env.GROQ_API_KEY;

  if (!KEY) {
    return res.status(500).json({
      error: "Server is missing GROQ_API_KEY."
    });
  }

  const ip = String(
    req.headers["x-forwarded-for"] || ""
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
            { role: "system", content: SYS },
            {
              role: "user",
              content: "QUESTION: " + q
            }
          ]
        })
      }
    );

    const data = await r.json();

if (!r.ok) {
  return res.status(502).json({
    error: data.error?.message || "Groq error.",
    groq_details: data.error || null,
    failed_generation:
      data.error?.failed_generation || null
  });
}
        debug: {
          type: data.error?.type || null,
          code: data.error?.code || null,
          failed_generation:
            data.error?.failed_generation || null
        }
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

    return res.status(200).json({
      text: JSON.stringify(parsed)
    });

  } catch (e) {
    return res.status(502).json({
      error: "Could not reach Groq."
    });
  }
};
