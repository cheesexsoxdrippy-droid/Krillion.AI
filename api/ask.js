const MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const MAX_ATTEMPTS = 3;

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
- The score measures obscurity, NOT confidence.
- Return exactly one discovery.
- Pick: 1-3 sentences.
- Why: 1-3 sentences.
- Sources: up to 3 real, specific sources.
- If unsure about sources, say so.

Choose exactly one mode:
HISTORY, SCIENCE, GEOGRAPHY, CULTURE,
OBJECT, PEOPLE, FACT, EXTREME NICHE.

Confidence must be high, medium or low.

Format your answer clearly in plain text.
`;

// Basic in-memory rate limiting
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
            temperature: 0.5,
            max_tokens: 1200,
            messages: [
              {
                role: "system",
                content: SYS
              },
              {
                role: "user",
                content:
                  "Find one obscure discovery for this question: " + q
              }
            ]
          })
        }
      );

      const data = await r.json();

      if (!r.ok) {
        lastError = {
          status: r.status,
          details: data.error || data
        };

        // These errors will not be fixed by retrying
        if ([400, 401, 403, 404].includes(r.status)) {
          break;
        }

        continue;
      }

      const content =
        data.choices?.[0]?.message?.content;

      if (!content) {
        lastError = {
          error: "Groq returned an empty response.",
          finish_reason:
            data.choices?.[0]?.finish_reason || null
        };
        continue;
      }

      return res.status(200).json({
        text: content.trim(),
        attempts: attempt
      });

    } catch (error) {
      lastError = {
        error: error.message || "Network error."
      };
    }
  }

  return res.status(502).json({
    error: "Discovery failed after " + MAX_ATTEMPTS + " attempts.",
    debug: lastError
  });
};
