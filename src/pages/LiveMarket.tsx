import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "framer-motion";
import { Search, TrendingUp, TrendingDown, RefreshCw, Clock, DollarSign, BarChart3, Volume2, Sparkles, Heart, Newspaper } from "lucide-react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Filler,
} from "chart.js";
import { Navbar } from "@/components/Navbar";
import { CandlestickBackground } from "@/components/CandlestickBackground";
import { Footer } from "@/components/Footer";
import { DreamGirlChat } from "@/components/DreamGirlChat";
import { MarketSearch } from "@/components/MarketSearch";
import { fetchMarketQuotes } from "@/lib/market";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler);

const POPULAR_TICKERS = [
  { label: "NVIDIA", symbol: "NVDA" },
  { label: "Reliance", symbol: "RELIANCE.NS" },
  { label: "Bitcoin", symbol: "BTC-USD" },
  { label: "Tesla", symbol: "TSLA" },
  { label: "Apple", symbol: "AAPL" },
  { label: "Ethereum", symbol: "ETH-USD" },
  { label: "TCS", symbol: "TCS.NS" },
  { label: "Microsoft", symbol: "MSFT" },
];

interface ChartData {
  symbol: string;
  currency: string;
  regularMarketPrice: number;
  previousClose: number;
  regularMarketTime?: number;
  timestamps: number[];
  closes: (number | null)[];
  volumes: (number | null)[];
}

interface KaiaTip {
  source?: string;
  action: "strong_buy" | "buy" | "hold" | "sell" | "strong_sell";
  confidence?: "high" | "medium" | "low";
  sentiment: "bullish" | "neutral" | "bearish";
  entry?: number;
  stop?: number;
  target?: number;
  move_reason: string;
  take: string;
  price_action?: string;
  news_impact?: string;
  sentiment_reason?: string;
  headlines?: string[];
  news_sources?: { title: string; link: string | null }[];
}

const LIVE_REFRESH_MS = 1000;
const HISTORY_REFRESH_MS = 60000;
const TIP_REFRESH_MS = 300000;
const MAX_LIVE_POINTS = 600;

const buildLiveChartData = (incoming: ChartData, previous?: ChartData | null): ChartData => {
  const base = previous?.symbol === incoming.symbol ? previous : incoming;
  const timestamps = [...(base.timestamps || [])];
  const closes = [...(base.closes || [])];
  const volumes = [...(base.volumes || [])];
  const incomingPoints = (incoming.timestamps || []).map((ts, index) => ({
    timestamp: ts,
    close: incoming.closes?.[index] ?? null,
    volume: incoming.volumes?.[index] ?? null,
  })).filter(point => point.close != null && Number.isFinite(point.close));

  incomingPoints.forEach(point => {
    const existingIndex = timestamps.indexOf(point.timestamp);
    if (existingIndex >= 0) {
      closes[existingIndex] = point.close;
      volumes[existingIndex] = point.volume;
    } else {
      timestamps.push(point.timestamp);
      closes.push(point.close);
      volumes.push(point.volume);
    }
  });

  const liveTimestamp = incoming.regularMarketTime;
  const livePrice = incoming.regularMarketPrice;
  if (Number.isFinite(livePrice) && Number.isFinite(liveTimestamp)) {
    const index = timestamps.indexOf(liveTimestamp);
    if (index >= 0) closes[index] = livePrice;
    else {
      timestamps.push(liveTimestamp);
      closes.push(livePrice);
      volumes.push(incoming.volumes?.at(-1) ?? null);
    }
  }

  const sorted = timestamps.map((timestamp, index) => ({
    timestamp,
    close: closes[index],
    volume: volumes[index],
  })).filter(point => point.close != null && Number.isFinite(point.close as number))
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX_LIVE_POINTS);

  return {
    ...incoming,
    timestamps: sorted.map(point => point.timestamp),
    closes: sorted.map(point => point.close),
    volumes: sorted.map(point => point.volume),
  };
};

