import { useEffect, useState } from "react";

export function useCryptoStream() {
  const [prices, setPrices] = useState<Record<string, number>>({});
  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    const connect = () => {
      if (stopped) return;
      socket = new WebSocket("wss://advanced-trade-ws.coinbase.com");
      socket.onopen = () => {
        socket?.send(JSON.stringify({ type: "subscribe", product_ids: ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD"], channel: "ticker" }));
        socket?.send(JSON.stringify({ type: "subscribe", channel: "heartbeats" }));
      };
      socket.onmessage = event => {
        try {
          const data = JSON.parse(event.data);
          if (data.channel !== "ticker") return;
          const updates: Record<string, number> = {};
          for (const item of data.events || []) for (const ticker of item.tickers || []) {
            const price = Number(ticker.price);
            if (ticker.product_id && Number.isFinite(price) && price > 0) updates[ticker.product_id] = price;
          }
          if (Object.keys(updates).length) setPrices(previous => ({ ...previous, ...updates }));
        } catch { /* Ignore non-ticker messages. */ }
      };
      socket.onclose = () => { if (!stopped) retry = setTimeout(connect, 3000); };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => { stopped = true; clearTimeout(retry); socket?.close(); };
  }, []);
  return prices;
}
