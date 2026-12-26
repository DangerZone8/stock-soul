import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { normalizeSymbol, getChart, getInstrumentChart, getQuotes, handleMarket, searchMarket } from "../server/market.js";
import { availableProviders, selectProvider, callModel } from "../server/ai.js";
import { extractSymbols, handleChat, handleTip, handleProviders } from "../server/kaia.js";

const chartResult = symbol => ({ chart: { result: [{ meta: { symbol, currency: "USD", regularMarketPrice: 105, chartPreviousClose: 100, regularMarketTime: 123 },
  timestamp: [1, 2], indicators: { quote: [{ close: [100, 105], volume: [20, 30] }] } }] } });

test("normalizes common aliases and accepts international, currency and index symbols", () => {
  assert.equal(normalizeSymbol("btc"), "BTC-USD");
  for (const symbol of ["RELIANCE.NS", "EURUSD=X", "^GSPC", "BRK-B", "7203.T"]) assert.equal(normalizeSymbol(symbol), symbol);
  assert.equal(normalizeSymbol("../bad"), null);
});

test("charts, batch quotes and search share the market adapter", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    const parsed = new URL(url);
    if (parsed.pathname.includes("search")) return Response.json({ quotes: [{ symbol: "AAPL", shortname: "Apple", exchDisp: "NASDAQ" }] });
    return Response.json(chartResult(decodeURIComponent(parsed.pathname.split("/").at(-1))));
  });
  try {
    assert.equal((await getChart("AAPL", "1d", "2d")).regularMarketPrice, 105);
    assert.deepEqual((await getQuotes(["AAPL", "AAPL", "BTC"])).map(q => q.symbol), ["AAPL", "BTC-USD"]);
    assert.equal((await searchMarket("Apple"))[0].name, "Apple");
    assert.equal((await handleMarket(new Request("http://localhost/api/market?symbol=..%2Fbad"))).status, 400);
  } finally { fetchMock.mock.restore(); }
});

test("provider selection uses configured keys and respects preferences", () => {
  assert.deepEqual(availableProviders({ GOOGLE_GENERATIVE_AI_API_KEY: "test" }).map(p => p.id), ["gemini"]);
  assert.deepEqual(availableProviders({ GOOGLE_API_KEY: "test" }).map(p => p.id), ["gemini"]);
  const env = { OPENAI_API_KEY: "test", GEMINI_API_KEY: "test", AI_DEFAULT_PROVIDER: "gemini" };
  assert.deepEqual(availableProviders(env).map(p => p.id), ["openai", "gemini"]);
  assert.equal(selectProvider("auto", env), "gemini");
  assert.equal(selectProvider("anthropic", env), null);
  assert.equal(selectProvider("auto", { ...env, AI_TIP_PROVIDER: "openai" }, true), "openai");
  assert.deepEqual(handleProviders(new Request("http://localhost/api/ai-providers"), env).status, 200);
});

test("all provider streams normalize to Kaia's SSE format", async () => {
  const events = {
    openai: { choices: [{ delta: { content: "Hello" } }] },
    lovable: { choices: [{ delta: { content: "Hello" } }] },
    gemini: { candidates: [{ content: { parts: [{ text: "Hello" }] } }] },
    anthropic: { type: "content_block_delta", delta: { text: "Hello" } },
  };
  for (const [provider, event] of Object.entries(events)) {
    const fetchMock = mock.method(globalThis, "fetch", async () => new Response(`event: message\n\ndata: ${JSON.stringify(event)}\n\n`));
    try {
      const stream = await callModel({ provider, system: "Test", messages: [{ role: "user", content: "Hi" }], stream: true,
        env: { OPENAI_API_KEY: "test", LOVABLE_API_KEY: "test", GEMINI_API_KEY: "test", ANTHROPIC_API_KEY: "test" } });
      const text = await new Response(stream).text();
      assert.match(text, /"content":"Hello"/);
      assert.match(text, /data: \[DONE\]/);
    } finally { fetchMock.mock.restore(); }
  }
});

