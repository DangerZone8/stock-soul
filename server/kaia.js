import { availableProviders, selectProvider } from "./ai.js";
import { getChart, getInstrumentChart, normalizeSymbol, searchMarket, FIAT_CURRENCIES } from "./market.js";

const NAMES = {
  apple: "AAPL", google: "GOOGL", alphabet: "GOOGL", microsoft: "MSFT", amazon: "AMZN",
  tesla: "TSLA", nvidia: "NVDA", facebook: "META", netflix: "NFLX", disney: "DIS", paypal: "PYPL",
  coinbase: "COIN", palantir: "PLTR", intel: "INTC", amd: "AMD", bitcoin: "BTC-USD", btc: "BTC-USD",
  ethereum: "ETH-USD", eth: "ETH-USD", solana: "SOL-USD", ripple: "XRP-USD", dogecoin: "DOGE-USD",
  reliance: "RELIANCE.NS", tcs: "TCS.NS", infosys: "INFY.NS", hdfc: "HDFCBANK.NS",
};
const COMMON = new Set(["I", "A", "THE", "AND", "OR", "IS", "IT", "TO", "OF", "IN", "US", "USD", "WHAT", "HOW", "WHY", "FOR", "ON", "ME", "MY", "AI", "BUY", "SELL", "CEO", "NEWS", "ETF", "RSI", "SMA", "IPO", "API"]);
const FIAT = FIAT_CURRENCIES;
const CURRENCY_NAMES = { euro: "EUR", dollar: "USD", "us dollar": "USD", yen: "JPY", pound: "GBP", sterling: "GBP", rupee: "INR", franc: "CHF", yuan: "CNY", "canadian dollar": "CAD", "australian dollar": "AUD" };

function pairSymbol(base, quote) {
  base = base.toUpperCase(); quote = quote.toUpperCase();
  if (base === quote) return null;
  if (FIAT.has(base) && FIAT.has(quote)) return `${base}${quote}=X`;
  return `${base}-${quote}`;
}

function normalizePairs(text) {
  const codes = [...FIAT].join("|");
  const fiatPair = new RegExp(`\\b(${codes})\\s*(?:/|:|\\bto\\b|\\bvs\\b|\\bin\\b|\\s+)\\s*(${codes})\\b|\\b(${codes})(${codes})\\b(?![=.-])`, "gi");
  let result = text.replace(fiatPair, (_, a, b, c, d) => pairSymbol(a || c, b || d) || _);
  result = result.replace(/\b([A-Z0-9]{2,10})\s*\/\s*([A-Z0-9]{2,10})\b/gi, (_, a, b) => pairSymbol(a, b) || _);
  const names = Object.keys(CURRENCY_NAMES).sort((a, b) => b.length - a.length).join("|");
  const named = new RegExp(`\\b(${names})\\s+(?:(?:to|vs|against)\\s+)?(${names})\\b`, "gi");
  return result.replace(named, (_, a, b) => pairSymbol(CURRENCY_NAMES[a.toLowerCase()], CURRENCY_NAMES[b.toLowerCase()]) || _);
}

export function extractSymbols(text) {
  text = normalizePairs(text);
  const found = new Set();
  const add = value => { const symbol = normalizeSymbol(value); if (symbol) found.add(symbol); };
  for (const match of text.matchAll(/\$([A-Za-z0-9^][A-Za-z0-9.\-=^_:]{0,39})/g)) add(match[1]);
  for (const match of text.matchAll(/(?:^|[^A-Za-z0-9])([A-Z^][A-Z0-9]*(?:[.\-=][A-Z0-9]+)+)(?=$|[^A-Za-z0-9])/g)) add(match[1]);
  const nameText = text.replace(/\b[A-Z0-9]+(?:[.\-=][A-Z0-9]+)+\b/g, " ");
  for (const [name, symbol] of Object.entries(NAMES)) {
    if (new RegExp(`\\b${name}\\b`, "i").test(nameText)) add(symbol);
  }
  for (const match of text.matchAll(/(?<![A-Za-z0-9.\-=^_:])([A-Z][A-Z0-9]{0,5})(?![A-Za-z0-9.\-=^_:])/g)) {
    const token = match[1];
    if (NAMES[token.toLowerCase()]) { add(NAMES[token.toLowerCase()]); continue; }
    if (!COMMON.has(token) && (token.length > 1 || new RegExp(`\\$${token}\\b`).test(text))) add(NAMES[token.toLowerCase()] || token);
  }
  return [...found].slice(0, 5);
}

