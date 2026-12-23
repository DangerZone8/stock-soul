const SYMBOL = /^[A-Z0-9^][A-Z0-9.\-=^_:]{0,39}$/i;
const INTERVALS = new Set(["1m", "2m", "5m", "15m", "30m", "60m", "1h", "1d", "1wk", "1mo"]);
const RANGES = new Set(["1d", "2d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "10y", "ytd", "max"]);

export function normalizeSymbol(value) {
  const symbol = String(value || "").trim().toUpperCase();
  if (!SYMBOL.test(symbol)) return null;
  return ({ BTC: "BTC-USD", ETH: "ETH-USD", SOL: "SOL-USD", XRP: "XRP-USD" })[symbol] || symbol;
}

export async function yahooJson(path, timeoutMs = 7000) {
  let lastError;
  for (const host of ["query1", "query2"]) {
    try {
      const response = await fetch(`https://${host}.finance.yahoo.com${path}`, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`Market data returned ${response.status}`);
      return await response.json();
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error("Market data unavailable");
}

export async function getChart(input, interval = "1m", range = "1d") {
  const symbol = normalizeSymbol(input);
  if (!symbol || !INTERVALS.has(interval) || !RANGES.has(range)) throw new Error("Invalid market request");
  const data = await yahooJson(`/v8/finance/chart/${encodeURIComponent(symbol)}?${new URLSearchParams({ interval, range })}`);
  const result = data?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || !Number.isFinite(meta.regularMarketPrice)) throw new Error("Quote unavailable");
  const quote = result.indicators?.quote?.[0] || {};
  return {
    symbol: meta.symbol || symbol,
    name: meta.longName || meta.shortName || meta.displayName || null,
    currency: meta.currency || "USD",
    regularMarketPrice: meta.regularMarketPrice,
    previousClose: meta.chartPreviousClose ?? meta.previousClose ?? meta.regularMarketPrice,
    regularMarketTime: meta.regularMarketTime,
    timestamps: result.timestamp || [], closes: quote.close || [], volumes: quote.volume || [],
    opens: quote.open || [], highs: quote.high || [], lows: quote.low || [],
  };
}

export async function searchMarket(query, timeoutMs = 7000) {
  const q = String(query || "").trim().slice(0, 100);
  if (!q) return [];
  const data = await yahooJson(`/v1/finance/search?${new URLSearchParams({ q, quotesCount: "12", newsCount: "0" })}`, timeoutMs);
  return (data.quotes || []).filter(item => item.symbol).map(item => ({
    symbol: item.symbol, name: item.longname || item.shortname || item.symbol,
    exchange: item.exchDisp || "", type: item.quoteType || "",
  }));
}

export async function getQuotes(symbols) {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))].slice(0, 30);
  const results = [];
  for (let i = 0; i < unique.length; i += 5) {
    const batch = await Promise.all(unique.slice(i, i + 5).map(async symbol => {
      try { return await getChart(symbol, "1d", "2d"); } catch { return { symbol, unavailable: true }; }
    }));
    results.push(...batch);
  }
  return results.map(({ symbol, currency, regularMarketPrice, previousClose, regularMarketTime, unavailable }) =>
    ({ symbol, currency, regularMarketPrice, previousClose, regularMarketTime, unavailable }));
}

export async function handleMarket(request) {
  if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const params = new URL(request.url).searchParams;
  try {
    if (params.has("q")) return Response.json({ quotes: await searchMarket(params.get("q")) });
    if (params.has("symbols")) {
      const quotes = await getQuotes(params.get("symbols").split(","));
      return Response.json({ quotes }, { headers: { "Cache-Control": "no-store" } });
    }
    const symbol = params.get("symbol");
    if (!normalizeSymbol(symbol)) return Response.json({ error: "Invalid symbol" }, { status: 400 });
    const chart = await getChart(symbol, params.get("interval") || "1m", params.get("range") || "1d");
    return Response.json(chart, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Market data is temporarily unavailable" }, { status: 502 });
  }
}
