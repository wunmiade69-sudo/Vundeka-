import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, relative, isAbsolute, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".vdk": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml"
};

async function startRepositoryServer() {
  let extraHeaders = {};
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      const filePath = resolve(repositoryRoot, "." + decodeURIComponent(url.pathname));
      const fromRoot = relative(repositoryRoot, filePath);
      if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, {
        "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "access-control-allow-origin": "*",
        ...extraHeaders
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
    setHeaders(headers) { extraHeaders = { ...headers }; },
    close: () => new Promise((resolveClose, reject) =>
      server.close(error => error ? reject(error) : resolveClose()))
  };
}

test("Chromium compiles and runs the Vundeka browser IDE playground with a working editor bridge", async () => {
  const server = await startRepositoryServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    await page.goto(server.url + "/examples/browser-playground/index.html");
    await page.waitForFunction(() => {
      const editor = document.querySelector("#source-editor");
      return editor && editor.value.includes("app BrowserEditorDemo");
    });

    await page.getByRole("button", { name: "Run preview" }).click();
    await page.waitForFunction(() => {
      const status = document.querySelector("#preview-status")?.textContent;
      return ["Running", "Runtime error", "Not run"].includes(status);
    }, null, { timeout: 15000 });
    const initialStatus = await page.locator("#preview-status").textContent();
    const initialOutput = await page.locator("#compiler-output").textContent();
    assert.equal(initialStatus, "Running", JSON.stringify({
      status: initialStatus,
      output: initialOutput,
      browserErrors
    }));
    const rendered = await page.evaluate(() => ({
      preview: document.querySelector("#preview-root")?.innerHTML ?? null,
      sampleEditorCount: document.querySelectorAll("#sample-editor").length,
      body: document.body.innerHTML
    }));
    assert.equal(rendered.sampleEditorCount, 1, JSON.stringify({ rendered, browserErrors }));
    const sourceEditor = page.locator("#preview-root #sample-editor");
    assert.equal(await sourceEditor.getAttribute("aria-label"), "Vundeka sample source");
    assert.equal(await sourceEditor.inputValue(), "// Edit this source, then run the preview.\nconst answer = 42");
    assert.equal(await page.locator("#preview-status").textContent(), "Running");

    await sourceEditor.fill("const current = 7");
    assert.equal(await sourceEditor.inputValue(), "const current = 7");

    await sourceEditor.focus();
    await page.keyboard.press("q");
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll("#preview-root span")).some(node => node.textContent === "q")
    );

    await page.getByRole("button", { name: "Select all" }).click();
    const selected = await sourceEditor.evaluate(node => ({
      start: node.selectionStart,
      end: node.selectionEnd,
      length: node.value.length
    }));
    assert.equal(selected.start, 0);
    assert.equal(selected.end, selected.length);

    await page.getByRole("button", { name: "Insert comment" }).click();
    await page.waitForFunction(() =>
      document.querySelector("#preview-root #sample-editor")?.value ===
      "// Updated by the browser host bridge"
    );
    assert.equal(await sourceEditor.inputValue(), "// Updated by the browser host bridge");
    assert.deepEqual(browserErrors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});


test("isolated preview runs compiled code in a separate-origin opaque sandbox", async () => {
  const ideServer = await startRepositoryServer();
  const previewServer = await startRepositoryServer();
  previewServer.setHeaders({
    "content-security-policy": "default-src 'none'; script-src 'self' blob: " + ideServer.url + "; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"
  });
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(ideServer.url + "/examples/browser-playground/index.html");
    await page.evaluate(async previewUrl => {
      const { createIsolatedPreviewFrame } = await import("/packages/browser/index.js");
      const instance = createIsolatedPreviewFrame({ previewUrl, container: document.body, timeoutMs: 10000 });
      window.__isolatedPreview = instance;
      await instance.ready;
    }, previewServer.url + "/examples/browser-playground/isolated-preview.html");
    const frame = page.locator("iframe[title='Isolated Vundeka preview']");
    assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
    const child = page.frame({ url: /isolated-preview\\.html/ });
    assert.ok(child, "isolated preview frame should be available");
    const origin = await child.evaluate(() => location.origin);
    assert.equal(origin, "null");
    const result = await page.evaluate(async () => {
      const { compileForBrowser } = await import("/packages/compiler/browser.js");
      const source = 'import UI from "vundeka/ui"\napp IsolatedPreview { page Home { text("isolated app") } }';
      const compiled = compileForBrowser(source, { mountSelector: "#vundeka-preview" });
      if (!compiled.success) throw new Error(JSON.stringify(compiled.diagnostics));
      return window.__isolatedPreview.run(compiled);
    });
    assert.equal(result.ok, true);
    assert.equal(await child.locator("#vundeka-preview").textContent(), "isolated app");
    await page.evaluate(() => window.__isolatedPreview.dispose());
  } finally {
    if (browser) await browser.close();
    await Promise.all([ideServer.close(), previewServer.close()]);
  }
});
