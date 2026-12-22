import { Buffer } from "node:buffer";

const PROVIDERS = {
  lovable: { label: "Lovable AI", key: "LOVABLE_API_KEY", model: "google/gemini-3-flash-preview", modelEnv: "LOVABLE_MODEL" },
  openai: { label: "OpenAI", key: "OPENAI_API_KEY", model: "gpt-4o-mini", modelEnv: "OPENAI_MODEL" },
  gemini: { label: "Google Gemini", key: "GEMINI_API_KEY", model: "gemini-3.8-flash", modelEnv: "GEMINI_MODEL" },
  anthropic: { label: "Anthropic Claude", key: "ANTHROPIC_API_KEY", model: "claude-sonnet-4-5-20250929", modelEnv: "ANTHROPIC_MODEL" },
};

function providerKey(provider, env) {
  const names = provider === "gemini"
    ? ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"]
    : [PROVIDERS[provider].key];
  return names.map(name => env[name]?.trim()).find(Boolean);
}

export function availableProviders(env = process.env) {
  return Object.entries(PROVIDERS).filter(([id]) => Boolean(providerKey(id, env)))
    .map(([id, p]) => ({ id, label: p.label }));
}

export function selectProvider(requested, env = process.env, forTip = false) {
  const available = availableProviders(env).map(p => p.id);
  if (requested && requested !== "auto") return available.includes(requested) ? requested : null;
  const preferred = forTip ? env.AI_TIP_PROVIDER || env.AI_DEFAULT_PROVIDER : env.AI_DEFAULT_PROVIDER;
  return available.includes(preferred) ? preferred : available.includes("openai") ? "openai" : available[0] || null;
}

function parseFile(file) {
  if (!file?.data) return null;
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(file.data);
  if (!match || match[2].length > 4_100_000) throw new Error("Unsupported or oversized attachment");
  const mime = match[1].toLowerCase();
  if (["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"].includes(mime)) {
    return { mime, data: match[2], url: file.data, name: String(file.name || "attachment").slice(0, 100) };
  }
  if (mime.startsWith("text/") || mime === "application/json") {
    return { text: Buffer.from(match[2], "base64").toString("utf8").slice(0, 16000) };
  }
  throw new Error("Use an image, PDF, or text attachment");
}

function normalizedMessages(messages, file, provider) {
  const result = messages.map(m => ({ role: m.role, content: m.content }));
  const last = result.at(-1);
  if (!file || !last || last.role !== "user") return result;
  if (file.text != null) { last.content += `\n\n[Attachment]\n${file.text}`; return result; }
  if (provider === "gemini" || provider === "anthropic") return result;
  const attachment = file.mime === "application/pdf"
    ? { type: "file", file: { filename: file.name.endsWith(".pdf") ? file.name : `${file.name}.pdf`, file_data: file.url } }
    : { type: "image_url", image_url: { url: file.url } };
  if (provider === "lovable" && file.mime === "application/pdf") throw new Error("PDF attachments require OpenAI, Gemini, or Claude");
  last.content = [{ type: "text", text: last.content || "Analyze the attachment." }, attachment];
  return result;
}

function providerBody(provider, model, system, messages, file, stream) {
  const normalized = normalizedMessages(messages, file, provider);
  if (provider === "gemini") {
    const contents = normalized.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content || " " }] }));
    if (file && file.text == null && contents.length && normalized.at(-1)?.role === "user") {
      contents.at(-1).parts.push({ inlineData: { mimeType: file.mime, data: file.data } });
    }
    return { systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: 2048 } };
  }
  if (provider === "anthropic") {
    if (file && file.text == null && normalized.at(-1)?.role === "user") {
      const last = normalized.at(-1);
      const block = { type: file.mime === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: file.mime, data: file.data } };
      last.content = [block, { type: "text", text: last.content || "Analyze the attachment." }];
    }
    return { model, system, messages: normalized, max_tokens: 2048, stream };
  }
  return { model, messages: [{ role: "system", content: system }, ...normalized], stream };
}

function eventText(provider, event) {
  if (provider === "anthropic") return event.type === "content_block_delta" ? event.delta?.text || "" : "";
  if (provider === "gemini") return (event.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  return event.choices?.[0]?.delta?.content || "";
}

function normalizeStream(body, provider) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const emit = (controller, data) => controller.enqueue(encoder.encode(`data: ${data}\n\n`));
  return new ReadableStream({
    async pull(controller) {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = buffer.split(/\r?\n/);
        buffer = done ? "" : lines.pop() || "";
        let emitted = false;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          let event;
          try { event = JSON.parse(data); } catch { continue; }
          if (event.type === "error" || event.error) throw new Error("AI stream failed");
          const text = eventText(provider, event);
          if (text) { emit(controller, JSON.stringify({ choices: [{ delta: { content: text } }] })); emitted = true; }
        }
        if (done) { emit(controller, "[DONE]"); controller.close(); return; }
        if (emitted) return;
      }
    },
    cancel() { return reader.cancel(); },
  });
}

export async function callModel({ provider, system, messages, file, stream = false, env = process.env }) {
  const config = PROVIDERS[provider];
  if (!config || !providerKey(provider, env)) throw new Error("AI provider is not configured");
  const model = env[config.modelEnv] || config.model;
  const attachment = parseFile(file);
  let url, headers;
  if (provider === "gemini") {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`;
    headers = { "x-goog-api-key": providerKey(provider, env) };
  } else if (provider === "anthropic") {
    url = "https://api.anthropic.com/v1/messages";
    headers = { "x-api-key": env[config.key], "anthropic-version": "2023-06-01" };
  } else {
    url = provider === "lovable" ? "https://ai.gateway.lovable.dev/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
    headers = { Authorization: `Bearer ${env[config.key]}` };
  }
  const options = {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(providerBody(provider, model, system, messages, attachment, stream)),
    signal: AbortSignal.timeout(stream ? 45000 : 12000),
  };
  let response = await fetch(url, options);
  if (provider === "gemini" && response.status === 404 && model !== config.model) {
    await response.body?.cancel();
    const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`;
    response = await fetch(fallbackUrl, options);
  }
  if (response.status === 429) {
    const detail = await response.json().catch(() => ({}));
    if (detail.error?.code === "insufficient_quota") throw new Error("OpenAI API quota exhausted. Check your API billing and usage limits.");
    const retry = response.headers.get("retry-after");
    throw new Error(`AI rate limit reached. ${retry && /^\d+$/.test(retry) ? `Try again in ${retry} seconds.` : "Please try again shortly."}`);
  }
  if (!response.ok) throw new Error(`AI provider returned ${response.status}`);
  if (stream) {
    if (!response.body) throw new Error("AI provider returned an empty response");
    return normalizeStream(response.body, provider);
  }
  const data = await response.json();
  if (provider === "gemini") return (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
  if (provider === "anthropic") return (data.content || []).filter(p => p.type === "text").map(p => p.text).join("");
  return data.choices?.[0]?.message?.content || "";
}
