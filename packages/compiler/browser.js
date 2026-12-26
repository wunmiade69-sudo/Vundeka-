/**
 * Browser-safe Vundeka compiler entry point.
 *
 * This module intentionally imports no Node.js APIs. It compiles a single
 * Vundeka application source file and resolves only built-in UI/HTTP modules
 * plus the explicitly curated @vundeka/browser capability package.
 */
import { compileProgram, parseWithDiagnostics } from "./index.js";
import { attachSourceContext, createCompilerDiagnostic } from "./src/diagnostics.js";
export { compileProjectForBrowser } from "./browser-project.js";

const BUILTINS = new Set(["vundeka/ui", "paxi/ui", "vundeka/http", "paxi/http"]);
const BROWSER_EXPORTS = Object.freeze({
  copyText: { minArgs: 1, maxArgs: 1, returns: "boolean" },
  readText: { minArgs: 0, maxArgs: 0, returns: "string" },
  focusElement: { minArgs: 1, maxArgs: 1, returns: "boolean" },
  setSelectionRange: { minArgs: 3, maxArgs: 4, returns: { kind: "object", properties: { start: "number", end: "number", direction: "string" }, optionalProperties: [] } },
  replaceSelection: { minArgs: 2, maxArgs: 2, returns: "string" },
  delay: { minArgs: 1, maxArgs: 1, returns: "boolean" }
});
const FRONTEND_RUNTIME = new URL("../../frontend/src/index.js", import.meta.url).href;
const STATE_RUNTIME = new URL("../state/index.js", import.meta.url).href;
const HTTP_RUNTIME = new URL("../http/index.js", import.meta.url).href;
const STD_RUNTIME = new URL("../std", import.meta.url).href;
const BROWSER_RUNTIME = new URL("../browser/index.js", import.meta.url).href;
let activePreview = null;

function browserDiagnostic(message, declaration, fileName, source) {
  return createCompilerDiagnostic({
    code: "PAXI3020",
    severity: "error",
    message,
    file: fileName,
    line: declaration?.line ?? 1,
    column: declaration?.column ?? 1,
    sourceText: source
  });
}

/**
 * Compile one complete .vdk app in a browser. Local project imports and
 * arbitrary JavaScript/TypeScript imports are deliberately not evaluated here;
 * use the Node project compiler for multi-file project resolution.
 */
export function compileForBrowser(source, options = {}) {
  if (typeof source !== "string") throw new TypeError("Vundeka browser compiler source must be a string.");
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Vundeka browser compiler options must be an object.");
  }

  const fileName = options.fileName || options.sourceName || "browser-playground.vdk";
  const parsed = parseWithDiagnostics(source, { ...options, fileName });
  if (!parsed.ast) {
    return { success: false, ast: null, diagnostics: parsed.diagnostics, code: null };
  }

  const ast = attachSourceContext(parsed.ast, { name: fileName, text: source });
  const externalImports = [];
  const valueBindings = new Map();
  const diagnostics = [...parsed.diagnostics];

  for (const declaration of ast.imports || []) {
    if (BUILTINS.has(declaration.source)) continue;
    if (declaration.source !== "@vundeka/browser") {
      diagnostics.push(browserDiagnostic(
        `The browser compiler does not load ${JSON.stringify(declaration.source)}. Use built-in Vundeka modules or the approved @vundeka/browser host bridge; multi-file project resolution remains available through the Node compiler.`,
        declaration,
        fileName,
        source
      ));
      continue;
    }
    for (const specifier of declaration.specifiers || []) {
      const definition = BROWSER_EXPORTS[specifier.imported];
      if (!definition || specifier.imported === "default") {
        diagnostics.push(browserDiagnostic(
          `@vundeka/browser does not expose ${JSON.stringify(specifier.imported)}. Available capabilities: ${Object.keys(BROWSER_EXPORTS).join(", ")}.`,
          declaration,
          fileName,
          source
        ));
        continue;
      }
      externalImports.push({
        source: declaration.source,
        imported: specifier.imported,
        local: specifier.local,
        runtimeSource: BROWSER_RUNTIME
      });
      valueBindings.set(specifier.local, {
        kind: "function",
        minArgs: definition.minArgs,
        maxArgs: definition.maxArgs,
        returns: definition.returns
      });
    }
  }

  if (diagnostics.some(item => item.severity === "error")) {
    return { success: false, ast, diagnostics, code: null };
  }

  // The built-in HTTP import is handled by the standard generated HTTP client.
  ast.imports = (ast.imports || []).filter(item => BUILTINS.has(item.source));
  ast.externalImports = externalImports;
  ast.valueBindings = valueBindings;

  const compilerOptions = {
    runtimeTarget: "frontend",
    runtimeImport: FRONTEND_RUNTIME,
    stateRuntimeImport: STATE_RUNTIME,
    httpRuntimeImport: HTTP_RUNTIME,
    stdRuntimeImport: STD_RUNTIME,
    ...options
  };
  const result = compileProgram(ast, compilerOptions);
  if (!parsed.diagnostics.length) return result;
  return {
    ...result,
    success: false,
    diagnostics: [...parsed.diagnostics, ...result.diagnostics],
    code: null
  };
}

/**
 * Compile and mount an app in the current document. The host chooses the
 * preview root; generated Vundeka code remains constrained to its DSL and
 * curated imports. Content that fails compilation is never imported.
 */
export async function runInBrowser(source, options = {}) {
  const mountSelector = options.mountSelector ?? "#vundeka-preview";
  if (typeof document === "undefined" || typeof Blob === "undefined" ||
      typeof URL?.createObjectURL !== "function") {
    throw new Error("runInBrowser requires a browser document and Blob module support.");
  }
  if (typeof mountSelector !== "string" || !/^#[A-Za-z][A-Za-z0-9_-]*$/.test(mountSelector)) {
    throw new TypeError("mountSelector must be a simple, valid element id selector.");
  }
  if (!document.querySelector(mountSelector)) {
    throw new Error(`The preview root ${mountSelector} does not exist in the current document.`);
  }

  const result = compileForBrowser(source, { ...options, mountSelector });
  if (!result.success) return { ...result, dispose() {} };

  const previous = activePreview;
  previous?.dispose();
  const moduleUrl = URL.createObjectURL(new Blob([result.code], { type: "text/javascript" }));
  let module;
  try {
    module = await import(moduleUrl);
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    try { module.__paxiDispose?.(); }
    finally { if (activePreview?.module === module) activePreview = null; }
  };
  activePreview = { module, dispose };
  return { ...result, module, dispose };
}

export const browserCompilerRuntime = Object.freeze({
  frontend: FRONTEND_RUNTIME,
  browserCapabilities: BROWSER_RUNTIME
});
