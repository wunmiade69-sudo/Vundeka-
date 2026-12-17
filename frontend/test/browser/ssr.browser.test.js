import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, relative, isAbsolute, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

async function startFixtureServer() {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      const filePath = resolve(frontendRoot, "." + decodeURIComponent(url.pathname));
      const fromRoot = relative(frontendRoot, filePath);
      if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      response.writeHead(200, {
        "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream",
        "cache-control": "no-store"
      });
      response.end(await readFile(filePath));
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolveServer, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveServer);
  });
  const address = server.address();
  return {
    url: "http://127.0.0.1:" + address.port,
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("Chromium hydrates server markup without replacing nodes and activates event handlers", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.url + "/test/browser/ssr.fixture.html");
    await page.waitForFunction(() => window.__ssrReady === true);

    assert.equal(await page.locator("#ssr-action").textContent(), "Count: 2");
    assert.equal(await page.evaluate(() =>
      document.querySelector("#ssr-action") === window.__ssrServerNode
    ), true);
    assert.equal(await page.evaluate(() => window.__ssrView.wasHydrated), true);
    assert.equal(await page.evaluate(() => window.__ssrView.hydrationStatus), "hydrated");

    await page.locator("#ssr-action").click();
    assert.equal(await page.locator("#ssr-action").textContent(), "Count: 3");
    assert.equal(await page.evaluate(() =>
      document.querySelector("#ssr-action") === window.__ssrServerNode
    ), true);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
