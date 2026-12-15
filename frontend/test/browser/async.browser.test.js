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
      const requestPath = decodeURIComponent(url.pathname);
      const filePath = resolve(frontendRoot, "." + requestPath);
      const fromRoot = relative(frontendRoot, filePath);
      if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, {
        "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream",
        "cache-control": "no-store"
      });
      response.end(body);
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

test("Chromium verifies async loading, retry, DOM child forwarding and error-boundary recovery", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    await page.goto(server.url + "/test/browser/async.fixture.html");
    await page.waitForFunction(() => window.__vundekaAsyncReady === true);

    assert.equal(await page.getByRole("status").textContent(), "Loading module");
    assert.deepEqual(await page.evaluate(() => window.__asyncChildLifecycle), []);
    await page.getByRole("button", { name: /Retry: Module download failed/ }).waitFor();
    assert.equal(await page.locator("#boundary-retry").isVisible(), true);
    assert.deepEqual(await page.evaluate(() => window.__asyncChildLifecycle), []);

    await page.locator("#async-retry").click();
    await page.locator("#async-loaded").waitFor();
    assert.equal(await page.locator("#async-loaded").textContent(), "Loaded component child");
    assert.equal(await page.evaluate(() => window.__loaderAttempts), 2);
    assert.deepEqual(await page.evaluate(() => window.__asyncChildLifecycle), ["mounted"]);

    await page.locator("#boundary-retry").click();
    await page.locator("#boundary-recovered").waitFor();
    assert.equal(await page.locator("#boundary-recovered").textContent(), "Boundary recovered");
    assert.deepEqual(browserErrors, []);

    await page.evaluate(() => window.__vundekaAsyncView.dispose());
    assert.equal(await page.locator("#app").textContent(), "");
    assert.deepEqual(await page.evaluate(() => window.__asyncChildLifecycle), ["mounted", "unmounted"]);
    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