async function resolveInstrument(text) {
  // Search names that are absent from the small alias list.
  const cleaned = text.toLowerCase().replace(/[?!,;:]/g, " ")
    .replace(/\b(please|kaia|tell|me|about|what|is|are|why|how|does|did|the|a|an|of|for|explain|detailed|detail|details|movement|moving|move|price|prices|stock|stocks|share|shares|crypto|cryptocurrency|forex|currency|pair|today|now|latest|news|up|down|trading|trades|analysis|outlook|bullish|bearish|buy|sell|hold|show|give|current|in|its|it|going|on|happening|with|and|simply|more|risk|risks|that|this|again|next|watch|compare)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 60 || cleaned.split(" ").length > 5) return [];
  try {
    const results = await searchMarket(cleaned, 1500);
    const normalized = cleaned.replace(/[^a-z0-9]/g, "");
    const exact = results.find(item => item.symbol.toLowerCase() === cleaned || item.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized);
    const matching = exact || results.find(item => item.type === "CRYPTOCURRENCY" && item.symbol.split("-")[0].toLowerCase() === cleaned)
      || results.find(item => item.name.toLowerCase().includes(cleaned));
    return matching && normalizeSymbol(matching.symbol) ? [matching.symbol] : [];
  } catch { return []; }
}

async function resolveNamedPair(text) {
  if (/\bcompare\b/i.test(text)) return null;
  const match = text.match(/\b([a-z0-9]{2,20})(?:\s+(?:to|into|in|against)\s+|\s*[-/]\s*)([a-z0-9]{2,20})\b/i);
  if (!match) return null;
  const ignored = new Set(["price", "value", "worth", "today", "convert", "what", "how", "why", "stock", "crypto", "forex", "moving"]);
  if (ignored.has(match[1].toLowerCase())) return null;
  async function resolveAsset(word) {
    const lower = word.toLowerCase(), upper = word.toUpperCase();
    if (FIAT.has(upper)) return upper;
    if (CURRENCY_NAMES[lower]) return CURRENCY_NAMES[lower];
    if (NAMES[lower]?.endsWith("-USD")) return NAMES[lower].slice(0, -4);
    if (ignored.has(lower)) return null;
    try {
      const results = await searchMarket(word, 1000);
      const crypto = results.find(item => item.type === "CRYPTOCURRENCY" &&
        (item.symbol.split("-")[0].toLowerCase() === lower || item.name.toLowerCase().split(/\W+/)[0] === lower));
      return crypto?.symbol.split("-")[0] || null;
    } catch { return null; }
  }
  const [base, quote] = await Promise.all([resolveAsset(match[1]), resolveAsset(match[2])]);
  return base && quote ? pairSymbol(base, quote) : null;
}

