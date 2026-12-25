import { compileForBrowser, runInBrowser } from "../../packages/compiler/browser.js";
import { installBrowserHostBridge, copyText } from "../../packages/browser/index.js";

const editor = document.querySelector("#source-editor");
const output = document.querySelector("#compiler-output");
const sourceStatus = document.querySelector("#source-status");
const previewStatus = document.querySelector("#preview-status");
const previewRoot = document.querySelector("#preview-root");
const compileButton = document.querySelector("#compile");
const runButton = document.querySelector("#run");
const resetButton = document.querySelector("#reset-source");
const copyButton = document.querySelector("#copy-source");
const toggleOutput = document.querySelector("#toggle-output");
let sampleSource = "";
let runningPreview = null;

const restoreBridge = installBrowserHostBridge({
  root: previewRoot,
  capabilities: ["clipboard.write", "dom.focus", "dom.selection", "dom.edit"]
});

function showDiagnostics(diagnostics = []) {
  output.textContent = diagnostics.map(item =>
    `${item.file || "editor.vdk"}:${item.line || 1}:${item.column || 1}  ${item.code || ""}  ${item.message}`
  ).join("\n") || "No diagnostics.";
}

function setBusy(button, busy, label) {
  button.disabled = busy;
  if (busy) {
    button.dataset.previousLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.previousLabel) {
    button.textContent = button.dataset.previousLabel;
    delete button.dataset.previousLabel;
  }
}

async function compileSource() {
  const result = compileForBrowser(editor.value, {
    fileName: "editor.vdk",
    mountSelector: "#preview-root"
  });
  if (!result.success) {
    showDiagnostics(result.diagnostics);
    sourceStatus.textContent = "Compilation failed";
    previewStatus.textContent = "Not run";
    return result;
  }
  output.textContent = result.code;
  sourceStatus.textContent = "Compilation successful";
  previewStatus.textContent = "Compiled";
  return result;
}

compileButton.addEventListener("click", () => {
  try { compileSource(); }
  catch (error) {
    output.textContent = error.message;
    sourceStatus.textContent = "Compiler error";
  }
});

runButton.addEventListener("click", async () => {
  setBusy(runButton, true, "Running…");
  try {
    const result = await runInBrowser(editor.value, {
      fileName: "editor.vdk",
      mountSelector: "#preview-root"
    });
    if (!result.success) {
      showDiagnostics(result.diagnostics);
      sourceStatus.textContent = "Compilation failed";
      previewStatus.textContent = "Not run";
      return;
    }
    runningPreview = result;
    output.textContent = result.code;
    sourceStatus.textContent = "Compilation successful";
    previewStatus.textContent = "Running";
    previewRoot.classList.remove("has-placeholder");
  } catch (error) {
    output.textContent = error?.stack || error?.message || String(error);
    previewStatus.textContent = "Runtime error";
  } finally {
    setBusy(runButton, false);
  }
});

resetButton.addEventListener("click", () => {
  editor.value = sampleSource;
  sourceStatus.textContent = "Sample restored";
  editor.focus();
});

copyButton.addEventListener("click", async () => {
  try {
    await copyText(editor.value);
    sourceStatus.textContent = "Source copied";
  } catch (error) {
    sourceStatus.textContent = error.message;
  }
});

toggleOutput.addEventListener("click", () => {
  output.hidden = !output.hidden;
  toggleOutput.textContent = output.hidden ? "Show output" : "Hide output";
});

editor.addEventListener("input", () => {
  sourceStatus.textContent = "Source changed";
  previewStatus.textContent = "Preview is out of date";
});

window.addEventListener("pagehide", () => {
  runningPreview?.dispose();
  restoreBridge();
}, { once: true });

try {
  const response = await fetch("./editor.vdk");
  if (!response.ok) throw new Error(`Unable to load sample source (${response.status}).`);
  sampleSource = await response.text();
  editor.value = sampleSource;
  sourceStatus.textContent = "Ready";
  await compileSource();
} catch (error) {
  sourceStatus.textContent = error.message;
  output.textContent = error.stack || error.message;
}
