export interface MarketQuote {
  symbol: string;
  currency?: string;
  regularMarketPrice?: number;
  unavailable?: boolean;
}

export async function fetchMarketQuotes(symbols: string[]): Promise<MarketQuote[]> {
  const unique = [...new Set(symbols)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 30) batches.push(unique.slice(i, i + 30));
  const results = await Promise.all(batches.map(async batch => {
    try {
      const response = await fetch(`/api/market?symbols=${encodeURIComponent(batch.join(","))}`);
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data.quotes) ? data.quotes as MarketQuote[] : [];
    } catch { return []; }
  }));
  return results.flat();
}
