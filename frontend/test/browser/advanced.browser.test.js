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

test("Chromium verifies form validation, reactive identity, themes and advanced interactions", async () => {
  const server = await startFixtureServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    await page.goto(server.url + "/test/browser/advanced.fixture.html");
    await page.waitForFunction(() => window.__vundekaReady === true);

    const themedRoot = page.locator("#advanced-theme");
    assert.equal(await themedRoot.getAttribute("data-vdk-theme"), "dark");
    assert.ok(await themedRoot.evaluate(element =>
      element.style.getPropertyValue("--vdk-color-surface") !== ""
    ));

    const email = page.getByRole("textbox", { name: "Email address" });
    await page.evaluate(() => {
      window.__originalEmailInput = document.getElementById("signup-email");
    });

    await page.getByRole("button", { name: "Create account" }).click();
    const summary = page.locator("#signup-errors");
    await page.waitForFunction(() => {
      const element = document.getElementById("signup-errors");
      return element && !element.hidden && element.textContent.includes("Email");
    });
    assert.match(await summary.textContent(), /Email address is required|Enter a valid email address/);
    assert.match(await summary.textContent(), /accept the terms/);

    await email.fill("not-an-email");
    await email.blur();
    await page.waitForFunction(() =>
      document.querySelector("#signup-email-error")?.textContent === "Enter a valid email address"
    );
    await email.fill("developer@vundeka.dev");
    await email.blur();
    await page.getByRole("checkbox", { name: "I accept the terms of service" }).check();
    await page.getByRole("radio", { name: "Professional" }).check();

    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForFunction(() => window.__vundekaSubmitted?.email === "developer@vundeka.dev");
    assert.deepEqual(await page.evaluate(() => window.__vundekaSubmitted), {
      email: "developer@vundeka.dev",
      acceptedTerms: true,
      plan: "pro"
    });
    await page.waitForFunction(() =>
      document.querySelector(".vdk-alert--success")?.textContent.includes("saved")
    );

    assert.equal(await email.evaluate(element =>
      element === window.__originalEmailInput
    ), true);

    const overviewTab = page.getByRole("tab", { name: "Overview" });
    await overviewTab.focus();
    await page.keyboard.press("ArrowRight");
    const reportsTab = page.getByRole("tab", { name: "Reports" });
    assert.equal(await reportsTab.getAttribute("aria-selected"), "true");
    assert.equal(await reportsTab.evaluate(element => document.activeElement === element), true);
    assert.equal(await page.getByRole("tabpanel").filter({ hasText: "Your reports are ready" }).isVisible(), true);

    const security = page.locator("#account-accordion details").filter({ hasText: "Security" });
    const privacy = page.locator("#account-accordion details").filter({ hasText: "Privacy" });
    await security.locator("summary").click();
    assert.equal(await security.evaluate(element => element.open), true);
    await privacy.locator("summary").click();
    assert.equal(await privacy.evaluate(element => element.open), true);
    await page.waitForFunction(() => {
      const security = document.querySelector("#account-accordion details[data-vdk-key='security']");
      return security && security.open === false;
    });
    assert.equal(await security.evaluate(element => element.open), false);

    const openHelp = page.getByRole("button", { name: "Open help" });
    await openHelp.click();
    const dialogWrapper = page.locator('[data-vdk-dialog="help-dialog"]');
    assert.equal(await dialogWrapper.isVisible(), true);
    assert.equal(await page.getByRole("dialog", { name: "Help centre" }).isVisible(), true);
    await page.keyboard.press("Tab");
    assert.equal(await page.getByRole("dialog").evaluate(element => element.contains(document.activeElement)), true);
    await page.keyboard.press("Escape");
    assert.equal(await dialogWrapper.isVisible(), false);
    assert.equal(await openHelp.evaluate(element => document.activeElement === element), true);
    assert.equal(await page.evaluate(() => window.__vundekaDialogCloseReason), "escape");
    assert.deepEqual(browserErrors, []);

    await page.evaluate(() => window.__vundekaFixture.dispose());
    await page.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
