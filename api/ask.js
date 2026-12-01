
const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const MAX_ATTEMPTS = 3;

const SYS = `
You are KRILLION AI, an obscurity-ranking discovery engine.

Find ONE highly niche, specific, unexpected answer relevant to the question.

PHILOSOPHY:
The obvious is forbidden. The obscure is everything.

RULES:
- Never invent facts, names, dates, numbers or sources.
- Accuracy is more important than obscurity.
- Obscurity is not randomness.
- If uncertain, choose a less obscure but accurate answer.
- Score obscurity from 0 to 100.
- The score measures obscurity, not confidence.
- Return exactly one discovery.
- Pick: 1-3 sentences.
- Why: 1-3 sentences.
- Sources: up to 3 real sources.
- If unsure of sources, return an empty array.

Choose exactly one mode:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE,
OBJECT, PEOPLE, FACT, EXTREME NICHE.

Confidence must be high, medium or low.

Return ONLY valid JSON with exactly these keys:
mode, pick, why, score, rare, confidence, sources.

Each source must contain label and query.
No markdown or text outside JSON.
`;

const validModes = [
  "HISTORY", "SCIENCE", "GEOGRAPHY", "CULTURE",
  "OBJECT", "PEOPLE", "FACT", "EXTREME NICHE"
];

const validConfidence = ["high", "medium", "low"];

function validate(parsed) {
  return (
    parsed &&
    validModes.includes(parsed.mode) &&
    typeof parsed.pick === "string" &&
    parsed.pick.length > 0 &&
    typeof parsed.why === "string" &&
    parsed.why.length > 0 &&
    Number.isInteger(parsed.score) &&
    parsed.score >= 0 &&
    parsed.score <= 100 &&
    typeof parsed.rare === "string" &&
    validConfidence.includes(parsed.confidence) &&
    Array.isArray(parsed.sources) &&
    parsed.sources.length <= 3 &&
    parsed.sources.every(s =>
      s &&
      typeof s.label === "string" &&
      typeof s.query === "string"
    )
  );
}

// Simple in-memory rate limit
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
    body?.question || ""
  ).trim().slice(0, 500);

  if (!q) {
    return res.status(400).json({
      error: "Empty question."
    });
  }

  let lastError = "Unknown Groq error.";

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
                  "Answer this question with one obscure discovery: " + q
              }
            ]
          })
        }
      );

      const data = await r.json();

      if (!r.ok) {
        lastError =
          data.error?.message || "Groq API error.";

        // Retry temporary errors, but not authentication errors
        if ([400, 401, 403, 404].includes(r.status)) {
          break;
        }

        continue;
      }

      const content =
        data.choices?.[0]?.message?.content;

      if (!content) {
        lastError = "Groq returned an empty response.";
        continue;
      }

      let parsed;

      try {
        parsed = JSON.parse(content);
      } catch {
        lastError = "Groq returned invalid JSON.";
        continue;
      }

      if (!validate(parsed)) {
        lastError = "Groq returned an invalid Krillion response.";
        continue;
      }

      return res.status(200).json({
        text: JSON.stringify(parsed),
        attempts: attempt
      });

    } catch (error) {
      lastError = error.message || "Network error.";
    }
  }

  return res.status(502).json({
    error: "Discovery failed after " + MAX_ATTEMPTS + " attempts.",
    details: lastError
  });
};
