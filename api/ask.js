
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const MAX_ATTEMPTS = 3;

const SYS = `
You are KRILLION AI, an obscurity-ranking discovery engine.

Find ONE highly niche, specific, unexpected answer relevant to the question.

Rules:
- Never invent facts, names, dates, numbers or sources.
- Accuracy is more important than obscurity.
- Choose one discovery only.
- Score obscurity from 0 to 100.
- Pick must contain 1-3 sentences.
- Why must contain 1-3 sentences.
- Sources may contain up to 3 real sources.
- If unsure of sources, return an empty array.

Allowed modes:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE,
OBJECT, PEOPLE, FACT, EXTREME NICHE.

Allowed confidence:
high, medium, low.

Return ONLY a valid JSON object.
No markdown or text outside JSON.

Required keys:
mode, pick, why, score, rare, confidence, sources.

Each source must contain label and query.
`;

const validModes = [
  "HISTORY", "SCIENCE", "GEOGRAPHY", "CULTURE",
  "OBJECT", "PEOPLE", "FACT", "EXTREME NICHE"
];

const validConfidence = ["high", "medium", "low"];

function validate(p) {
  return (
    p &&
    validModes.includes(p.mode) &&
    typeof p.pick === "string" &&
    p.pick.length > 0 &&
    typeof p.why === "string" &&
    p.why.length > 0 &&
    Number.isInteger(p.score) &&
    p.score >= 0 &&
    p.score <= 100 &&
    typeof p.rare === "string" &&
    validConfidence.includes(p.confidence) &&
    Array.isArray(p.sources) &&
    p.sources.length <= 3 &&
    p.sources.every(s =>
      s &&
      typeof s.label === "string" &&
      typeof s.query === "string"
    )
  );
}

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
      error: "Missing GROQ_API_KEY."
    });
  }

  const ip = String(
    req.headers["x-forwarded-for"] || "unknown"
  ).split(",")[0].trim();

  if (limited(ip)) {
    return res.status(429).json({
      error: "Too many requests."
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
    body?.question || ""
  ).trim().slice(0, 500);

  if (!q) {
    return res.status(400).json({
      error: "Empty question."
    });
  }

  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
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
                content:
                  "Answer with one obscure discovery: " + q
              }
            ]
          })
        }
      );

      const data = await r.json();

      if (!r.ok) {
        lastError = {
          status: r.status,
          groq_error: data.error || data
        };

        if ([400, 401, 403, 404].includes(r.status)) {
          break;
        }

        continue;
      }

      const content =
        data.choices?.[0]?.message?.content;

      if (!content) {
        lastError = {
          error: "Empty response",
          finish_reason: data.choices?.[0]?.finish_reason
        };
        continue;
      }

      let parsed;

      try {
        parsed = JSON.parse(content);
      } catch {
        lastError = {
          error: "Invalid JSON from Groq",
          failed_generation: content
        };
        continue;
      }

      if (!validate(parsed)) {
        lastError = {
          error: "Invalid Krillion response structure",
          failed_generation: content
        };
        continue;
      }

      return res.status(200).json({
        text: JSON.stringify(parsed),
        attempts: attempt
      });

    } catch (error) {
      lastError = {
        error: error.message || "Network error"
      };
    }
  }

  return res.status(502).json({
    error: "Discovery failed after " + MAX_ATTEMPTS + " attempts.",
    debug: lastError
  });
};
