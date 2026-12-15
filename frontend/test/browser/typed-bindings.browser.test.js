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

test("Chromium keeps typed component props synchronized with writable application state", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    await page.goto(server.url + "/examples/typed-state-binding/index.html");
    await page.waitForFunction(() => window.__typedBindingReady === true);

    assert.equal(await page.locator("#name-input").inputValue(), "Ada");
    assert.equal(await page.locator("#age-input").inputValue(), "36");
    assert.equal(await page.locator("#profile-summary").textContent(), "Ada is 36 years old.");

    await page.locator("#name-input").fill("Grace Hopper");
    await page.waitForFunction(() => document.querySelector("#profile-summary")?.textContent === "Grace Hopper is 36 years old.");
    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.getState().name), "Grace Hopper");

    await page.locator("#age-input").fill("42");
    await page.waitForFunction(() => document.querySelector("#profile-summary")?.textContent === "Grace Hopper is 42 years old.");
    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.getState().age), 42);

    await page.locator("#age-input").fill("42.5");
    assert.match(await page.locator("#status").textContent(), /integer/i);
    assert.equal(await page.locator("#age-input").inputValue(), "42");
    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.getState().age), 42);

    await page.locator("#age-input").fill("131");
    assert.match(await page.locator("#status").textContent(), /between 0 and 130/i);
    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.getState().age), 42);

    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.listenerCount), 2);
    await page.evaluate(() => window.__typedBindingExample.view.dispose());
    assert.equal(await page.evaluate(() => window.__typedBindingExample.store.listenerCount), 0);
    assert.deepEqual(browserErrors, []);
    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
