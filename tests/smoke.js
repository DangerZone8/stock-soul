import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const port = 4174;
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", chunk => { output += chunk; });
child.stderr.on("data", chunk => { output += chunk; });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode != null) throw new Error(`Vite exited: ${output}`);
    try { const response = await fetch(base); if (response.ok) { ready = true; break; } } catch { /* Starting. */ }
    await delay(200);
  }
  assert.ok(ready, `Vite did not start: ${output}`);
  const page = await fetch(`${base}/live`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="root"/);
  const providers = await fetch(`${base}/api/ai-providers`);
  assert.equal(providers.status, 200);
  assert.ok(Array.isArray((await providers.json()).providers));
  assert.equal((await fetch(`${base}/api/market?symbol=..%2Fbad`)).status, 400);
  for (const path of ["kaia-chat", "kaia-tip"]) {
    const response = await fetch(`${base}/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(response.status, 400);
  }
  if (process.argv.includes("--live")) {
    const response = await fetch(`${base}/api/market?symbol=AAPL`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).symbol, "AAPL");
  }
  console.log("Vite route and API smoke checks passed.");
} finally { child.kill(); }