test("Gemini retries a missing configured model with the default", async () => {
  const urls = [];
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    urls.push(String(url));
    return urls.length === 1 ? new Response(null, { status: 404 })
      : Response.json({ candidates: [{ content: { parts: [{ text: "Hello" }] } }] });
  });
  try {
    const result = await callModel({ provider: "gemini", system: "Test", messages: [{ role: "user", content: "Hi" }],
      env: { GEMINI_API_KEY: "test", GEMINI_MODEL: "old-model" } });
    assert.equal(result, "Hello");
    assert.match(urls[1], /gemini-3\.8-flash/);
  } finally { fetchMock.mock.restore(); }
});

test("Kaia finds symbols and responds without a provider", async () => {
  assert.deepEqual(extractSymbols("Compare AAPL and RELIANCE.NS"), ["RELIANCE.NS", "AAPL"]);
  for (const mode of ["default", "flirty", "savage"]) {
    const request = new Request("http://localhost/api/kaia-chat", { method: "POST", body: JSON.stringify({ mode, messages: [{ role: "user", content: "Hello" }] }) });
    const response = await handleChat(request, {});
    assert.equal(response.status, 200);
    const stream = await response.text();
    assert.ok(stream.includes("content"));
    assert.ok(stream.includes("data: [DONE]"));
    if (mode === "flirty") assert.match(stream, /Hey, you/);
    if (mode === "savage") assert.match(stream, /Got a ticker/);
  }
});

test("tip validates input and returns structured provider output", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async url => String(url).includes("news.google")
    ? new Response("<rss></rss>")
    : Response.json({ choices: [{ message: { content: JSON.stringify({ action: "hold", confidence: "low", sentiment: "neutral", entry: null, stop: null, target: null, move_reason: "Mixed", take: "Wait for more data." }) } }] }));
  try {
    const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "AAPL", price: 105, closes: [100, 101, 102, 103, 105] }) });
    const response = await handleTip(request, { OPENAI_API_KEY: "test" });
    assert.equal(response.status, 200);
    const tip = await response.json();
    assert.equal(tip.action, "hold");
    assert.equal(tip.technicals.last, 105);
  } finally { fetchMock.mock.restore(); }
});

test("Flirty chat responds to flirt requests without a provider", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () => { throw Error("Unexpected network call"); });
  try {
    const request = new Request("http://localhost/api/kaia-chat", { method: "POST", body: JSON.stringify({ mode: "flirty", messages: [{ role: "user", content: "flirt" }] }) });
    const response = await handleChat(request, {});
    const stream = await response.text();
    assert.equal(response.status, 200);
    assert.match(stream, /market rally/);
    assert.doesNotMatch(stream, /I can look up/);
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally { fetchMock.mock.restore(); }
});

test("Kaia bases calls on price signals even when headlines disagree", async () => {
  for (const [price, closes, changePercent, headline, expected] of [
    [110, Array(10).fill(100), 10, "Company beats estimates", "buy"],
    [90, Array(10).fill(100), -10, "Company misses estimates", "sell"],
    [110, Array(10).fill(100), 10, "Company misses estimates", "buy"],
  ]) {
    const fetchMock = mock.method(globalThis, "fetch", async () => new Response(`<rss><item><title>${headline}</title></item></rss>`));
    try {
      const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "AAPL", price, closes, changePercent }) });
      const result = await (await handleTip(request, {})).json();
      assert.equal(result.action, expected);
    } finally { fetchMock.mock.restore(); }
  }
});

test("Kaia can signal a trend when headlines are unavailable", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () => new Response("<rss></rss>"));
  try {
    for (const [price, changePercent, expected] of [[110, 2, "buy"], [90, -2, "sell"], [100, 0, "hold"]]) {
      const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "AAPL", price, changePercent, closes: Array(30).fill(100) }) });
      const result = await (await handleTip(request, {})).json();
      assert.equal(result.action, expected);
      assert.match(result.take, /average of the last 10 chart prices/);
    }
  } finally { fetchMock.mock.restore(); }
});

