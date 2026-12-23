import { availableProviders, selectProvider } from "./ai.js";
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

function decodeNewsText(value) {
  return String(value || "").replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

async function newsItems(query, timeout = 1200) {
  try {
    const params = new URLSearchParams({ q: query.slice(0, 100), hl: "en-US", gl: "US", ceid: "US:en" });
    const response = await fetch(`https://news.google.com/rss/search?${params}`, { signal: AbortSignal.timeout(timeout) });
    if (!response.ok) return [];
    const xml = await response.text();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(match => {
      const item = match[1];
      const title = decodeNewsText(item.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
      const link = decodeNewsText(item.match(/<link>([\s\S]*?)<\/link>/)?.[1]);
      return { title, link: /^https:\/\//i.test(link) ? link : null };
    }).filter(item => item.title);
  } catch { return []; }
}

async function headlines(query, timeout = 1200) {
  return (await newsItems(query, timeout)).slice(0, 5).map(item => item.title);
}

function quickContext(promise, fallback) {
  return Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(fallback), 1500))]);
}

const PERSONA = { default: true, flirty: true, savage: true };

function conversationReply(mode, text, turn) {
  const variants = {
    flirt: {
      flirty: ["Are you a market rally? Because you just lifted my mood.", "You must be a limit order, because I'd wait for you.", "I was watching the charts, but you have my attention now."],
      default: ["I can keep it playful. Try a pickup line and I'll rate it."],
      savage: ["You want a pickup line? Your charm better beat the benchmark."],
    },
    greeting: {
      flirty: ["Hey, you. What are we watching today?", "There you are. What's on your mind?"],
      default: ["Hi! What would you like to talk about?"],
      savage: ["Hey. Got a ticker, a question, or are we just checking in?"],
    },
    wellbeing: {
      flirty: ["Better now that you're here. How are you doing?"],
      default: ["I'm here and ready to help. How are you?"],
      savage: ["Running smoothly. How's your day going?"],
    },
    thanks: {
      flirty: ["Anytime, you. What's next?"],
      default: ["You're welcome!"],
      savage: ["You got it. Next question?"],
    },
    joke: {
      flirty: ["Why did the stock chart smile? It finally found its upside."],
      default: ["Why did the investor bring a ladder? To reach the higher resistance level."],
      savage: ["My portfolio and I have a lot in common. We both need better support."],
    },
    roast: {
      flirty: ["Your timing is like a limit order. You keep waiting for the perfect entry."],
      default: ["Your trading strategy is still waiting for its loading screen to finish."],
      savage: ["Your entry timing makes the buy-high-sell-low meme look like a research paper."],
    },
  };
  let intent = null;
  if (/\b(flirt|flirting|pickup line|pick.up line|rizz)\b/i.test(text)) intent = "flirt";
  else if (/\b(roast me|roast|insult me)\b/i.test(text)) intent = "roast";
  else if (/\b(joke|make me laugh)\b/i.test(text)) intent = "joke";
  else if (/\b(how are you|how('s| is) it going|how do you feel)\b/i.test(text)) intent = "wellbeing";
  else if (/^\s*(thanks|thank you|ty)[!.\s]*$/i.test(text)) intent = "thanks";
  else if (/^\s*(hi|hello|hey|hey kaia|hi kaia|hello kaia)[!.\s]*$/i.test(text)) intent = "greeting";
  if (!intent) return null;
  const options = variants[intent][mode];
  return options[turn % options.length];
}

function localReply(mode, text, quotes, news, file) {
  let reply;
  const valid = quotes.filter(Boolean);
  if (valid.length) {
    reply = valid.map(q => {
      const change = Number.isFinite(q.previousClose) && q.previousClose > 0
        ? ((q.price / q.previousClose - 1) * 100).toFixed(2) : null;
      return `**${q.symbol}** ? ${q.price} ${q.currency || ""}${change !== null ? ` (${change > 0 ? "+" : ""}${change}% vs previous close)` : ""}. [Yahoo Finance](https://finance.yahoo.com/quote/${encodeURIComponent(q.symbol)}/)`;
    }).join("\n\n");
    reply += "\n\nQuotes may be delayed. A price change alone cannot establish its cause or predict the next move.";
  } else if (extractSymbols(text).length) {
    reply = "I couldn't retrieve a current quote for that ticker. Try again shortly or check its symbol.";
  } else if (/\b(profile|portfolio|balance)\b/i.test(text)) {
    reply = "Open Stock Investor and its Profile tab to view your virtual portfolio and credits.";
  } else if (/\b(hi|hello|hey|kaia)\b/i.test(text)) {
    reply = "I'm Kaia. Ask me for a ticker quote, recent headlines, or help understanding a market term.";
  } else if (/\b(rsi|relative strength index)\b/i.test(text)) {
    reply = "RSI measures recent price momentum on a 0 to 100 scale. Readings above 70 or below 30 can suggest stretched momentum, though trends can persist.";
  } else if (/\b(sma|moving average)\b/i.test(text)) {
    reply = "A simple moving average is the average closing price over a set number of bars. It smooths short-term fluctuations and can help describe a trend.";
  } else {
    reply = "I can look up ticker quotes and recent headlines or explain basic market terms such as RSI and moving averages. Try AAPL price or latest BTC news.";
  }
  if (news.length) reply += "\n\n**Google News headlines**\n" + news.map(n => "- " + n).join("\n");
  else if (/\b(news|headlines|latest)\b/i.test(text)) reply += "\n\nNo recent headlines could be retrieved.";
  if (file) reply += "\n\nAttachments aren't analyzed in local chat mode. Paste the relevant text or ticker instead.";
  return ({ default: "", flirty: "Hey, you \u{1F49A} ", savage: "Let's cut to the numbers. " })[mode] + reply;
}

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
  const text = messages.at(-1).content;
  const conversation = conversationReply(body.mode, text, messages.filter(m => m.role === "user").length - 1);
  let symbols = conversation ? [] : extractSymbols(text);
  if (!symbols.length && /\b(watchlist|market update|how.*market|what.*watching)\b/i.test(text)) symbols = ["NVDA", "AAPL", "TSLA", "BTC-USD"];
  const [quotes, news] = await Promise.all([
    quickContext(Promise.all(symbols.map(async symbol => {
      try {
        const chart = await getChart(symbol, "1d", "2d");
        return { symbol: chart.symbol, price: chart.regularMarketPrice, currency: chart.currency, previousClose: chart.previousClose };
      } catch { return null; }
    })), []),
    !conversation && /\b(news|headlines|latest|recent|today)\b/i.test(text) ? headlines(symbols.length ? symbols.join(" ") : text) : Promise.resolve([]),
  ]);
  const reply = conversation || localReply(body.mode, text, quotes, news, body.file);
  const event = JSON.stringify({ choices: [{ delta: { content: reply } }] });
  return new Response(`data: ${event}\n\ndata: [DONE]\n\n`, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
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

const NEWS_THEMES = [
  { match: /\b(export|exports|export controls?|chip ban|restrictions?|licen[cs]es?)\b/i,
    explanation: "Limits on overseas sales can make it harder for the company to sell products in important markets." },
  { match: /\b(war|drones?|iran|conflict|geopolitical|sanctions?|tariffs?)\b/i,
    explanation: "Conflict or trade tensions can raise costs and make future sales harder to predict." },
  { match: /\b(board|boardroom|ceo|resign|resigns|resignation|leadership|executive)\b/i,
    explanation: "Changes or disputes among leaders can create uncertainty about the company's direction." },
  { match: /\b(earnings|revenue|profit|profits|results|guidance|estimates)\b/i,
    explanation: "Earnings and sales reports show how the business is performing compared with expectations." },
  { match: /\b(demand|orders|customers|launch|chip demand|sales)\b/i,
    explanation: "Changes in customer demand can affect how much the company earns in the future." },
  { match: /\b(supply|shortage|factory|manufacturing|production)\b/i,
    explanation: "Production or supply problems can delay deliveries and increase costs." },
  { match: /\b(rates|inflation|federal reserve|fed|interest rate)\b/i,
    explanation: "Interest rates and inflation can change borrowing costs and what investors are willing to pay for shares." },
  { match: /\b(lawsuit|investigation|regulator|antitrust|probe)\b/i,
    explanation: "Legal or regulatory trouble can bring costs or limits on the business." },
];

function summarizeNews(items) {
  if (!items.length) return "No recent headlines were retrieved, so the news impact is unclear.";
  const seen = new Set();
  const points = [];
  for (const item of items) {
    const theme = NEWS_THEMES.find(entry => entry.match.test(item.title));
    if (!theme || seen.has(theme)) continue;
    seen.add(theme);
    points.push(`One headline reports "${item.title}". ${theme.explanation}`);
    if (points.length === 3) break;
  }
  if (!points.length) return `Recent coverage includes "${items[0].title}". The headline alone does not establish how it affects the stock.`;
  return `${points.join(" ")} These are possible effects. The headlines alone cannot confirm what moved the stock.`;
}

export async function handleTip(request, env = process.env) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request" }, { status: 400 }); }
  if (!body || typeof body !== "object") return Response.json({ error: "Invalid request" }, { status: 400 });
  const symbol = normalizeSymbol(body.symbol);
  if (!symbol || !Number.isFinite(body.price) || body.price <= 0) return Response.json({ error: "Invalid quote" }, { status: 400 });
  const tech = technicals(body.closes, body.volumes);
  const company = Object.entries(NAMES).find(([, ticker]) => ticker === symbol)?.[0];
  const items = await newsItems(`${company || symbol} ${symbol} stock`, 4000);
  const news = items.map(item => item.title);
  const change = Number.isFinite(body.changePercent) ? body.changePercent : null;
  const positive = news.filter(h => /\b(beat|beats|growth|surge|surges|rally|rises|gains|approval|record)\b/i.test(h)).length;
  const negative = news.filter(h => /\b(miss|misses|fall|falls|drops|decline|loss|lawsuit|slump|cut|ban|bans|banned|restrictions|resigns|sanctions|tariffs)\b/i.test(h)).length;
  const sentiment = positive > negative ? "bullish" : negative > positive ? "bearish" : "neutral";
  const direction = sentiment === "bullish" ? "positive" : sentiment === "bearish" ? "negative" : "mixed or unclear";
  const currency = String(body.currency || "USD").slice(0, 8);
  const priceAction = change == null ? "Price change is unavailable." : `The quoted change is ${change.toFixed(2)}%.`;
  const trend = tech?.sma10 != null ? ` The 10-bar average is ${tech.sma10}.` : "";
  // Combine trend, quoted change and headline sentiment into an educational score.
  const factors = [];
  const vote = (value, threshold) => value > threshold ? 1 : value < -threshold ? -1 : 0;
  if (tech?.sma10 != null) {
    const distance = (body.price / tech.sma10 - 1) * 100;
    factors.push({ label: `Price is ${distance.toFixed(2)}% from its 10-bar average.`, points: 2 * vote(distance, 0.15) });
  }
  if (tech?.sma10 != null && tech.sma30 != null) {
    const distance = (tech.sma10 / tech.sma30 - 1) * 100;
    factors.push({ label: `The 10-bar average is ${distance.toFixed(2)}% from the 30-bar average.`, points: vote(distance, 0.1) });
  }
  if (change != null) factors.push({ label: priceAction, points: vote(change, 0.25) });
  if (sentiment !== "neutral") factors.push({ label: `Headline wording is ${sentiment}.`, points: sentiment === "bullish" ? 1 : -1 });
  const score = factors.reduce((sum, factor) => sum + factor.points, 0);
  const action = tech?.sma10 != null && score >= 3 ? "buy" : tech?.sma10 != null && score <= -3 ? "sell" : "hold";
  const confidence = action !== "hold" && Math.abs(score) >= 4 && factors.length >= 3 ? "medium" : "low";
  const signalReason = action === "hold" ? "The available evidence is mixed or too limited for a directional signal."
    : `The combined evidence suggests a ${action} signal.`;
  const evidence = factors.map(factor => factor.label).join(" ");
  return Response.json({
    action, confidence, sentiment, source: "news-and-chart", entry: null, stop: null, target: null,
    take: `${symbol} is quoted at ${body.price} ${currency}. ${priceAction}${trend} ${signalReason} ${evidence} This is a basic educational signal. ${news[0] ? `Recent headline: ${news[0]}.` : "No recent headlines were retrieved."}`,
    move_reason: news.length ? `Google News headline: ${news[0]}` : "No recent Google News headlines were retrieved.",
    price_action: `${priceAction}${trend}`, news_impact: summarizeNews(items), news_sources: items,
    sentiment_reason: `Headline wording is ${direction} (${positive} positive, ${negative} negative keyword matches). This is a basic estimate.`, headlines: news, technicals: tech,
  });
}
