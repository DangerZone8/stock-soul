import { useEffect, useRef, useState } from "react";
import { useCryptoStream } from "@/hooks/useCryptoStream";

const SYMBOLS = ["AAPL", "TSLA", "NVDA", "SPY", "AMZN", "MSFT", "GOOGL", "META", "BTC-USD", "ETH-USD", "QQQ", "AMD"];

interface TickerQuote {
  symbol: string;
  currency?: string;
  regularMarketPrice?: number;
  previousClose?: number;
  unavailable?: boolean;
}

export function TickerTape() {
  const cryptoPrices = useCryptoStream();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [quotes, setQuotes] = useState<Record<string, TickerQuote>>({});

  useEffect(() => {
    let active = true;
    let fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const response = await fetch(`/api/market?symbols=${encodeURIComponent(SYMBOLS.join(","))}`);
        if (!response.ok) return;
        const data = await response.json();
        if (active && Array.isArray(data.quotes)) {
          setQuotes(Object.fromEntries(data.quotes.map((quote: TickerQuote) => [quote.symbol, quote])));
        }
      } catch { /* Keep the last available quotes. */ }
      finally { fetching = false; }
    };
    refresh();
    const interval = setInterval(refresh, 1000);
    return () => { active = false; clearInterval(interval); };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let animationId: number;
    let pos = 0;
    let lastTime = 0;
    const animate = (time: number) => {
      if (lastTime) pos -= Math.min(time - lastTime, 50) * 0.03;
      lastTime = time;
      if (Math.abs(pos) >= el.scrollWidth / 2) pos = 0;
      el.style.transform = `translateX(${pos}px)`;
      animationId = requestAnimationFrame(animate);
    };
    animationId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationId);
  }, []);

  return (
    <div className="w-full overflow-hidden bg-card/30 border-b border-border/30 py-2.5 backdrop-blur-md">
      <div ref={scrollRef} className="flex whitespace-nowrap gap-8">
        {[...SYMBOLS, ...SYMBOLS].map((symbol, index) => {
          const quote = quotes[symbol];
          const price = cryptoPrices[symbol] ?? quote?.regularMarketPrice;
          const previous = quote?.previousClose;
          const change = price != null && previous ? (price / previous - 1) * 100 : null;
          const label = symbol.replace(/-USD$/, "");
          const formatted = price == null ? "—" : new Intl.NumberFormat("en-US", {
            style: "currency", currency: quote?.currency || "USD", maximumFractionDigits: 2,
          }).format(price);
          return (
            <span key={`${symbol}-${index}`} aria-hidden={index >= SYMBOLS.length || undefined}
              className="font-mono text-xs flex items-center gap-1.5 shrink-0">
              <span className="text-muted-foreground font-semibold">{label}</span>
              <span className="text-foreground/60">{formatted}</span>
              {change != null && <span className={change >= 0 ? "ticker-positive" : "ticker-negative"}>
                {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(2)}%
              </span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
