import { useState, useRef, useEffect } from "react";
import { motion } from "framer-motion";
import { Send, Heart, Sparkles, Bot, Paperclip, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useToast } from "@/hooks/use-toast";

type KaiaMode = "flirty" | "default" | "savage" | null;

interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
}

interface UploadedFile {
  name: string;
  type: string;
  dataUrl: string;
}

interface AiProvider { id: string; label: string; }

const INITIAL_MESSAGES: Message[] = [
  {
    id: "1",
    role: "assistant",
    content: "Hey there 🔥 I'm Kaia — your Stock Empire AI sidekick. What's the move today?",
  },
];

const storageKey = (context?: string) => `kaia-chat-${context || "default"}`;

export function DreamGirlChat({ context, portfolio }: { context?: "investor" | "live"; portfolio?: string } = {}) {
  // Kaia shares memory across all tabs/contexts via a single storage key
  const [messages, setMessages] = useState<Message[]>(() => {
    if (typeof window === "undefined") return INITIAL_MESSAGES;
    try {
      const stored = localStorage.getItem(storageKey("global"));
      if (stored) {
        const parsed = JSON.parse(stored) as Message[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch { /* ignore */ }
    return INITIAL_MESSAGES;
  });
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [mode, setMode] = useState<KaiaMode>(null);
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [attachedFile, setAttachedFile] = useState<UploadedFile | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ai-providers", { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Unavailable"); return response.json(); })
      .then(data => {
        if (controller.signal.aborted) return;
        setProviders(Array.isArray(data.providers) ? data.providers : []);
        setProvider(data.defaultProvider || "");
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setProvidersLoaded(true); });
    return () => controller.abort();
  }, []);

  // Persist messages globally so Kaia remembers across tabs/pages
  useEffect(() => {
    try { localStorage.setItem(storageKey("global"), JSON.stringify(messages.slice(-80))); } catch { /* ignore */ }
  }, [messages]);

  // Live sync messages across tabs in the same browser
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey("global") && e.newValue) {
        try { setMessages(JSON.parse(e.newValue)); } catch { /* ignore */ }
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isTyping]);

  const handleModeChange = (newMode: KaiaMode) => {
    if (newMode === mode) return;
    const prevMode = mode;
    setMode(newMode);
    if (prevMode !== null) {
      const labels: Record<string, string> = {
        flirty: "Flirty 💋",
        default: "Default 🤝",
        savage: "Savage 🔥",
      };
      setMessages((prev) => [
        ...prev,
        {
          id: `mode-${Date.now()}`,
          role: "system",
          content: `Switching to ${labels[newMode!]} mode…`,
        },
      ]);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2.8 * 1024 * 1024) {
      toast({ title: "File too large", description: "Maximum attachment size is 2.8 MB.", variant: "destructive" });
      return;
    }
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const fallbackTypes: Record<string, string> = { txt: "text/plain", csv: "text/csv", json: "application/json", md: "text/markdown",
      pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
    if (!fallbackTypes[extension]) {
      toast({ title: "Unsupported attachment", description: "Choose an image, PDF, or text file.", variant: "destructive" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const mime = fallbackTypes[extension];
      setAttachedFile({
        name: file.name,
        type: mime,
        dataUrl: String(reader.result).replace(/^data:[^;]*;/, `data:${mime};`),
      });
    };
    reader.readAsDataURL(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSend = async () => {
    if ((!input.trim() && !attachedFile) || isTyping || !mode) return;

    const fileInfo = attachedFile;
    const userText = input.trim();

    let displayContent = userText;
    if (fileInfo) {
      displayContent = userText
        ? `📎 ${fileInfo.name}\n\n${userText}`
        : `📎 ${fileInfo.name}`;
    }

    const userMsg: Message = {
      id: Date.now().toString(),
      role: "user",
      content: displayContent,
    };

    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput("");
    setAttachedFile(null);
    setIsTyping(true);

    const apiMessages = newMessages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role, content: m.content }));

    let assistantContent = "";

    try {
      const chatUrl = "/api/kaia-chat";

      const body: any = { messages: apiMessages, mode, context, portfolio, provider };
      if (fileInfo) {
        body.file = {
          name: fileInfo.name,
          type: fileInfo.type,
          data: fileInfo.dataUrl,
        };
      }

      const resp = await fetch(chatUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Error ${resp.status}`);
      }

      if (!resp.body) throw new Error("No response body");

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamDone = false;

      while (!streamDone) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex: number;
        while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
          let line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);

          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (line.startsWith(":") || line.trim() === "") continue;
          if (!line.startsWith("data: ")) continue;

          const jsonStr = line.slice(6).trim();
          if (jsonStr === "[DONE]") {
            streamDone = true;
            break;
          }

          try {
            const parsed = JSON.parse(jsonStr);
            const content = parsed.choices?.[0]?.delta?.content as string | undefined;
            if (content) {
              assistantContent += content;
              const updatedContent = assistantContent;
              setMessages((prev) => {
                const last = prev[prev.length - 1];
                if (last?.role === "assistant" && last.id === "streaming") {
                  return prev.map((m, i) =>
                    i === prev.length - 1 ? { ...m, content: updatedContent } : m
                  );
                }
                return [
                  ...prev,
                  { id: "streaming", role: "assistant", content: updatedContent },
                ];
              });
            }
          } catch {
            buffer = line + "\n" + buffer;
            break;
          }
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === "streaming" ? { ...m, id: Date.now().toString() } : m
        )
      );
    } catch (e: any) {
      console.error("Kaia chat error:", e);
      toast({
        title: "Kaia is unavailable",
        description: e.message || "Could not reach AI. Try again.",
        variant: "destructive",
      });
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
    } finally {
      setIsTyping(false);
    }
  };

  const modes: { key: KaiaMode; label: string }[] = [
    { key: "flirty", label: "Flirty 💋" },
    { key: "default", label: "Default 🤝" },
    { key: "savage", label: "Savage 🔥" },
  ];

  return (
    <div className="glass-card flex flex-col h-[calc(100vh-16rem)] sm:h-[600px] max-w-2xl w-full">
      {/* Header */}
      <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-border/30">
        <div className="relative">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary/30 to-primary/10 border border-primary/30 flex items-center justify-center">
            <Heart className="w-4 h-4 text-primary" strokeWidth={1.5} />
          </div>
          <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-primary border-2 border-card" />
        </div>
        <div className="flex-1">
          <div className="font-semibold text-sm">Kaia</div>
          <div className="text-[10px] text-primary font-mono flex items-center gap-1">
            <Sparkles className="w-2.5 h-2.5" />
            Online • Watching markets
          </div>
        </div>
      </div>

      {/* Mode Toggle */}
      <div className="px-3 sm:px-4 pt-3 pb-1">
        {providers.length > 0 ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
            AI provider
            <select value={provider} onChange={e => setProvider(e.target.value)} disabled={isTyping}
              className="rounded-md bg-background border border-border px-2 py-1 text-foreground">
              {providers.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        ) : providersLoaded && <p className="text-xs text-muted-foreground mb-2">AI is unavailable until a provider is configured.</p>}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-muted/50 border border-border/30">
          {modes.map((m) => (
            <button
              key={m.key}
              onClick={() => handleModeChange(m.key)}
              className={`flex-1 px-2 py-2.5 sm:py-2 rounded-lg text-xs font-mono transition-all ${
                mode === m.key
                  ? "bg-primary text-primary-foreground shadow-md"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        {!mode && (
          <p className="text-[10px] text-muted-foreground text-center mt-1.5 font-mono animate-pulse">
            Select a mode to start chatting
          </p>
        )}
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 sm:space-y-4">
        {messages.map((msg) =>
          msg.role === "system" ? (
            <motion.div key={msg.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center">
              <span className="text-[10px] font-mono text-muted-foreground bg-muted/50 px-3 py-1 rounded-full">
                {msg.content}
              </span>
            </motion.div>
          ) : (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] sm:max-w-[80%] px-3 sm:px-4 py-2.5 sm:py-3 rounded-2xl text-sm leading-relaxed ${
                  msg.role === "user"
                    ? "bg-primary text-primary-foreground rounded-br-md whitespace-pre-wrap"
                    : "bg-secondary text-secondary-foreground rounded-bl-md"
                }`}
              >
                {msg.role === "assistant" ? (
                  <div className="prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-headings:my-2 prose-strong:text-foreground prose-code:text-primary prose-code:bg-muted/60 prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:before:content-none prose-code:after:content-none prose-pre:bg-muted/60 prose-pre:text-foreground">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  <span className="whitespace-pre-wrap">{msg.content}</span>
                )}
              </div>
            </motion.div>
          )
        )}

        {isTyping && !messages.some((m) => m.id === "streaming") && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-muted-foreground">
            <Bot className="w-4 h-4" strokeWidth={1.5} />
            <div className="flex gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: "0ms" }} />
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: "150ms" }} />
              <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: "300ms" }} />
            </div>
          </motion.div>
        )}
      </div>

      {/* Attached file preview */}
      {attachedFile && (
        <div className="px-3 sm:px-4 pb-1">
          <div className="flex items-center gap-2 bg-muted/50 border border-border/30 rounded-lg px-3 py-2 text-xs">
            <Paperclip className="w-3 h-3 text-primary" />
            <span className="truncate flex-1 text-foreground">{attachedFile.name}</span>
            <button onClick={() => setAttachedFile(null)} className="text-muted-foreground hover:text-foreground p-1">
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Input */}
      <div className="p-3 sm:p-4 border-t border-border/30">
        <form
          onSubmit={(e) => { e.preventDefault(); handleSend(); }}
          className="flex gap-2 items-center"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.csv,.txt,.json,.md"
            onChange={handleFileSelect}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!mode}
            className="p-3 rounded-xl text-muted-foreground hover:text-primary hover:bg-muted/50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
            title="Attach file"
          >
            <Paperclip className="w-5 h-5" strokeWidth={1.5} />
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={mode ? "Talk to Kaia..." : "Select a mode first..."}
            disabled={!mode}
            className="flex-1 bg-muted/50 border border-border/50 rounded-xl px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed min-h-[44px]"
          />
          <button
            type="submit"
            disabled={(!input.trim() && !attachedFile) || isTyping || !mode || !provider}
            className="btn-terminal px-4 disabled:opacity-30 disabled:cursor-not-allowed min-w-[44px] min-h-[44px] flex items-center justify-center"
          >
            <Send className="w-5 h-5" strokeWidth={1.5} />
          </button>
        </form>
        <p className="text-[10px] text-muted-foreground mt-2 text-center font-mono">
          Powered by AI • Kaia is loyal to Rudra 💚
        </p>
      </div>
    </div>
  );
}
