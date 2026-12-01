
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

const SYS = `
You are KRILLION AI, an obscurity-ranking discovery engine.

Find ONE highly niche, specific, unexpected answer relevant to the user's question.

PHILOSOPHY:
The obvious is forbidden. The obscure is everything.

RULES:
- Never invent facts, names, dates, numbers or sources.
- Accuracy is more important than obscurity.
- Obscurity is not randomness.
- If uncertain, choose a less obscure but accurate answer.
- Score obscurity from 0 to 100.
- The score measures obscurity, NOT factual confidence.
- Return exactly one discovery.
- Keep answers concise.
- Pick must contain 1-3 sentences.
- Why must contain 1-3 sentences.
- Sources may contain up to 3 real, specific sources.
- If you cannot identify a reliable source, return an empty sources array.

Choose exactly one mode:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE,
OBJECT, PEOPLE, FACT, EXTREME NICHE.

Confidence must be:
high, medium or low.

Return ONLY a valid JSON object.
No markdown. No code fences. No text outside JSON.

Required structure:
{
  "mode": "HISTORY",
  "pick": "The discovery.",
  "why": "Why it is interesting.",
  "score": 95,
  "rare": "What makes it obscure.",
  "confidence": "high",
  "sources": [
    {
      "label": "Source name",
      "query": "Search phrase"
    }
  ]
}
`;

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
            type: "json_object"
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

    if (!r.ok) {
      return res.status(502).json({
        error: data.error?.message || "Groq error.",
        groq_details: data.error || null,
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

    const validModes = [
      "HISTORY",
      "SCIENCE",
      "GEOGRAPHY",
      "CULTURE",
      "OBJECT",
      "PEOPLE",
      "FACT",
      "EXTREME NICHE"
    ];

    const validConfidence = [
      "high",
      "medium",
      "low"
    ];

    const valid =
      parsed &&
      validModes.includes(parsed.mode) &&
      typeof parsed.pick === "string" &&
      typeof parsed.why === "string" &&
      Number.isInteger(parsed.score) &&
      parsed.score >= 0 &&
      parsed.score <= 100 &&
      typeof parsed.rare === "string" &&
      validConfidence.includes(parsed.confidence) &&
      Array.isArray(parsed.sources) &&
      parsed.sources.length <= 3 &&
      parsed.sources.every(source =>
        source &&
        typeof source.label === "string" &&
        typeof source.query === "string"
      );

    if (!valid) {
      return res.status(502).json({
        error: "Groq returned an invalid Krillion response.",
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
