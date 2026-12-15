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

test("Chromium runs a compiled Vundeka component tree through the frontend renderer", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    await page.goto(server.url + "/test/browser/compiler.fixture.html");
    await page.waitForFunction(() => window.__compiledReady === true);

    assert.equal(await page.getByRole("heading", { name: "Compiled Vundeka app" }).count(), 1);
    assert.equal(await page.locator("#name-input").inputValue(), "Ada");
    assert.equal(await page.locator("#item-alpha").textContent(), "Alpha");
    assert.equal(await page.locator("#item-beta").textContent(), "Beta");

    await page.locator("#increment").click();
    assert.equal(await page.locator("#count-value").textContent(), "1");

    await page.locator("#name-input").fill("Grace");
    assert.equal(await page.locator("#name-input").inputValue(), "Grace");

    await page.locator("#item-alpha").evaluate(node => { window.__alphaNode = node; });
    await page.locator("#reverse-items").click();
    const order = await page.locator("#app p[id^='item-']").evaluateAll(nodes => nodes.map(node => node.id));
    assert.deepEqual(order, ["item-beta", "item-alpha"]);
    assert.equal(await page.evaluate(() => document.querySelector("#item-alpha") === window.__alphaNode), true);

    const retainedButton = await page.locator("#increment").elementHandle();
    await page.evaluate(() => window.__compiledFrontendView.dispose());
    assert.equal(await page.locator("#app").textContent(), "");
    await retainedButton.evaluate(button => button.click());
    assert.equal(await page.evaluate(() => document.querySelector("#app").textContent), "");
    assert.deepEqual(browserErrors, []);
    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