async function instrumentChart(symbol) {
  let chart;
  try { chart = await getInstrumentChart(symbol, "1m", "1d"); }
  catch (error) {
    if (!/^[A-Z0-9]{2,10}$/.test(symbol)) throw error;
    const results = await searchMarket(symbol, 1200);
    const crypto = results.find(item => item.type === "CRYPTOCURRENCY" && item.symbol.split("-")[0] === symbol);
    if (!crypto || crypto.symbol === symbol) throw error;
    chart = await getInstrumentChart(crypto.symbol, "1m", "1d");
    chart.name ||= crypto.name;
  }
  if (!chart.name && !chart.symbol.endsWith("=X") && !Object.values(NAMES).includes(chart.symbol)) {
    try {
      const matches = await searchMarket(chart.symbol, 1000);
      chart.name = matches.find(item => item.symbol === chart.symbol)?.name || null;
    } catch { /* The chart remains usable without a display name. */ }
  }
  return chart;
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

function chatSymbolHistory(messages) {
  for (const message of [...messages].reverse()) {
    if (message.role === "assistant") {
      const match = message.content.match(/\*\*([A-Z0-9^][A-Z0-9.^=_-]{1,39})\*\*/);
      if (match && normalizeSymbol(match[1])) return [match[1]];
      continue;
    }
    const symbols = extractSymbols(message.content);
    if (symbols.length) return symbols.slice(0, 3);
  }
  return [];
}

function explainReportedThemes(items) {
  if (!items.length) return "I couldn't find recent reporting clearly tied to this ticker. I can describe the price action, but I can't verify a news cause.";
  const observations = [];
  const themes = [
    { pattern: /\b(export|exports|restrictions?|ban|licen[cs]es?)\b/i, describe: title => {
      const place = /\bChina\b/i.test(title) ? " to China" : " overseas";
      return `Reporting discusses limits or rules affecting sales${place}. If those rules restrict sales, the company could lose access to customers or need to change its products.`;
    } },
    { pattern: /\b(iran|iranian|drone|drones|war|conflict|sanctions|tariffs)\b/i, describe: () => "Reports mention geopolitical tensions. These can affect shipping, costs and investor confidence, although the direct effect on this company is uncertain." },
    { pattern: /\b(board|boardroom|ceo|resigns|resignation|leadership|executive)\b/i, describe: () => "Coverage points to leadership or board developments. Investors may wonder whether management will change strategy or execution." },
    { pattern: /\b(earnings|revenue|profit|profits|estimates|guidance)\b/i, describe: title => /\b(miss|misses|cuts|weak|fall)\b/i.test(title) ? "Reports suggest results or expectations are weaker than hoped. That can make investors reconsider what future profits are worth." : /\b(beat|beats|raises|strong|growth)\b/i.test(title) ? "Reports point to stronger results or expectations. That can improve confidence in future profits." : "Reports discuss results or expectations, which can change how investors value the business." },
    { pattern: /\b(demand|orders|customers|sales|launch)\b/i, describe: () => "Coverage discusses customer demand or sales. More orders can support future revenue, while weaker demand can put pressure on it." },
    { pattern: /\b(supply|shortage|factory|production|manufacturing)\b/i, describe: () => "Reports mention production or supply. Delays and higher costs can make it harder to deliver products profitably." },
    { pattern: /\b(rates|inflation|federal reserve|fed)\b/i, describe: () => "Reports discuss interest rates or inflation. Higher borrowing costs can make future profits less attractive to investors." },
    { pattern: /\b(lawsuit|investigation|regulator|regulation|regulatory|antitrust|probe)\b/i, describe: () => "Coverage mentions legal or regulatory issues. Potential fines or restrictions can introduce uncertainty about future costs." },
  ];
  const used = new Set();
  for (const item of items) {
    const theme = themes.find(entry => entry.pattern.test(item.title));
    if (!theme || used.has(theme)) continue;
    used.add(theme);
    observations.push(theme.describe(item.title));
    if (observations.length === 3) break;
  }
  return observations.length ? observations.join(" ") + " These are possible influences, not confirmed causes of the move." : "Recent coverage mentions the company, but the headlines do not give me enough detail to identify a clear driver.";
}

function explainMovement(chart, items, question) {
  const values = (chart.closes || []).filter(value => Number.isFinite(value) && value > 0);
  const price = chart.regularMarketPrice;
  const previous = chart.previousClose;
  const change = Number.isFinite(previous) && previous > 0 ? (price / previous - 1) * 100 : null;
  const format = value => value.toLocaleString("en-US", { maximumSignificantDigits: 10 });
  const movement = change == null ? "" : change > 0.01 ? "up" : change < -0.01 ? "down" : "roughly flat";
  const parts = [`**${chart.symbol}** is at ${format(price)} ${chart.currency}.`];
  if (chart.derived) parts.push("This cross rate is calculated from two USD quotes. The legs may update at different times and the result may differ from a tradable market price.");
  if (change != null) parts.push(`That is ${movement} ${Math.abs(change).toFixed(2)}% compared with the previous close of ${format(previous)}. This comparison tells us how far the price moved, not why it moved.`);
  if (values.length >= 5) {
    const low = Math.min(...values), high = Math.max(...values);
    const avg = n => values.slice(-n).reduce((sum, value) => sum + value, 0) / n;
    parts.push(`**What the chart shows**\nThe recorded closing prices ranged from ${format(low)} to ${format(high)} during the latest session shown.`);
    if (values.length >= 10) {
      const average = avg(10), distance = (price / average - 1) * 100;
      parts.push(`The average of the last 10 price bars is ${format(average)}. The latest quote is ${Math.abs(distance).toFixed(2)}% ${distance >= 0 ? "above" : "below"} that average. This helps show whether the latest price is running ahead of or behind recent trading.`);
    }
    const recent = values.slice(-Math.min(30, values.length));
    const momentum = (recent.at(-1) / recent[0] - 1) * 100;
    parts.push(`Across the last ${recent.length} recorded bars, the price changed ${momentum >= 0 ? "+" : ""}${momentum.toFixed(2)}%. ${Math.abs(momentum) < 0.1 ? "Recent movement has been fairly small." : momentum > 0 ? "Recent prices have generally moved higher over that window." : "Recent prices have generally moved lower over that window."}`);
    const points = (chart.closes || []).map((close, index) => ({ close, time: chart.timestamps?.[index], volume: chart.volumes?.[index] }))
      .filter(point => Number.isFinite(point.close) && point.close > 0);
    const clock = time => Number.isFinite(time) ? new Date(time * 1000).toISOString().slice(11, 16) + " UTC" : "an unknown time";
    const highest = points.reduce((a, b) => a.close >= b.close ? a : b);
    const lowest = points.reduce((a, b) => a.close <= b.close ? a : b);
    parts.push(`The highest recorded close was ${format(highest.close)} at ${clock(highest.time)}, and the lowest was ${format(lowest.close)} at ${clock(lowest.time)}. The distance between them was ${((highest.close / lowest.close - 1) * 100).toFixed(2)}%. These are closing prices for the chart bars, so the actual intrabar extremes may differ.`);
    const midpoint = Math.floor(points.length / 2);
    const firstHalf = (points[midpoint - 1].close / points[0].close - 1) * 100;
    const secondHalf = (points.at(-1).close / points[midpoint].close - 1) * 100;
    parts.push(`The first half of the recorded session changed ${firstHalf.toFixed(2)}%, and the second half changed ${secondHalf.toFixed(2)}%. ${firstHalf * secondHalf < 0 ? "The direction reversed between those windows, which suggests the move was uneven." : "The two windows help show whether the move persisted through the session."}`);
    const volumes = points.map(point => point.volume).filter(value => Number.isFinite(value) && value > 0);
    if (volumes.length >= 10) {
      const meanVolume = volumes.reduce((sum, value) => sum + value, 0) / volumes.length;
      const recentVolume = volumes.slice(-5).reduce((sum, value) => sum + value, 0) / 5;
      parts.push(`The last five bars averaged ${format(recentVolume)} shares or units per bar, compared with ${format(meanVolume)} across the available session. That is ${((recentVolume / meanVolume - 1) * 100).toFixed(1)}% relative to the session average. Volume measures activity and cannot tell us by itself whether buyers or sellers caused the move.`);
    }
  } else {
    parts.push("There are too few chart points to describe the recent trend reliably.");
  }
  const related = items.filter(item => {
    const names = Object.entries(NAMES).filter(([, symbol]) => symbol === chart.symbol).map(([name]) => name);
    const currencies = chart.symbol.endsWith("=X") ? chart.symbol.slice(0, 6).match(/.{3}/g) || [] : [];
    const currencyNames = Object.entries(CURRENCY_NAMES).filter(([, code]) => currencies.includes(code)).map(([name]) => name);
    const displayName = chart.name?.replace(/\s+(USD|EUR|GBP|JPY|INR|Inc\.?|Corp\.?)$/i, "").trim();
    return [chart.symbol.split(/[.\-=]/)[0], ...names, ...currencies, ...currencyNames, ...(displayName ? [displayName] : [])]
      .some(name => name.length > 1 && item.title.toLowerCase().includes(name.toLowerCase()));
  });
  if (/\b(simple|simply|eli5|short version|briefly)\b/i.test(question)) {
    return `**${chart.symbol} in simple terms**\n\n${parts.slice(0, 2).join(" ")} ${explainReportedThemes(related)}\n\nThe chart shows what happened. It cannot tell us for certain why it happened.`;
  }
  if (/\b(risk|risks|risky|downside)\b/i.test(question)) {
    return `**Risks to watch for ${chart.symbol}**\n\n${explainReportedThemes(related)}\n\n${parts.length > 1 ? parts[1] + " " : ""}A reversal in price can happen even when the news looks favorable. A single session cannot establish the longer-term direction.`;
  }
  parts.push("**What could be driving it**");
  parts.push(explainReportedThemes(related));
  parts.push("**What to watch next**\nWatch whether the price stays above or below its recent average and whether the next company update confirms or changes the reported picture. A short move can reverse quickly. These observations do not prove that any headline caused the price change.");
  if (/\b(buy|sell|hold|bullish|bearish|outlook|predict|next)\b/i.test(question)) {
    parts.push("A move above the recent average can suggest short-term strength, while a move below it can suggest weakness. Neither guarantees the next move. Consider the wider trend and your own risk tolerance before making a decision.");
  }
  return parts.join("\n\n");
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
  const namedPair = conversation ? null : await resolveNamedPair(text);
  let symbols = conversation ? [] : namedPair ? [namedPair] : extractSymbols(text);
  if (!conversation && /\bcompare\b/i.test(text)) {
    const segments = text.replace(/\bcompare\b/ig, "").split(/\s+(?:and|vs\.?|versus|with)\s+|,/i).slice(0, 3);
    if (segments.length > 1) {
      const resolved = await Promise.all(segments.map(segment => {
        const known = extractSymbols(segment);
        return known.length ? known : resolveInstrument(segment);
      }));
      symbols = [...new Set(resolved.flat())];
    }
  }
  if (!conversation && !symbols.length) symbols = await resolveInstrument(text);
  if (!symbols.length && /\b(watchlist|market update|how.*market|what.*watching)\b/i.test(text)) symbols = ["NVDA", "AAPL", "TSLA", "BTC-USD"];
  if (!conversation && !symbols.length && /\b(it|its|that|this|why|more|explain|move|moving|movement|risk|risks|outlook|bullish|bearish|buy|sell|hold|again)\b/i.test(text)) {
    symbols = chatSymbolHistory(messages.slice(0, -1));
  }
  let marketReply = null;
  if (symbols.length && !conversation) {
    const results = await Promise.all(symbols.slice(0, 3).map(async symbol => {
      let timeout;
      try {
        const chartPromise = Promise.race([
          instrumentChart(symbol),
          new Promise(resolve => { timeout = setTimeout(() => resolve(null), 9000); }),
        ]).catch(() => null);
        const query = symbol.endsWith("=X") ? `${symbol.slice(0, 3)} ${symbol.slice(3, 6)} currency exchange rate` : symbol.endsWith("-USD") ? `${symbol.slice(0, -4)} crypto` : `${symbol} market`;
        const [chart, items] = await Promise.all([chartPromise, newsItems(query, 4000)]);
        return chart ? explainMovement(chart, items, text) : `I couldn't retrieve a current chart for **${symbol}**. Please try again shortly.`;
      } finally { clearTimeout(timeout); }
    }));
    const lead = body.mode === "flirty" ? "Let's unpack this together. " : body.mode === "savage" ? "Let's get into the numbers. " : "";
    marketReply = lead + results.join("\n\n---\n\n");
  }
  const reply = conversation || marketReply || localReply(body.mode, text, [], [], body.file);
  const event = JSON.stringify({ choices: [{ delta: { content: reply } }] });
  return new Response(`data: ${event}\n\ndata: [DONE]\n\n`, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
  });
}