test("News impact combines distinct reported topics in plain language", async () => {
  const xml = `<rss>
    <item><title>Nvidia faces China chip export restrictions</title><link>https://example.com/exports</link></item>
    <item><title>Nvidia board reviews leadership changes</title><link>https://example.com/board</link></item>
    <item><title>Nvidia export limits remain in place</title><link>https://example.com/limits</link></item>
  </rss>`;
  const fetchMock = mock.method(globalThis, "fetch", async () => new Response(xml));
  try {
    const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "NVDA", price: 100 }) });
    const result = await (await handleTip(request, {})).json();
    assert.match(result.news_impact, /overseas sales/);
    assert.match(result.news_impact, /leaders/);
    assert.match(result.news_impact, /cannot confirm/);
    assert.equal(result.news_sources[0].link, "https://example.com/exports");
  } finally { fetchMock.mock.restore(); }
});

test("Kaia explains chart movement without links and handles follow-up questions", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    if (String(url).includes("news.google")) return new Response("<rss><item><title>Nvidia faces China chip export restrictions</title></item></rss>");
    const closes = Array.from({ length: 30 }, (_, i) => 100 + i / 10);
    return Response.json({ chart: { result: [{ meta: { symbol: "NVDA", currency: "USD", regularMarketPrice: 103, chartPreviousClose: 100 },
      timestamp: closes.map((_, i) => 1700000000 + i * 60), indicators: { quote: [{ close: closes, volume: closes.map(() => 1000) }] } }] } });
  });
  try {
    const send = async messages => {
      const request = new Request("http://localhost/api/kaia-chat", { method: "POST", body: JSON.stringify({ mode: "default", messages }) });
      const stream = await (await handleChat(request, {})).text();
      return JSON.parse(stream.split("\n")[0].slice(6)).choices[0].delta.content;
    };
    const first = await send([{ role: "user", content: "Why is NVDA moving?" }]);
    assert.match(first, /What the chart shows/);
    assert.match(first, /sales to China/);
    assert.doesNotMatch(first, /https?:\/\//);
    const follow = await send([{ role: "user", content: "Why is NVDA moving?" }, { role: "assistant", content: first }, { role: "user", content: "Explain simply" }]);
    assert.match(follow, /NVDA in simple terms/);
    assert.doesNotMatch(follow, /https?:\/\//);
  } finally { fetchMock.mock.restore(); }
});

test("Kaia recognizes forex and crypto pairs and resolves unfamiliar instrument names", async () => {
  for (const text of ["EUR/USD", "eurusd", "EURUSD=X", "euro to dollar", "EUR to USD"]) {
    assert.deepEqual(extractSymbols(text), ["EURUSD=X"], text);
  }
  assert.deepEqual(extractSymbols("btc/eur"), ["BTC-EUR"]);
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    const path = String(url);
    if (path.includes("/v1/finance/search")) return Response.json({ quotes: [{ symbol: "ADA-USD", shortname: "Cardano USD", quoteType: "CRYPTOCURRENCY" }] });
    if (path.includes("news.google")) return new Response("<rss><item><title>Cardano faces new regulation</title></item></rss>");
    return Response.json({ chart: { result: [{ meta: { symbol: "ADA-USD", currency: "USD", regularMarketPrice: 2, chartPreviousClose: 1.9 },
      timestamp: [1, 2], indicators: { quote: [{ close: [1.9, 2] }] } }] } });
  });
  try {
    const request = new Request("http://localhost/api/kaia-chat", { method: "POST", body: JSON.stringify({ mode: "default", messages: [{ role: "user", content: "Why is cardano moving?" }] }) });
    const stream = await (await handleChat(request, {})).text();
    assert.match(stream, /ADA-USD/);
    assert.match(stream, /legal or regulatory/);
  } finally { fetchMock.mock.restore(); }
});

