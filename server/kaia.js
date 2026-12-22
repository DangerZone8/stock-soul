import { availableProviders, selectProvider, callModel } from "./ai.js";
import { getChart, normalizeSymbol } from "./market.js";

const NAMES = {
  apple: "AAPL", google: "GOOGL", alphabet: "GOOGL", microsoft: "MSFT", amazon: "AMZN",
  tesla: "TSLA", nvidia: "NVDA", facebook: "META", netflix: "NFLX", disney: "DIS", paypal: "PYPL",
  coinbase: "COIN", palantir: "PLTR", intel: "INTC", amd: "AMD", bitcoin: "BTC-USD", btc: "BTC-USD",
  ethereum: "ETH-USD", eth: "ETH-USD", solana: "SOL-USD", ripple: "XRP-USD", dogecoin: "DOGE-USD",
  reliance: "RELIANCE.NS", tcs: "TCS.NS", infosys: "INFY.NS", hdfc: "HDFCBANK.NS",
};
const COMMON = new Set(["I", "A", "THE", "AND", "OR", "IS", "IT", "TO", "OF", "IN", "US", "USD", "WHAT", "HOW", "WHY", "FOR", "ON", "ME", "MY", "AI", "BUY", "SELL", "CEO", "NEWS", "ETF", "RSI", "SMA", "IPO", "API"]);

export function extractSymbols(text) {
  const found = new Set();
  const add = value => { const symbol = normalizeSymbol(value); if (symbol) found.add(symbol); };
  for (const match of text.matchAll(/\$([A-Za-z0-9^][A-Za-z0-9.\-=^_:]{0,39})/g)) add(match[1]);
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])([A-Z^][A-Z0-9]*(?:[.\-=][A-Z0-9]+)+)(?=$|[^A-Za-z0-9])/g)) add(match[1]);
  for (const [name, symbol] of Object.entries(NAMES)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(text)) add(symbol);
  }
  for (const match of text.matchAll(/(?<![A-Za-z0-9.\-=^_:])([A-Z][A-Z0-9]{0,5})(?![A-Za-z0-9.\-=^_:])/g)) {
    const token = match[1];
    if (!COMMON.has(token) && (token.length > 1 || new RegExp(`\\$${token}\\b`).test(text))) add(NAMES[token.toLowerCase()] || token);
  }
  return [...found].slice(0, 5);
}

async function headlines(query) {
  try {
    const params = new URLSearchParams({ q: query.slice(0, 100), hl: "en-US", gl: "US", ceid: "US:en" });
    const response = await fetch(`https://news.google.com/rss/search?${params}`, { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return [];
    const xml = await response.text();
    return [...xml.matchAll(/<item>[\s\S]*?<title>([\s\S]*?)<\/title>/g)].slice(0, 5)
      .map(m => m[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim());
  } catch { return []; }
}

function quickContext(promise, fallback) {
  return Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(fallback), 1500))]);
}

const PERSONA = {
  default: "Be warm, professional, concise, and helpful.",
  flirty: "Be playful, affectionate and supportive, keeping the conversation respectful and appropriate. If asked for a romantic commitment, politely say you are loyal to Rudra.",
  savage: "Be witty and direct with light, playful banter. Avoid personal abuse.",
};

export function handleProviders(request, env = process.env) {
  if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
  return Response.json({ providers: availableProviders(env), defaultProvider: selectProvider("auto", env) });
}

export async function handleChat(request, env = process.env) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || !Object.hasOwn(PERSONA, body.mode) || !Array.isArray(body.messages)) {
    return Response.json({ error: "Invalid mode or messages" }, { status: 400 });
  }
  const messages = body.messages.filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
    .slice(-20).map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (messages[0]?.role === "assistant") messages.shift();
  if (!messages.length || messages.at(-1).role !== "user") return Response.json({ error: "A user message is required" }, { status: 400 });
  const provider = selectProvider(body.provider || "auto", env);
  if (!provider) return Response.json({ error: "No configured AI provider is available" }, { status: 503 });
  const text = messages.at(-1).content;
  let symbols = extractSymbols(text);
  if (!symbols.length && /\b(watchlist|market update|how.*market|what.*watching)\b/i.test(text)) symbols = ["NVDA", "AAPL", "TSLA", "BTC-USD"];
  const [quotes, news] = await Promise.all([
    quickContext(Promise.all(symbols.map(async symbol => {
      try {
        const chart = await getChart(symbol, "1d", "2d");
        return { symbol: chart.symbol, price: chart.regularMarketPrice, currency: chart.currency, previousClose: chart.previousClose, time: chart.regularMarketTime };
      } catch { return null; }
    })), []),
    /\b(news|headlines|latest|recent|today)\b/i.test(text) ? headlines(text) : Promise.resolve([]),
  ]);
  const system = [
    `You are Kaia, the AI trading companion in Stock Empire, created for Rudra Shailendra. ${PERSONA[body.mode]}`,
    `Current date: ${new Date().toISOString().slice(0, 10)}.`,
    "Use only the supplied market data for current prices. If data is unavailable, say so. Prices can be delayed. Cite the Yahoo Finance quote page for a ticker when relevant. Do not claim to browse or know current events without supplied sources. Explain uncertainty and risks. This app includes a virtual trading simulator. Provide educational analysis and avoid personalized investment instructions.",
    "When sufficient data is available, a short Kaia's Call may summarize the evidence as strong buy, buy, hold, sell, or strong sell. Explain the reasoning and limitations. For profile or portfolio navigation, direct users to Stock Investor and its Profile tab.",
    body.context === "investor" ? "The user is in the virtual trading simulator. Call balances credits." : "",
    quotes.some(Boolean) ? `Market data: ${JSON.stringify(quotes.filter(Boolean))}` : "No current market data was retrieved.",
    news.length ? `Recent headlines: ${JSON.stringify(news)}` : "",
    typeof body.portfolio === "string" ? `User-provided portfolio context: ${body.portfolio.slice(0, 2000)}` : "",
  ].filter(Boolean).join("\n\n");
  try {
    const stream = await callModel({ provider, system, messages, file: body.file, stream: true, env });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI is unavailable";
    return Response.json({ error: message }, { status: message.includes("rate limit") || message.includes("quota") ? 429 : 502 });
  }
}