function technicals(closes, volumes) {
  const values = Array.isArray(closes) ? closes.filter(x => Number.isFinite(x) && x > 0).slice(-600) : [];
  if (values.length < 5) return null;
  const mean = n => values.length >= n ? values.slice(-n).reduce((a, b) => a + b, 0) / n : null;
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

function summarizeNews(items, change) {
  if (!items.length) return "No recent headlines were retrieved, so the news impact is unclear.";
  const events = [
    { key: "results", pattern: /\b(best|record|strongest|strong) (quarter|results|earnings|revenue|sales)\b|\b(beats?|exceeds?) (earnings |sales |profit )?(estimates|expectations)\b/i,
      text: () => "The company reported strong results or beat expectations. Investors may expect more future profits, which can make the shares more attractive." },
    { key: "results", pattern: /\b(misses?|missed|weak|disappointing|lower) (earnings|results|revenue|sales|profits|estimates|expectations)\b|\b(earnings|sales|revenue|profits) (fall|fell|decline|drop)\b/i,
      text: () => "The company reported weaker results or missed expectations. Investors may lower their estimates of future profits, putting pressure on the shares." },
    { key: "investment", pattern: /\b(invests?|investment|investing|funding|fundraise|capital spending)\b/i,
      text: title => {
        const amount = title.match(/\$\s?\d+(?:\.\d+)?\s?(?:billion|million|trillion|bn|m|b)\b/i)?.[0];
        return `Reports mention ${amount ? `an investment of ${amount}` : "new investment"}. Spending on growth can help the business earn more later, although it also costs money now.`;
      } },
    { key: "outlook", pattern: /\b(raises?|cuts?|lowers?|boosts?|revises?) (its )?(outlook|forecast|guidance|estimate|estimates)\b/i,
      text: title => /\b(cuts?|lowers?)\b/i.test(title) ? "The company lowered its outlook. That can make investors expect less money from the business." : /\b(raises?|boosts?)\b/i.test(title) ? "The company raised its outlook. That can encourage investors to expect stronger future results." : "The company changed its outlook. The effect depends on whether the new expectations are better or worse." },
    { key: "exports", pattern: /\b(export|exports|export controls?|chip ban|restrictions?|licen[cs]es?)\b/i,
      text: () => "Reports discuss rules on overseas sales. Limits on those sales could reduce access to customers and future earnings." },
    { key: "leadership", pattern: /\b(board|boardroom|ceo|resigns?|resignation|leadership|executive)\b/i,
      text: () => "Reports mention changes among the company's leaders. Investors may be unsure whether the new leadership will change the business's plans." },
    { key: "demand", pattern: /\b(demand|orders|customers|sales|launch)\b/i,
      text: title => /\b(surge|surges|strong|rises|growth|record|jump)\b/i.test(title) ? "Reports point to stronger customer demand. More orders can mean more sales and potentially higher profits." : /\b(weak|fall|falls|drops|decline|slump)\b/i.test(title) ? "Reports point to weaker demand or sales. Fewer orders can make future profits lower than investors expected." : "Reports discuss customer demand. Changes in orders can affect how much money the business earns." },
    { key: "supply", pattern: /\b(supply|shortage|factory|manufacturing|production)\b/i,
      text: () => "Reports discuss production or supply. Delivery delays and higher costs can hurt profits, while increased production can help meet demand." },
    { key: "rates", pattern: /\b(interest rates?|inflation|federal reserve|fed)\b/i,
      text: () => "Reports discuss interest rates or inflation. Higher borrowing costs can make future profits worth less to investors; lower rates can have the opposite effect." },
    { key: "legal", pattern: /\b(lawsuit|investigation|regulator|regulation|antitrust|probe|fine)\b/i,
      text: () => "Reports mention legal or regulatory issues. Possible fines or new limits can increase costs and make future earnings less certain." },
    { key: "geopolitics", pattern: /\b(war|drones?|iran|conflict|sanctions?|tariffs?)\b/i,
      text: () => "Reports discuss conflict or trade tensions. These can affect shipping, costs and investor confidence, though the direct effect on this business is uncertain." },
  ];
  const seen = new Set(), points = [];
  for (const item of items) {
    const event = events.find(entry => entry.pattern.test(item.title));
    if (!event || seen.has(event.key)) continue;
    seen.add(event.key);
    points.push(event.text(item.title));
    if (points.length === 3) break;
  }
  if (!points.length) return "The available headlines do not give a clear explanation of the price move.";
  const movement = Number.isFinite(change) && change !== 0 ? ` The price ${change > 0 ? "rose" : "fell"} ${Math.abs(change).toFixed(2)}% from its previous close.` : "";
  return `${points.join(" ")}${movement} These events may help explain investor interest, but the headlines cannot confirm what caused the move.`;
}

function judgeSignal(price, change, intraday, daily) {
  const values = (Array.isArray(daily) ? daily : []).filter(v => Number.isFinite(v) && v > 0).slice(-90);
  const isDaily = values.length >= 30;
  const bars = isDaily ? values : (Array.isArray(intraday) ? intraday : []).filter(v => Number.isFinite(v) && v > 0).slice(-90);
  const factors = [];
  const mean = n => bars.slice(-n).reduce((sum, v) => sum + v, 0) / n;
  const pct = (a, b) => (a / b - 1) * 100;
  const add = (label, value, threshold, weight) => {
    const points = value > threshold ? weight : value < -threshold ? -weight : 0;
    factors.push({ label: label(value), points });
  };
  const relative = (subject, reference) => value => `${subject} is ${Math.abs(value).toFixed(2)}% ${value >= 0 ? "above" : "below"} ${reference}.`;
  if (bars.length >= 10) add(relative("The latest price", `the average of the last 10 ${isDaily ? "daily prices" : "chart prices"}`), pct(price, mean(10)), 0.15, 2);
  if (bars.length >= 30) {
    add(relative("The average of the last 10 prices", "the average of the last 30"), pct(mean(10), mean(30)), 0.1, 2);
    add(value => `The latest closing price is ${Math.abs(value).toFixed(2)}% ${value >= 0 ? "higher" : "lower"} than five ${isDaily ? "days" : "chart prices"} ago.`, pct(bars.at(-1), bars.at(-6)), 0.25, 1);
  }
  if (Number.isFinite(change)) add(value => `The price ${value >= 0 ? "rose" : "fell"} ${Math.abs(value).toFixed(2)}% from the previous close.`, change, 0.25, 1);
  const rsi = technicals(bars, [])?.rsi;
  if (rsi != null) {
    const points = rsi >= 55 && rsi < 70 ? 1 : rsi <= 45 && rsi > 30 ? -1 : 0;
    factors.push({ label: rsi >= 70 || rsi <= 30 ? "Recent prices mostly moved in one direction, so a reversal is possible."
      : rsi >= 55 ? "Recent gains have been stronger than recent losses." : rsi <= 45 ? "Recent losses have been stronger than recent gains."
      : "Recent gains and losses have been fairly balanced.", points });
  }
  const score = factors.reduce((sum, factor) => sum + factor.points, 0);
  const active = factors.filter(factor => factor.points !== 0);
  const action = isDaily && score >= 5 && active.length >= 3 ? "strong_buy"
    : isDaily && score <= -5 && active.length >= 3 ? "strong_sell"
    : score >= 2 ? "buy" : score <= -2 ? "sell" : "hold";
  const confidence = action.startsWith("strong_") ? "high" : isDaily && Math.abs(score) >= 3 && active.length >= 3 ? "medium" : "low";
  const supporting = active.filter(factor => Math.sign(factor.points) === Math.sign(score));
  const opposing = active.filter(factor => Math.sign(factor.points) !== Math.sign(score));
  const label = { strong_buy: "Strong Buy", buy: "Buy", hold: "Hold", sell: "Sell", strong_sell: "Strong Sell" }[action];
  const reason = action === "hold" ? "Recent prices give a mixed or unclear picture."
    : `Recent prices mostly point ${score > 0 ? "up" : "down"}.`;
  const extreme = rsi != null && (rsi >= 70 || rsi <= 30) ? " Recent prices mostly moved in one direction, so a reversal is possible." : "";
  const decisionReason = `${label} — ${reason} ${supporting.map(f => f.label).join(" ")}${opposing.length ? ` Pulling the other way, ${opposing.map(f => f.label).join(" ")}` : ""}${extreme}${!isDaily ? " There was not enough daily history, so this call has limited confidence." : ""} News is shown separately. This is a guide based on past prices and cannot predict the future.`;
  return { action, confidence, decisionReason, score, factors };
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
  const [items, dailyChart] = await Promise.all([
    newsItems(`${company || symbol} ${symbol} market`, 4000),
    getChart(symbol, "1d", "3mo", 1200).catch(() => null),
  ]);
  const news = items.map(item => item.title);
  const change = Number.isFinite(body.changePercent) ? body.changePercent : null;
  const positive = news.filter(h => /\b(beat|beats|growth|surge|surges|rally|rises|gains|approval|record)\b/i.test(h)).length;
  const negative = news.filter(h => /\b(miss|misses|fall|falls|drops|decline|loss|lawsuit|slump|cut|ban|bans|banned|restrictions|resigns|sanctions|tariffs)\b/i.test(h)).length;
  const sentiment = positive > negative ? "bullish" : negative > positive ? "bearish" : "neutral";
  const currency = String(body.currency || "USD").slice(0, 8);
  const priceAction = change == null ? "The price change is unavailable." : `The price ${change >= 0 ? "rose" : "fell"} ${Math.abs(change).toFixed(2)}% from the previous close.`;
  const trend = tech?.sma10 != null ? ` The average of the last 10 chart prices is ${tech.sma10.toLocaleString("en-US", { maximumSignificantDigits: 8 })}.` : "";
  const names = [symbol, company, dailyChart?.name].filter(Boolean).map(name => name.toLowerCase());
  const relevantItems = items.filter(item => names.some(name => item.title.toLowerCase().includes(name)));
  const { action, confidence, decisionReason } = judgeSignal(body.price, change, body.closes, dailyChart?.closes);
  return Response.json({
    action, confidence, sentiment, source: "news-and-chart", entry: null, stop: null, target: null,
    take: `${symbol} is quoted at ${body.price} ${currency}. ${priceAction}${trend}`,
    decision_reason: decisionReason,
    move_reason: news.length ? `Google News headline: ${news[0]}` : "No recent Google News headlines were retrieved.",
    price_action: `${priceAction}${trend}`, news_impact: summarizeNews(relevantItems, change), news_sources: items,
    headlines: news, technicals: tech,
  });
}
