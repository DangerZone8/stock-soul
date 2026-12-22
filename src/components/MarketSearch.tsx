import { useEffect, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";

interface Result { symbol: string; name: string; exchange: string; type: string; }

export function MarketSearch({ onSelect, placeholder }: { onSelect: (symbol: string) => void; placeholder: string }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = query.trim();
    setResults([]); setError(""); setActive(-1);
    if (q.length < 2) { setLoading(false); return; }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/market?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search is temporarily unavailable.");
        const data = await response.json();
        if (!controller.signal.aborted) setResults(Array.isArray(data.quotes) ? data.quotes : []);
      } catch {
        if (!controller.signal.aborted) setError("Search is temporarily unavailable. Enter an exact ticker to continue.");
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  const select = (symbol: string) => {
    onSelect(symbol); setQuery(""); setResults([]); setOpen(false); inputRef.current?.blur();
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (!q) return;
    if (active >= 0 && results[active]) { select(results[active].symbol); return; }
    const exact = results.find(result => result.symbol.toUpperCase() === q.toUpperCase());
    if (exact) { select(exact.symbol); return; }
    if (results[0]) { select(results[0].symbol); return; }
    if (/^[A-Z0-9^][A-Z0-9.\-=^_:]{0,39}$/.test(q)) { select(q); return; }
    setOpen(true);
  };

  return (
    <form onSubmit={submit} className="relative" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
    }}>
      <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
      <input ref={inputRef} value={query} onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setOpen(true); }}
        role="combobox" aria-label="Search markets" aria-expanded={open && !!query.trim()} aria-controls="market-search-results"
        onKeyDown={event => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "ArrowDown" && results.length) { event.preventDefault(); setOpen(true); setActive(i => Math.min(i + 1, results.length - 1)); }
          if (event.key === "ArrowUp" && results.length) { event.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
        }} placeholder={placeholder}
        className="w-full h-14 pl-12 pr-12 rounded-xl bg-secondary/50 border border-border/50 text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40" />
      {loading && <RefreshCw className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground" />}
      {open && query.trim().length >= 2 && (results.length > 0 || error) && (
        <div id="market-search-results" role="listbox" className="absolute z-30 mt-1 w-full max-h-72 overflow-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-lg">
          {results.map((result, index) => <button type="button" key={`${result.symbol}-${result.exchange}`} onClick={() => select(result.symbol)}
            className={`w-full flex items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted ${index === active ? "bg-muted" : ""}`}>
            <span className="font-mono font-semibold text-primary">{result.symbol}</span>
            <span className="min-w-0 flex-1 truncate">{result.name}</span>
            <span className="text-xs text-muted-foreground">{result.exchange}</span>
          </button>)}
          {error && <p className="px-4 py-3 text-xs text-muted-foreground">{error}</p>}
        </div>
      )}
    </form>
  );
}
