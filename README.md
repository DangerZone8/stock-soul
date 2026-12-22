# StockSoul

StockSoul is a Vite and React market dashboard with a virtual trading simulator, Supabase accounts and data, and Kaia AI chat and market analysis.

## Deploy on Vercel

1. Import this repository into Vercel. The included `vercel.json` selects Vite, installs with `npm ci`, builds with `npm run build`, and enables client-side routes and API functions.
2. In the project’s Environment Variables, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the environments you deploy. These values are available to the browser at build time. The repository’s existing `.env` contains public configuration for its original Supabase project. Override it in Vercel if you use another project.
3. Set at least one AI provider key from the table below. Set it in Vercel for the desired environments and redeploy after changing variables. Existing Supabase Edge Function secrets do not automatically transfer to Vercel.
4. In Supabase Auth, set the site URL to your deployed domain and add the deployed origin and `/reset-password` URL to the allowed redirect URLs. For a new Supabase project, apply the SQL migrations in `supabase/migrations` in order before using accounts and virtual trading. For an existing project, check which migrations have already been applied.
5. Deploy and open `/live`, `/investor`, `/forex`, and `/dream-girl` to check the routes. The investor pages require an account.

Vercel’s [Vite guide](https://vercel.com/docs/frameworks/frontend/vite) and [environment variable guide](https://vercel.com/docs/environment-variables) cover the project settings.

## AI providers

Kaia offers the providers that have a key configured. Chat streams responses and supports images, PDFs and text files up to 2.8 MB. PDF attachments are available with OpenAI, Gemini and Claude. Lovable supports images and text.

| Provider | Required variable | Optional model override |
| --- | --- | --- |
| Lovable AI | `LOVABLE_API_KEY` | `LOVABLE_MODEL` |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` |
| Google Gemini | `GEMINI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` or `GOOGLE_API_KEY` | `GEMINI_MODEL` |
| Anthropic Claude | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` |

Set `AI_DEFAULT_PROVIDER` to `lovable`, `openai`, `gemini` or `anthropic` to choose the initial chat provider. Set `AI_TIP_PROVIDER` to choose the provider used for market analysis. Without these settings, the first configured provider is used. Model availability depends on your provider account. API calls may incur provider charges.

## Market data

Search accepts Yahoo Finance symbols and company names, including supported US and international equities, ETFs, indices, crypto and forex pairs. Examples include `AAPL`, `RELIANCE.NS`, `^GSPC`, `BTC-USD` and `EURUSD=X`. Search results and quote availability depend on Yahoo Finance. Quotes may be delayed or unavailable, and Yahoo’s public endpoints may change or rate-limit requests. The app checks market views every second and requests a new Kaia market analysis every five minutes while the view is open. Frequent polling can increase usage and costs.

The Vercel functions in `api/` serve market data, Kaia chat, analysis and provider availability. Supabase continues to store account and trading data. The older Supabase Edge Functions remain in `supabase/functions` for existing deployments.

## Local development

Use Node.js 22 and npm.

```sh
npm ci
cp .env.example .env.local
# Fill in the Supabase values and at least one AI provider key in .env.local.
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env.local` for the copy step. The Vite development and preview servers also serve the local API routes. `npm run preview` requires a prior build.

```sh
npm run typecheck
npm test
npm run build
```

The server tests use mocked providers. A real AI request requires a configured provider key and may incur charges.