const LiveMarket = () => {
  const [activeTicker, setActiveTicker] = useState("NVDA");
  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [tip, setTip] = useState<KaiaTip | null>(null);
  const [tipLoading, setTipLoading] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tipIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chartRequestRef = useRef<AbortController | null>(null);
  const tipRequestRef = useRef<AbortController | null>(null);
  const latestChartRef = useRef<ChartData | null>(null);
  latestChartRef.current = chartData;
  const [tipError, setTipError] = useState("");

  const fetchChart = useCallback(async (symbol: string, mode: "initial" | "live" = "live") => {
    if (chartRequestRef.current && mode === "live") return;
    chartRequestRef.current?.abort();
    const controller = new AbortController();
    chartRequestRef.current = controller;
    if (mode === "initial") setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/market?symbol=${encodeURIComponent(symbol)}&interval=1m&range=1d`, { signal: controller.signal }
      );
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json() as ChartData & { error?: string };
      if (data.error) throw new Error(data.error);
      if (controller.signal.aborted) return;
      setChartData(prev => buildLiveChartData(data, mode === "live" ? prev : null));
      setLastUpdated(new Date());
    } catch (e: unknown) {
      if (!controller.signal.aborted && mode === "initial") setError(e instanceof Error ? e.message : "Failed to fetch data");
    } finally {
      if (chartRequestRef.current === controller) {
        if (mode === "initial") setLoading(false);
        chartRequestRef.current = null;
      }
    }
  }, []);

  const fetchLiveQuote = useCallback(async (symbol: string) => {
    if (!latestChartRef.current) { await fetchChart(symbol, "initial"); return; }
    if (chartRequestRef.current) return;
    const controller = new AbortController();
    chartRequestRef.current = controller;
    try {
      const [quote] = await fetchMarketQuotes([symbol], controller.signal);
      if (controller.signal.aborted || quote?.regularMarketPrice == null) return;
      setChartData(prev => {
        if (!prev || prev.symbol !== quote.symbol) return prev;
        return buildLiveChartData({
          ...prev,
          regularMarketPrice: quote.regularMarketPrice!,
          regularMarketTime: quote.regularMarketTime,
          previousClose: quote.previousClose ?? prev.previousClose,
          timestamps: [], closes: [], volumes: [],
        }, prev);
      });
      setLastUpdated(new Date());
      setError(null);
    } finally {
      if (chartRequestRef.current === controller) chartRequestRef.current = null;
    }
  }, [fetchChart]);

  const fetchTip = useCallback(async (symbol: string, price: number, changePercent: number, currency: string, closes: (number | null)[], volumes: (number | null)[]) => {
    if (!Number.isFinite(price) || price <= 0) return;
    tipRequestRef.current?.abort();
    const controller = new AbortController();
    tipRequestRef.current = controller;
    setTipLoading(true);
    setTipError("");
    try {
      const cleanCloses = (closes || []).filter((c): c is number => c != null && Number.isFinite(c));
      const cleanVols = (volumes || []).map((v) => (v == null ? 0 : v));
      const res = await fetch(
        `/api/kaia-tip`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ symbol, price, changePercent, currency, closes: cleanCloses, volumes: cleanVols }),
        }
      );
      if (!res.ok) throw new Error(res.status === 503 ? "Configure an AI provider to enable Kaia's analysis." : "AI analysis is temporarily unavailable.");
      const data = await res.json();
      if (!controller.signal.aborted && !data.error) setTip(data);
    } catch (error) {
      if (!controller.signal.aborted) setTipError(error instanceof Error ? error.message : "AI analysis is temporarily unavailable.");
    } finally {
      if (tipRequestRef.current === controller) { setTipLoading(false); tipRequestRef.current = null; }
    }
  }, []);

  useEffect(() => {
    setTip(null);
    setTipError("");
    setChartData(null);
    fetchChart(activeTicker, "initial");
    if (intervalRef.current) clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => fetchLiveQuote(activeTicker), LIVE_REFRESH_MS);
    const historyInterval = setInterval(() => fetchChart(activeTicker, "live"), HISTORY_REFRESH_MS);
    return () => {
      clearInterval(historyInterval);
      if (intervalRef.current) clearInterval(intervalRef.current);
      chartRequestRef.current?.abort();
      chartRequestRef.current = null;
      tipRequestRef.current?.abort();
      tipRequestRef.current = null;
    };
  }, [activeTicker, fetchChart, fetchLiveQuote]);

  // Refresh Kaia's tip when chart data updates (throttled)
  useEffect(() => {
    if (!chartData) return;
    const price = chartData.regularMarketPrice;
    const prev = chartData.previousClose ?? price;
    const pct = prev > 0 ? ((price - prev) / prev) * 100 : 0;
    fetchTip(chartData.symbol, price, pct, chartData.currency, chartData.closes, chartData.volumes);
    if (tipIntervalRef.current) clearInterval(tipIntervalRef.current);
    tipIntervalRef.current = setInterval(() => {
      const latest = latestChartRef.current;
      if (!latest || latest.symbol !== chartData.symbol) return;
      const cur = latest.regularMarketPrice;
      const cprev = latest.previousClose ?? cur;
      const cpct = cprev > 0 ? ((cur - cprev) / cprev) * 100 : 0;
      fetchTip(latest.symbol, cur, cpct, latest.currency, latest.closes, latest.volumes);
    }, TIP_REFRESH_MS);
    return () => {
      if (tipIntervalRef.current) clearInterval(tipIntervalRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartData?.symbol]);

  const price = chartData?.regularMarketPrice ?? 0;
  const prevClose = chartData?.previousClose ?? price;
  const change = price - prevClose;
  const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;
  const isPositive = change >= 0;

  const validPoints = (chartData?.timestamps || []).map((ts, i) => ({
    time: new Date(ts * 1000),
    close: chartData?.closes?.[i],
    vol: chartData?.volumes?.[i],
  })).filter(p => p.close != null && Number.isFinite(p.close as number));

  const labels = validPoints.map(p =>
    p.time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );

  const lineColor = isPositive ? "rgb(34, 197, 94)" : "rgb(239, 68, 68)";
  const bgColor = isPositive ? "rgba(34, 197, 94, 0.1)" : "rgba(239, 68, 68, 0.1)";

  const chartConfig = {
    labels,
    datasets: [
      {
        data: validPoints.map(p => p.close),
        borderColor: lineColor,
        backgroundColor: bgColor,
        fill: true,
        tension: 0.3,
        pointRadius: 0,
        pointHoverRadius: 4,
        borderWidth: 2,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    interaction: { intersect: false, mode: "index" as const },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: "rgba(0,0,0,0.8)",
        titleColor: "#fff",
        bodyColor: "#fff",
        padding: 12,
        displayColors: false,
        callbacks: {
          label: (ctx: { raw: unknown }) => `${chartData?.currency ?? "$"} ${Number(ctx.raw).toFixed(2)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: "rgba(150,150,150,0.6)", maxTicksLimit: 8, font: { size: 10 } },
      },
      y: {
        grid: { color: "rgba(150,150,150,0.1)" },
        ticks: { color: "rgba(150,150,150,0.6)", font: { size: 10 } },
      },
    },
  };

  const totalVolume = validPoints.reduce((s, p) => s + ((p.vol as number) || 0), 0);

  const actionStyles: Record<string, string> = {
    strong_buy: "bg-green-500/25 text-green-400 border-green-500/50",
    buy: "bg-green-500/15 text-green-500 border-green-500/30",
    hold: "bg-yellow-500/15 text-yellow-500 border-yellow-500/30",
    sell: "bg-red-500/15 text-red-500 border-red-500/30",
    strong_sell: "bg-red-500/25 text-red-400 border-red-500/50",
  };
  const actionLabels: Record<string, string> = {
    strong_buy: "Strong Buy",
    buy: "Buy",
    hold: "Hold",
    sell: "Sell",
    strong_sell: "Strong Sell",
  };

  return (
    <div className="min-h-screen bg-background">
      <CandlestickBackground />
      <Navbar />

      <div className="container mx-auto px-4 sm:px-6 py-8 sm:py-12 relative z-10">
        {/* Header */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mb-6">
          <div className="flex items-center gap-2 mb-2">
            <BarChart3 className="w-4 h-4 text-primary" strokeWidth={1.5} />
            <span className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Live Data + Kaia AI</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tighter">
            Live <span className="text-primary">Market</span>
          </h1>
          <p className="text-muted-foreground mt-2">Market prices, charts & Kaia's smart tips. Checks for updates every second.</p>
        </motion.div>

        {/* Split layout: chart left, Kaia right */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* LEFT: Search + Chart + Tip */}
          <div className="lg:col-span-2 space-y-6">
            {/* Search */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <MarketSearch onSelect={setActiveTicker} placeholder="Search stocks, crypto, forex or indices" />
            </motion.div>

            {/* Popular Tickers */}
            <div className="flex flex-wrap gap-2">
              {POPULAR_TICKERS.map(t => (
                <button
                  key={t.symbol}
                  onClick={() => setActiveTicker(t.symbol)}
                  className={`px-3 py-2 rounded-lg text-xs sm:text-sm font-medium transition-all ${
                    activeTicker === t.symbol
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary/50 text-muted-foreground hover:text-foreground hover:bg-secondary border border-border/30"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Price Header */}
            {chartData && !error && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="glass-card p-5 sm:p-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <div className="text-xs text-muted-foreground font-mono mb-1">
                        {chartData.symbol} | <a className="text-primary underline" href={`https://www.google.com/finance/quote/${encodeURIComponent(chartData.symbol)}`} target="_blank" rel="noreferrer">Google Finance</a>
                      </div>
                    <div className="text-3xl sm:text-4xl font-bold tracking-tight font-mono">
                      {chartData.currency === "INR" ? "₹" : "$"}{price.toFixed(2)}
                    </div>
                    <div className={`flex items-center gap-2 mt-2 text-base font-medium ${isPositive ? "text-green-500" : "text-red-500"}`}>
                      {isPositive ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                      <span>{isPositive ? "+" : ""}{change.toFixed(2)} ({isPositive ? "+" : ""}{changePercent.toFixed(2)}%)</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 sm:gap-4 text-xs">
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <DollarSign className="w-3.5 h-3.5" />
                      <span>Prev: {prevClose.toFixed(2)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-muted-foreground">
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Vol: {(totalVolume / 1e6).toFixed(1)}M</span>
                    </div>
                    {lastUpdated && (
                      <div className="flex items-center gap-1.5 text-muted-foreground">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Checked {lastUpdated.toLocaleTimeString()}{chartData.regularMarketTime ? ` ? Quote ${new Date(chartData.regularMarketTime * 1000).toLocaleTimeString()}` : ""}</span>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {/* Chart */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="glass-card p-4 sm:p-6"
            >
              {loading && !chartData && (
                <div className="h-[350px] flex items-center justify-center text-muted-foreground">
                  <RefreshCw className="w-6 h-6 animate-spin mr-2" /> Loading chart...
                </div>
              )}
              {error && (
                <div className="h-[350px] flex items-center justify-center text-destructive">
                  {error}. Try a different ticker.
                </div>
              )}
              {chartData && !error && (
                <div className="h-[300px] sm:h-[400px]">
                  <Line data={chartConfig} options={chartOptions} />
                </div>
              )}
            </motion.div>

            {/* Kaia's Tip */}
            {chartData && !error && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="glass-card p-5 sm:p-6"
              >
                <div className="flex items-center gap-2 mb-3">
                  <Sparkles className="w-4 h-4 text-primary" />
                  <h3 className="font-semibold text-sm">Kaia's Take on {chartData.symbol}</h3>
                  {tipLoading && <RefreshCw className="w-3 h-3 animate-spin text-muted-foreground" />}
                </div>

                {!tip && !tipLoading && (
                  <p className="text-sm text-muted-foreground">{tipError || "Waiting for market analysis."}</p>
                )}

                {tip && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold uppercase border ${actionStyles[tip.action] || actionStyles.hold}`}>
                        {actionLabels[tip.action] || "Hold"}
                      </span>
                      {tip.confidence && (
                        <span className={`px-3 py-1 rounded-full text-xs font-medium border capitalize ${
                          tip.confidence === "high" ? "bg-primary/15 text-primary border-primary/30" :
                          tip.confidence === "medium" ? "bg-secondary/50 text-foreground border-border/40" :
                          "bg-muted/40 text-muted-foreground border-border/30"
                        }`}>
                          Confidence: {tip.confidence}
                        </span>
                      )}
                      <span className="px-3 py-1 rounded-full text-xs font-medium bg-secondary/50 border border-border/40 text-muted-foreground capitalize">
                        Sentiment: {tip.sentiment}
                      </span>
                    </div>
                    {(tip.entry != null || tip.stop != null || tip.target != null) && (
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="rounded-lg border border-border/40 bg-secondary/30 p-2">
                          <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-mono">Entry</div>
                          <div className="font-mono font-semibold text-foreground">{tip.entry?.toFixed(2) ?? "—"}</div>
                        </div>
                        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-2">
                          <div className="text-[10px] uppercase tracking-wider text-red-500/80 font-mono">Stop</div>
                          <div className="font-mono font-semibold text-red-500">{tip.stop?.toFixed(2) ?? "—"}</div>
                        </div>
                        <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-2">
                          <div className="text-[10px] uppercase tracking-wider text-green-500/80 font-mono">Target</div>
                          <div className="font-mono font-semibold text-green-500">{tip.target?.toFixed(2) ?? "—"}</div>
                        </div>
                      </div>
                    )}
                    <p className="text-sm text-foreground leading-relaxed">{tip.take}</p>
                    {[["Price action", tip.price_action], ["News impact", tip.news_impact], ["Sentiment reasoning", tip.sentiment_reason]].map(([label, value]) => value && (
                      <div key={label} className="text-xs text-muted-foreground"><span className="font-semibold text-foreground">{label} </span>{value}</div>
                    ))}
                    <div className="text-xs text-muted-foreground border-t border-border/30 pt-2">
                      <span className="font-semibold text-foreground">Decision context </span>{tip.move_reason}
                    </div>
                    {tip.headlines && tip.headlines.length > 0 && (
                      <div className="pt-2 border-t border-border/30">
                        <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground mb-2">
                          <Newspaper className="w-3 h-3" /> Latest headlines
                        </div>
                        <a className="text-xs text-primary underline" href={`https://news.google.com/search?q=${encodeURIComponent(`${chartData.symbol} market`)}`} target="_blank" rel="noreferrer">View on Google News</a>
                        <ul className="space-y-1">
                          {tip.headlines.slice(0, 4).map((h, i) => (
                            <li key={i} className="text-xs text-muted-foreground leading-relaxed">
                              • {tip.news_sources?.[i]?.link ? (
                                <a href={tip.news_sources[i].link!} target="_blank" rel="noreferrer" className="underline hover:text-primary">{h}</a>
                              ) : h}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </div>

          {/* RIGHT: Kaia Chat */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="lg:col-span-1"
          >
            <div className="lg:sticky lg:top-20">
              <div className="flex items-center gap-2 mb-3">
                <Heart className="w-4 h-4 text-primary" />
                <h2 className="font-semibold text-sm">Chat with Kaia</h2>
              </div>
              <DreamGirlChat />
            </div>
          </motion.div>
        </div>
      </div>

      <Footer />
    </div>
  );
};

export default LiveMarket;
