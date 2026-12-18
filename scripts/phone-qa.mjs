import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { createApp } from "../server/index.js";

// Temporary phone QA instance: no persistent data and no LAN listener.
const host = "127.0.0.1";
const port = 5187;
let api;
let web;
let expiry;
let stopping = false;

async function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(expiry);
  if (api) {
    const closed = api.close();
    api.server.closeAllConnections();
    await closed;
  }
  await web?.close();
}

process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

try {
  api = createApp({ dbPath: ":memory:", enableTicker: false });
  await new Promise((resolve, reject) => {
    api.server.once("error", reject);
    api.server.listen(0, host, resolve);
  });

  web = await createServer({
    cacheDir: await mkdtemp(join(tmpdir(), "vansaathi-phone-qa-")),
    server: {
      host, port, strictPort: true,
      proxy: { "/api": { target: `http://${host}:${api.server.address().port}`, changeOrigin: true } }
    }
  });
  await web.listen();
  console.log("Phone QA is ready. Data is fictional and stored only in memory.");
  console.log(`PC: http://${host}:${port}/ | Android: forward USB port ${port} to ${host}:${port}, then open http://localhost:${port}/`);
  console.log("Press Ctrl+C to stop. The preview closes automatically after 30 minutes.");
  expiry = setTimeout(() => void stop(), 30 * 60 * 1000);
} catch (error) {
  console.error(`Could not start the phone preview: ${error.message}`);
  process.exitCode = 1;
  await stop();
}
