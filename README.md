# KRILLION AI on Vercel

1. Put this folder in a GitHub repo (or use the Vercel CLI: `npm i -g vercel`, then `vercel` in this folder).
2. In Vercel: Add New > Project > import the repo. No build settings needed (Framework: Other).
3. Before deploying, open Settings > Environment Variables and add GROQ_API_KEY = your key.
4. Deploy. Optional env var: GROQ_MODEL.

Never commit your key.