test("Cross rates use aligned USD legs when a direct market is unavailable", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    const symbol = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
    if (!["BTC-USD", "ETH-USD"].includes(symbol)) return new Response(null, { status: 404 });
    const price = symbol === "BTC-USD" ? 60000 : 3000;
    return Response.json({ chart: { result: [{ meta: { symbol, currency: "USD", regularMarketPrice: price, chartPreviousClose: price / 2 },
      timestamp: [10, 20], indicators: { quote: [{ close: [price / 2, price] }] } }] } });
  });
  try {
    const chart = await getInstrumentChart("BTC-ETH");
    assert.equal(chart.derived, true);
    assert.equal(chart.regularMarketPrice, 20);
    assert.deepEqual(chart.closes, [20, 20]);
    assert.deepEqual(chart.timestamps, [10, 20]);
    const request = new Request("http://localhost/api/kaia-chat", { method: "POST", body: JSON.stringify({ mode: "default", messages: [{ role: "user", content: "Explain bitcoin to ethereum" }] }) });
    const stream = await (await handleChat(request, {})).text();
    assert.match(stream, /BTC-ETH/);
    assert.match(stream, /calculated from two USD quotes/);
  } finally { fetchMock.mock.restore(); }
});

test("Forex crosses can use inverted USD quotes", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async url => {
    const symbol = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
    if (symbol !== "USDJPY=X") return new Response(null, { status: 404 });
    return Response.json({ chart: { result: [{ meta: { symbol, currency: "JPY", regularMarketPrice: 150, chartPreviousClose: 149 },
      timestamp: [10, 20], indicators: { quote: [{ close: [149, 150] }] } }] } });
  });
  try {
    const chart = await getInstrumentChart("JPYUSD=X");
    assert.equal(chart.derived, true);
    assert.equal(chart.regularMarketPrice, 1 / 150);
    assert.deepEqual(chart.closes, [1 / 149, 1 / 150]);
  } finally { fetchMock.mock.restore(); }
});

test("Kaia gives strong calls only with sufficient daily trend evidence", async () => {
  for (const [direction, expected] of [[1, "strong_buy"], [-1, "strong_sell"]]) {
    const closes = Array.from({ length: 40 }, (_, i) => 0.0001 * (100 + direction * i));
    const fetchMock = mock.method(globalThis, "fetch", async url => {
      if (String(url).includes("news.google")) return new Response("<rss></rss>");
      return Response.json({ chart: { result: [{ meta: { symbol: "TEST-USD", currency: "USD", regularMarketPrice: closes.at(-1) },
        timestamp: closes.map((_, i) => i + 1), indicators: { quote: [{ close: closes }] } }] } });
    });
    try {
      const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "TEST-USD", price: closes.at(-1), changePercent: direction }) });
      const result = await (await handleTip(request, {})).json();
      assert.equal(result.action, expected);
      assert.match(result.decision_reason, /daily/);
      assert.equal(result.sentiment_reason, undefined);
    } finally { fetchMock.mock.restore(); }
  }
});

test("News impact explains results and investment in everyday language", async () => {
  const xml = `<rss><item><title>Nvidia reports best quarter</title></item>
    <item><title>Nvidia announces $10 billion investment</title></item>
    <item><title>Unrelated company misses estimates</title></item></rss>`;
  const fetchMock = mock.method(globalThis, "fetch", async () => new Response(xml));
  try {
    const request = new Request("http://localhost/api/kaia-tip", { method: "POST", body: JSON.stringify({ symbol: "NVDA", price: 110, changePercent: 3, closes: Array(30).fill(100) }) });
    const result = await (await handleTip(request, {})).json();
    assert.match(result.news_impact, /strong results/);
    assert.match(result.news_impact, /\$10 billion/);
    assert.doesNotMatch(result.news_impact, /weaker results/);
    assert.match(result.decision_reason, /latest price/);
    assert.doesNotMatch(result.decision_reason, /RSI|SMA|momentum/i);
  } finally { fetchMock.mock.restore(); }
});