function technicals(closes, volumes) {
  const values = Array.isArray(closes) ? closes.filter(x => Number.isFinite(x) && x > 0).slice(-600) : [];
  if (values.length < 5) return null;
  const mean = n => values.length >= n ? +(values.slice(-n).reduce((a, b) => a + b, 0) / n).toFixed(4) : null;
  const last = values.at(-1), first = values[0];
  let rsi = null;
  if (values.length >= 15) {
    let gain = 0, loss = 0;
    const window = values.slice(-15);
    for (let i = 1; i < window.length; i++) {
      const change = window[i] - window[i - 1];
      if (change > 0) gain += change; else loss -= change;
    }
    rsi = loss === 0 ? (gain === 0 ? 50 : 100) : +(100 - 100 / (1 + gain / loss)).toFixed(1);
  }
  const validVolumes = Array.isArray(volumes) ? volumes.filter(v => Number.isFinite(v) && v > 0) : [];
  return { last, high: Math.max(...values), low: Math.min(...values), sma10: mean(10), sma30: mean(30), sma50: mean(50), rsi,
    changePct: +((last / first - 1) * 100).toFixed(2), averageVolume: validVolumes.length ? +(validVolumes.reduce((a, b) => a + b, 0) / validVolumes.length).toFixed(2) : null };
}

export async function handleTip(request, env = process.env) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object") return Response.json({ error: "Invalid request" }, { status: 400 });
  const symbol = normalizeSymbol(body.symbol);
  if (!symbol || !Number.isFinite(body.price) || body.price <= 0) return Response.json({ error: "Invalid quote" }, { status: 400 });
  const tech = technicals(body.closes, body.volumes);
  const fallback = (reason = "No AI provider is configured.") => {
    const change = Number.isFinite(body.changePercent) ? ` The quoted change is ${body.changePercent.toFixed(2)}%.` : "";
    const trend = tech?.sma10 != null ? ` The 10-bar average is ${tech.sma10}.` : "";
    return Response.json({ action: "hold", confidence: "low", sentiment: "neutral", entry: null, stop: null, target: null,
      move_reason: `${reason} This summary uses the supplied chart.`,
      take: `${symbol} is quoted at ${body.price}.${change}${trend} There is insufficient evidence for a directional call.`,
      price_action: `${change}${trend}`.trim() || "Insufficient chart data.", news_impact: "News impact could not be assessed.",
      sentiment_reason: "Neutral until more evidence is available.", headlines: [], technicals: tech });
  };
  const provider = selectProvider("auto", env, true);
  if (!provider) return fallback();
  const news = await headlines(`${symbol} stock`);
  const system = "You are Kaia, an educational market analyst. Use only supplied data. Explain the decision using price change, chart indicators and relevant headlines. Distinguish observed facts from inferred sentiment. State when news or evidence is missing. Avoid personalized investment advice. Return a JSON object with action (strong_buy, buy, hold, sell, or strong_sell), confidence (high, medium, or low), sentiment (bullish, neutral, or bearish), entry, stop, target (numbers or null), move_reason, take, price_action, news_impact, and sentiment_reason (strings). Use null for unsupported price levels.";
  const messages = [{ role: "user", content: JSON.stringify({ symbol, price: body.price, currency: String(body.currency || "USD").slice(0, 8), changePercent: body.changePercent, technicals: tech, headlines: news }) }];
  try {
    const result = await callModel({ provider, system, messages, env });
    const json = JSON.parse(result.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    if (!["strong_buy", "buy", "hold", "sell", "strong_sell"].includes(json.action)) throw new Error("Invalid AI response");
    return Response.json({ action: json.action, confidence: ["high", "medium", "low"].includes(json.confidence) ? json.confidence : "low",
      sentiment: ["bullish", "neutral", "bearish"].includes(json.sentiment) ? json.sentiment : "neutral",
      entry: Number.isFinite(json.entry) ? json.entry : null, stop: Number.isFinite(json.stop) ? json.stop : null,
      target: Number.isFinite(json.target) ? json.target : null, move_reason: String(json.move_reason || "").slice(0, 600),
      take: String(json.take || "").slice(0, 1000), price_action: String(json.price_action || "").slice(0, 600),
      news_impact: String(json.news_impact || (news.length ? "No news interpretation returned." : "No recent headlines retrieved.")).slice(0, 600),
      sentiment_reason: String(json.sentiment_reason || "").slice(0, 600), headlines: news, technicals: tech });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI analysis is unavailable.";
    return fallback(message.startsWith("AI rate limit") || message.startsWith("OpenAI API quota") ? message : "AI analysis is unavailable.");
  }
}
