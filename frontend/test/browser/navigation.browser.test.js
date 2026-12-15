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
      const requestPath = url.pathname === "/" ? "/test/browser/fixture.html" : decodeURIComponent(url.pathname);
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

test("Chromium verifies reactive DOM updates and route-aware anchor navigation", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction(() => window.__vundekaReady === true);

    const homeLink = page.getByRole("link", { name: "Home" });
    const settingsLink = page.getByRole("link", { name: "Settings" });
    const count = page.getByTestId("count");

    assert.equal(await page.getByTestId("view-title").textContent(), "HomePage");
    assert.equal(await count.textContent(), "0");

    const emailField = page.getByRole("textbox", { name: "Email address" });
    await emailField.fill("dev@vundeka.dev");
    assert.equal(await emailField.inputValue(), "dev@vundeka.dev");
    assert.equal(await emailField.evaluate(element => document.activeElement === element), true);
    await page.getByRole("button", { name: "Save profile" }).click();
    assert.equal(await page.locator("#ui-status").textContent(), "Profile saved");
    assert.equal(await emailField.inputValue(), "dev@vundeka.dev");

    await page.evaluate(() => {
      window.__vundekaOriginalKeyedNode = document.querySelector("#item-b");
    });
    await page.getByRole("button", { name: "Reorder items" }).click();
    await page.waitForFunction(() =>
      window.__vundekaFixture.profileStore.getState().items[0].id === "c"
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll("#keyed-list li")].map(node => node.textContent).join(",") === "Gamma,Beta,Alpha"
    );
    assert.equal(await page.evaluate(() =>
      document.querySelector("#item-b") === window.__vundekaOriginalKeyedNode
    ), true);

    await assert.doesNotReject(() => homeLink.evaluate(element => {
      if (element.getAttribute("aria-current") !== "page") throw new Error("Home link is not current");
      if (!element.classList.contains("is-active")) throw new Error("Home link is not active");
    }));

    await page.getByRole("button", { name: "Increment" }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="count"]')?.textContent === "1");

    await settingsLink.click();
    await page.waitForURL("**/settings");
    await page.waitForFunction(() => document.querySelector('[data-testid="view-title"]')?.textContent === "SettingsPage");
    assert.equal(await page.getByTestId("count").textContent(), "1");
    assert.equal(await page.getByRole("textbox", { name: "Email address" }).inputValue(), "dev@vundeka.dev");
    assert.equal(await settingsLink.getAttribute("aria-current"), "page");
    assert.equal(await settingsLink.evaluate(element => element.classList.contains("is-active")), true);
    assert.equal(await homeLink.getAttribute("aria-current"), null);

    await page.goBack();
    await page.waitForURL("**/");
    await page.waitForFunction(() => document.querySelector('[data-testid="view-title"]')?.textContent === "HomePage");
    assert.equal(await homeLink.getAttribute("aria-current"), "page");

    await page.evaluate(() => window.__vundekaFixture.app.unmount());
    await page.waitForFunction(() => window.__vundekaFixture.listenerCount === 0);
    assert.equal(await page.getByTestId("count").count(), 0);
    assert.equal(await page.evaluate(() => window.__vundekaError ?? null), null);

    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
