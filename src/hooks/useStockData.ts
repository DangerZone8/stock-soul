import { useEffect, useState } from "react";
import { fetchMarketQuotes, type MarketQuote } from "@/lib/market";

export default function useStockData(symbol: string) {
  const [data, setData] = useState<MarketQuote | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const quotes = await fetchMarketQuotes([symbol]);
      if (!active) return;
      if (quotes[0]?.regularMarketPrice != null) { setData(quotes[0]); setError(null); }
      else { setData(null); setError(new Error("Quote unavailable")); }
      setLoading(false);
    };
    setLoading(true);
    refresh();
    const interval = setInterval(refresh, 1000);
    return () => { active = false; clearInterval(interval); };
  }, [symbol]);
  return { data, loading, error };
}
