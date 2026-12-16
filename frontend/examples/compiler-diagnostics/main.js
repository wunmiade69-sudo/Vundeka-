import {
  DiagnosticBag, DiagnosticCode, applyDiagnosticFixes,
  createDiagnostic, formatDiagnostics
} from "../../src/index.js";

const source = [
  "app Dashboard {",
  "  page Home(\"/\") {",
  "    text(customerNmae)",
  "  }",
  "}"
].join("\n");

const start = source.indexOf("customerNmae");
const diagnostic = createDiagnostic({
  code: DiagnosticCode.UNKNOWN_IDENTIFIER,
  severity: "error",
  message: "Unknown identifier 'customerNmae'",
  source: { name: "src/main.vdk", text: source },
  range: { start, end: start + "customerNmae".length },
  notes: ["The current scope does not declare this identifier."],
  help: "Check the spelling or declare the value before using it.",
  fixes: [{
    range: { start, end: start + "customerNmae".length },
    replacement: "customerName",
    description: "Correct the identifier spelling"
  }]
});

const bag = new DiagnosticBag();
bag.add(diagnostic);

document.querySelector("#diagnostic").textContent =
  formatDiagnostics(bag.diagnostics);
document.querySelector("#source").textContent = source;
document.querySelector("#count").textContent =
  bag.errorCount + " error(s), " + bag.warningCount + " warning(s)";

document.querySelector("#apply-fix").addEventListener("click", () => {
  const corrected = applyDiagnosticFixes(source, bag.diagnostics);
  document.querySelector("#corrected").textContent = corrected;
  document.querySelector("#fix-status").textContent =
    "Suggested edit applied to the preview buffer. The original source was not modified.";
});
