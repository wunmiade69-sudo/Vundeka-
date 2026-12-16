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
  ".css": "text/css; charset=utf-8"
};

async function startServer() {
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
        "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream"
      });
      response.end(await readFile(filePath));
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  return {
    url: "http://127.0.0.1:" + server.address().port,
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("Chromium reports synchronous and asynchronous event failures through renderer onError", async () => {
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.goto(server.url + "/examples/error-propagation/index.html");
    await page.locator("#sync-error").click();
    await page.locator("#async-error").click();
    await page.waitForFunction(() => {
      const output = document.querySelector("#errors");
      return output && output.textContent.includes("Asynchronous handler failed");
    });

    const output = await page.locator("#errors").textContent();
    assert.match(output, /event-handler \[click\]: Synchronous handler failed/);
    assert.match(output, /event-handler \[click\]: Asynchronous handler failed/);
    assert.deepEqual(pageErrors, []);
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
