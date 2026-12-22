import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { handleMarket } from "./market.js";
import { handleChat, handleTip, handleProviders } from "./kaia.js";

export function localApi(env: NodeJS.ProcessEnv): Plugin {
  const handlers: Record<string, (request: Request) => Response | Promise<Response>> = {
    "/api/market": handleMarket,
    "/api/kaia-chat": request => handleChat(request, env),
    "/api/kaia-tip": request => handleTip(request, env),
    "/api/ai-providers": request => handleProviders(request, env),
  };
  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = new URL(req.url || "/", "http://localhost");
    const handler = handlers[url.pathname];
    if (!handler) { next(); return; }
    try {
      const init: RequestInit & { duplex?: "half" } = { method: req.method };
      if (req.method !== "GET" && req.method !== "HEAD") {
        init.body = Readable.toWeb(req) as ReadableStream;
        init.duplex = "half";
      }
      const response = await handler(new Request(url, init));
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      if (!response.body) { res.end(); return; }
      const stream = Readable.fromWeb(response.body as any);
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    } catch {
      if (!res.headersSent) { res.statusCode = 500; res.end('{"error":"Request failed"}'); }
      else res.destroy();
    }
  };
  return { name: "stock-soul-local-api", configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); } };
}
