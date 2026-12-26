/**
 * Browser-safe virtual project compiler.
 *
 * Compiles an in-memory .vdk/.paxi project without Node filesystem APIs.
 * Resolves relative Vundeka modules plus exact host-approved Vundeka source
 * packages verified against the project lockfile and an IDE-host policy.
 * Arbitrary npm, JavaScript and TypeScript imports remain rejected.
 */
import {
  compileProgram,
  parseWithDiagnostics,
  parseModuleWithDiagnostics,
  generateModuleDeclarations
} from "./index.js";
import {
  attachSourceContext,
  createCompilerDiagnostic,
  CompilerDiagnosticCode
} from "./src/diagnostics.js";
import {
  prepareBrowserPackages,
  packageForVirtualFile,
  resolveApprovedPackageImport
} from "./browser-packages.js";

const BUILTINS = new Set(["vundeka/ui", "paxi/ui", "vundeka/http", "paxi/http"]);
const RESERVED_NAMES = new Set(["UI", "HTTP", "h", "render", "createStore", "createHttpClient", "URLSearchParams"]);
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9_]*$/;
const VALUE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BROWSER_RUNTIME = new URL("../browser/index.js", import.meta.url).href;
const FRONTEND_RUNTIME = new URL("../../frontend/src/index.js", import.meta.url).href;
const STATE_RUNTIME = new URL("../state/index.js", import.meta.url).href;
const HTTP_RUNTIME = new URL("../http/index.js", import.meta.url).href;
const STD_RUNTIME = new URL("../std", import.meta.url).href;
const DEFAULT_LIMITS = Object.freeze({
  maxSourceBytes: 1_048_576,
  maxProjectSourceBytes: 10_485_760,
  maxProjectModules: 256,
  maxDependencyDepth: 64
});
const MAX_LIMITS = Object.freeze({
  maxSourceBytes: 16_777_216,
  maxProjectSourceBytes: 134_217_728,
  maxProjectModules: 4096,
  maxDependencyDepth: 256
});
const BROWSER_EXPORTS = Object.freeze({
  copyText: { minArgs: 1, maxArgs: 1, returns: "boolean" },
  readText: { minArgs: 0, maxArgs: 0, returns: "string" },
  focusElement: { minArgs: 1, maxArgs: 1, returns: "boolean" },
  setSelectionRange: { minArgs: 3, maxArgs: 4, returns: { kind: "object", properties: { start: "number", end: "number", direction: "string" }, optionalProperties: [] } },
  replaceSelection: { minArgs: 2, maxArgs: 2, returns: "string" },
  delay: { minArgs: 1, maxArgs: 1, returns: "boolean" }
});

function normalizeFilePath(value, label) {
  if (typeof value !== "string" || !value || value.length > 1024 || value.startsWith("/") ||
      value.includes("\\") || value.includes(String.fromCharCode(0)) || value.includes("?") || value.includes("#")) {
    throw new TypeError(label + " must be a non-empty, project-relative path.");
  }
  const segments = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!segments.length) throw new RangeError(label + " escapes the virtual project root.");
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  if (!segments.length) throw new TypeError(label + " must identify a source file.");
  return segments.join("/");
}

function normalizeFiles(input, entryFile, options) {
  const files = new Map();
  if (input instanceof Map) {
    for (const [name, source] of input) {
      const normalized = normalizeFilePath(name, "Virtual file name");
      if (normalized.split("/")[0] === "__vundeka_packages__") {
        throw new TypeError("The __vundeka_packages__ path is reserved for host-verified package snapshots.");
      }
      if (!/\.(vdk|paxi)$/i.test(normalized)) throw new TypeError("Virtual project files must use .vdk or .paxi source extensions.");
      if (files.has(normalized)) throw new TypeError("Duplicate virtual file path after normalization: " + normalized);
      files.set(normalized, source);
    }
  } else if (input && typeof input === "object" && !Array.isArray(input) &&
      (Object.getPrototypeOf(input) === Object.prototype || Object.getPrototypeOf(input) === null)) {
    for (const [name, source] of Object.entries(input)) {
      const normalized = normalizeFilePath(name, "Virtual file name");
      if (normalized.split("/")[0] === "__vundeka_packages__") {
        throw new TypeError("The __vundeka_packages__ path is reserved for host-verified package snapshots.");
      }
      if (!/\.(vdk|paxi)$/i.test(normalized)) throw new TypeError("Virtual project files must use .vdk or .paxi source extensions.");
      if (files.has(normalized)) throw new TypeError("Duplicate virtual file path after normalization: " + normalized);
      files.set(normalized, source);
    }
  } else {
    throw new TypeError("files must be a Map or plain object mapping project-relative paths to source text.");
  }
  if (options.source !== undefined) {
    if (typeof options.source !== "string") throw new TypeError("source must be a string when supplied.");
    files.set(entryFile, options.source);
  }
  for (const [name, source] of files) {
    if (typeof source !== "string") throw new TypeError("Virtual source file " + name + " must contain text.");
  }
  if (!files.has(entryFile)) throw new Error("Entry source file " + JSON.stringify(entryFile) + " was not found in files.");
  return files;
}

function resolveLimits(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("resourceLimits must be an object.");
  }
  const unknown = Object.keys(input).filter(key => !Object.hasOwn(DEFAULT_LIMITS, key));
  if (unknown.length) throw new TypeError("Unknown project resource limit(s): " + unknown.join(", "));
  const result = {};
  for (const [key, fallback] of Object.entries(DEFAULT_LIMITS)) {
    const value = input[key] ?? fallback;
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_LIMITS[key]) {
      throw new RangeError(key + " must be an integer between 1 and " + MAX_LIMITS[key] + ".");
    }
    result[key] = value;
  }
  if (result.maxProjectSourceBytes < result.maxSourceBytes) {
    throw new RangeError("maxProjectSourceBytes must be greater than or equal to maxSourceBytes.");
  }
  return Object.freeze(result);
}

function createDiagnostic(message, declaration, fileName, source, code = "PAXI3020") {
  return createCompilerDiagnostic({
    code,
    severity: "error",
    message,
    file: fileName,
    line: declaration?.line ?? 1,
    column: declaration?.column ?? 1,
    sourceText: source
  });
}

function annotateSource(nodes, sourceFile) {
  for (const node of nodes || []) {
    node.sourceFile = sourceFile;
    if (node.type === "If") {
      annotateSource(node.consequent, sourceFile);
      annotateSource(node.alternate, sourceFile);
    } else if (node.type === "Each") annotateSource(node.children, sourceFile);
    else annotateSource(node.children, sourceFile);
  }
}

function mapValue(value, symbols, locals = new Set()) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => mapValue(item, symbols, locals));
  if (value.type === "IdentifierReference") {
    return locals.has(value.name) ? value : { ...value, name: symbols.get(value.name) || value.name };
  }
  if (value.type === "MemberExpression") return { ...value, object: mapValue(value.object, symbols, locals) };
  if (value.type === "CallExpression") return { ...value, callee: mapValue(value.callee, symbols, locals), args: value.args.map(item => mapValue(item, symbols, locals)) };
  if (value.type === "BinaryExpression") return { ...value, left: mapValue(value.left, symbols, locals), right: mapValue(value.right, symbols, locals) };
  if (value.type === "UnaryExpression" || value.type === "AwaitExpression") return { ...value, argument: mapValue(value.argument, symbols, locals) };
  if (value.type === "ObjectLiteral") {
    return { ...value, value: Object.fromEntries(Object.entries(value.value).map(([key, item]) => [key, mapValue(item, symbols, locals)])) };
  }
  return value;
}

function mapFunctionStatements(statements, symbols, inheritedLocals = new Set()) {
  const locals = new Set(inheritedLocals);
  for (const statement of statements || []) {
    if (statement.type === "VariableDeclaration") {
      statement.value = mapValue(statement.value, symbols, locals);
      locals.add(statement.name);
    } else if (statement.type === "AssignmentStatement") {
      statement.value = mapValue(statement.value, symbols, locals);
    } else if (statement.type === "ReturnStatement" || statement.type === "ExpressionStatement") {
      statement.value = mapValue(statement.value, symbols, locals);
    } else if (statement.type === "IfStatement") {
      statement.condition = mapValue(statement.condition, symbols, locals);
      statement.consequent = mapFunctionStatements(statement.consequent, symbols, locals);
      statement.alternate = mapFunctionStatements(statement.alternate, symbols, locals);
    } else if (statement.type === "ForEachStatement") {
      statement.source = mapValue(statement.source, symbols, locals);
      const loopLocals = new Set(locals);
      loopLocals.add(statement.name);
      statement.body = mapFunctionStatements(statement.body, symbols, loopLocals);
    } else if (statement.type === "WhileStatement") {
      statement.condition = mapValue(statement.condition, symbols, locals);
      statement.body = mapFunctionStatements(statement.body, symbols, locals);
    }
  }
  return statements;
}

function mapNodes(nodes, symbols, locals = new Set()) {
  for (const node of nodes || []) {
    if (node.type === "If") {
      node.condition = mapValue(node.condition, symbols, locals);
      mapNodes(node.consequent, symbols, locals);
      mapNodes(node.alternate, symbols, locals);
    } else if (node.type === "Each") {
      node.source = mapValue(node.source, symbols, locals);
      const itemLocals = new Set(locals);
      itemLocals.add(node.itemName);
      if (node.key) node.key = mapValue(node.key, symbols, itemLocals);
      mapNodes(node.children, symbols, itemLocals);
    } else {
      if (symbols.has(node.name)) node.name = symbols.get(node.name);
      node.args = (node.args || []).map(item => mapValue(item, symbols, locals));
      node.named = Object.fromEntries(Object.entries(node.named || {}).map(([key, value]) => [key, mapValue(value, symbols, locals)]));
      for (const handler of Object.values(node.events || {})) handler.args = handler.args.map(item => mapValue(item, symbols, locals));
      mapNodes(node.children, symbols, locals);
    }
  }
}

function resolveRelativeImport(importer, specifier, files) {
  if (typeof specifier !== "string" || !specifier.startsWith(".") ||
      specifier.includes("\\") || specifier.includes(String.fromCharCode(0)) || specifier.includes("?") || specifier.includes("#")) {
    throw new Error("Import " + JSON.stringify(specifier) + " is not in the browser compiler allowlist. Virtual project imports must use a relative .vdk or .paxi path.");
  }
  const baseParts = importer.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!baseParts.length) throw new Error("Module import " + JSON.stringify(specifier) + " escapes the virtual project root.");
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  const base = baseParts.join("/");
  const extension = base.slice(base.lastIndexOf("/") + 1).includes(".")
    ? base.slice(base.lastIndexOf(".")).toLowerCase()
    : "";
  const candidates = extension
    ? (extension === ".vdk" || extension === ".paxi" ? [base] : [])
    : [base + ".vdk", base + ".paxi"];
  if (!candidates.length) throw new Error("Vundeka source imports must target .vdk or .paxi files.");
  const resolved = candidates.find(candidate => files.has(candidate));
  if (!resolved) throw new Error("Cannot resolve module " + JSON.stringify(specifier) + " from " + importer + ". Tried " + candidates.join(" and ") + ".");
  return resolved;
}

function moduleSymbolPrefix(moduleId) {
  return "VdkM" + Array.from(moduleId).map(char => char.codePointAt(0).toString(16)).join("_") + "_";
}

function createDiagnosticCollector(limit) {
  const items = [];
  let suppressed = 0;
  let suppressedErrors = 0;
  return {
    add(values) {
      for (const item of values || []) {
        if (items.length < limit) items.push(item);
        else {
          suppressed += 1;
          if ((item?.severity || "error") === "error") suppressedErrors += 1;
        }
      }
    },
    list() {
      const result = [...items];
      if (suppressed) {
        result.push(createCompilerDiagnostic({
          code: CompilerDiagnosticCode.PROJECT_DIAGNOSTIC_LIMIT_REACHED,
          severity: "warning",
          message: "Additional project diagnostics were suppressed after reaching maxProjectDiagnostics (" + limit + "); " + suppressed + " item(s) omitted, including " + suppressedErrors + " error(s)."
        }));
      }
      return result;
    },
    hasErrors() { return suppressedErrors > 0 || items.some(item => (item?.severity || "error") === "error"); }
  };
}

function makeFailure(diagnostics, ast = null, modules = [], moduleGraph = {}) {
  return {
    success: false,
    ast,
    diagnostics,
    code: null,
    modules,
    moduleGraph
  };
}

/**
 * Compile a multi-file virtual Vundeka project entirely in the browser.
 *
 * files may be a Map or object keyed by project-relative .vdk/.paxi paths.
 * Imports may target relative Vundeka source files, built-in Vundeka modules,
 * or named exports of @vundeka/browser. Bare/npm/JavaScript imports remain
 * denied by default. Resource limits apply to the supplied virtual project.
 */
export async function compileProjectForBrowser(entryFile, options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Browser project compiler options must be an object.");
  }
  const normalizedEntry = normalizeFilePath(entryFile, "Entry file");
  const lowerEntry = normalizedEntry.toLowerCase();
  if (!lowerEntry.endsWith(".vdk") && !lowerEntry.endsWith(".paxi")) throw new TypeError("Entry file must use the .vdk or .paxi extension.");
  const files = normalizeFiles(options.files, normalizedEntry, options);
  const limits = resolveLimits(options.resourceLimits);
  const maxDiagnostics = options.maxProjectDiagnostics ?? 500;
  if (!Number.isSafeInteger(maxDiagnostics) || maxDiagnostics < 1 || maxDiagnostics > 50_000) {
    throw new RangeError("maxProjectDiagnostics must be an integer between 1 and 50000.");
  }

  const encoder = new TextEncoder();
  const projectSourceCount = [...files.keys()].filter(file => /\.(vdk|paxi)$/i.test(file)).length;
  if (projectSourceCount > limits.maxProjectModules) {
    return makeFailure([createDiagnostic(
      "Project resource limit exceeded: maxProjectModules is " + limits.maxProjectModules + "; the virtual project contains " + projectSourceCount + " source modules.",
      null, normalizedEntry, files.get(normalizedEntry), CompilerDiagnosticCode.PROJECT_RESOURCE_LIMIT_EXCEEDED
    )]);
  }
  let projectBytes = 0;
  for (const [name, source] of files) {
    const bytes = encoder.encode(source).byteLength;
    if (bytes > limits.maxSourceBytes) {
      return makeFailure([createDiagnostic(
        "Project resource limit exceeded: maxSourceBytes is " + limits.maxSourceBytes + "; " + name + " contains " + bytes + " bytes.",
        null, name, source, CompilerDiagnosticCode.PROJECT_RESOURCE_LIMIT_EXCEEDED
      )]);
    }
    projectBytes += bytes;
    if (projectBytes > limits.maxProjectSourceBytes) {
      return makeFailure([createDiagnostic(
        "Project resource limit exceeded: maxProjectSourceBytes is " + limits.maxProjectSourceBytes + "; the virtual project contains at least " + projectBytes + " bytes.",
        null, name, source, CompilerDiagnosticCode.PROJECT_RESOURCE_LIMIT_EXCEEDED
      )]);
    }
  }

  const approvedPackages = await prepareBrowserPackages(options, {
    maxSourceBytes: limits.maxSourceBytes,
    maxProjectSourceBytes: limits.maxProjectSourceBytes - projectBytes,
    maxProjectModules: limits.maxProjectModules - projectSourceCount
  });
  for (const [packageFile, source] of approvedPackages.files) {
    if (files.has(packageFile)) throw new Error("Virtual project file conflicts with a reserved verified package path: " + packageFile);
    files.set(packageFile, source);
  }
  const sourceModuleCount = projectSourceCount + approvedPackages.sourceCount;
  const totalBytes = projectBytes + approvedPackages.byteCount;

  const diagnostics = createDiagnosticCollector(maxDiagnostics);
  const moduleCache = new Map();
  const active = [];
  const resolvedFiles = [];
  const moduleGraph = Object.create(null);
  const allComponents = [];
  const allFunctions = [];
  const allConstants = [];
  const externalImports = [];
  const valueBindings = new Map();
  const usedSymbols = new Set();
  let moduleCounter = 0;
  let rootAst = null;

  function displayFileName(file) {
    const owner = packageForVirtualFile(file, approvedPackages.packages);
    return owner ? owner.name + "/" + file.slice(owner.record.virtualRoot.length) : file;
  }

  function resolveProjectImport(importer, specifier) {
    if (typeof specifier === "string" && specifier.startsWith(".")) {
      const resolved = resolveRelativeImport(importer, specifier, files);
      const importerPackage = packageForVirtualFile(importer, approvedPackages.packages);
      const targetPackage = packageForVirtualFile(resolved, approvedPackages.packages);
      if (importerPackage && (!targetPackage || targetPackage.name !== importerPackage.name)) {
        throw new Error("Relative imports from package " + importerPackage.name + " must remain inside that package; use a declared package specifier for dependencies.");
      }
      if (!importerPackage && targetPackage) {
        throw new Error("Project files must import verified packages by their declared package specifier, not by an internal snapshot path.");
      }
      return resolved;
    }
    return resolveApprovedPackageImport(
      specifier,
      importer,
      approvedPackages.packages,
      approvedPackages.rootDependencies
    );
  }

  function addBrowserImports(declaration, ownerFile, ownerSource, symbolMap, localNames, importAliases, symbolPrefix) {
    if (declaration.source !== "@vundeka/browser") {
      throw new Error("Import " + JSON.stringify(declaration.source) + " is not in the browser compiler allowlist. Only relative .vdk/.paxi modules, built-in Vundeka modules and @vundeka/browser are supported.");
    }
    if (!declaration.specifiers?.length) throw new Error("Imports must name at least one export.");
    for (const specifier of declaration.specifiers) {
      const definition = BROWSER_EXPORTS[specifier.imported];
      if (!definition || specifier.imported === "default") {
        throw new Error("@vundeka/browser does not expose " + JSON.stringify(specifier.imported) + ". Available capabilities: " + Object.keys(BROWSER_EXPORTS).join(", ") + ".");
      }
      if (!VALUE_NAME.test(specifier.local) || RESERVED_NAMES.has(specifier.local) || specifier.local.startsWith("__")) {
        throw new Error("Imported aliases must be valid non-reserved identifiers; received " + JSON.stringify(specifier.local) + ".");
      }
      if (importAliases.has(specifier.local) || localNames.has(specifier.local)) {
        throw new Error("Imported name " + JSON.stringify(specifier.local) + " conflicts with another name in " + ownerFile + ".");
      }
      const localSymbol = symbolPrefix + "Import" + specifier.local;
      importAliases.add(specifier.local);
      symbolMap.set(specifier.local, localSymbol);
      externalImports.push({
        source: declaration.source,
        imported: specifier.imported,
        local: localSymbol,
        runtimeSource: BROWSER_RUNTIME
      });
      valueBindings.set(localSymbol, {
        kind: "function",
        minArgs: definition.minArgs,
        maxArgs: definition.maxArgs,
        returns: definition.returns
      });
    }
  }

  async function loadModule(file, depth) {
    if (depth > limits.maxDependencyDepth) {
      throw new Error("Project resource limit exceeded: maxDependencyDepth is " + limits.maxDependencyDepth + "; dependency depth reached " + depth + " at " + file + ".");
    }
    if (active.includes(file)) {
      const cycle = active.slice(active.indexOf(file)).concat(file).join(" -> ");
      throw new Error("Circular module dependency detected: " + cycle);
    }
    if (moduleCache.has(file)) return moduleCache.get(file);
    active.push(file);
    let currentImport = null;
    try {
    const source = files.get(file);
    const sourceName = displayFileName(file);
    const parsed = parseModuleWithDiagnostics(source, {
      fileName: sourceName,
      maxDiagnostics: options.maxDiagnostics
    });
    diagnostics.add(parsed.diagnostics);
    if (!parsed.ast || parsed.diagnostics.some(item => item.severity === "error")) {
      const error = new Error("Unable to parse Vundeka module " + file + ".");
      error.file = file;
      throw error;
    }
    const ast = attachSourceContext(parsed.ast, { name: sourceName, text: source });
    for (const declaration of ast.imports || []) declaration.sourceFile = sourceName;
    annotateSource(ast.components, sourceName);
    for (const declaration of [...ast.functions, ...ast.constants]) declaration.sourceFile = sourceName;

    const declarations = [...ast.components, ...ast.functions, ...ast.constants];
    const declarationNames = new Set();
    const symbolMap = new Map();
    const prefix = "VdkM" + (++moduleCounter) + "_";
    for (const item of declarations) {
      const component = item.type === "ComponentDeclaration";
      const valid = component ? COMPONENT_NAME.test(item.name) : VALUE_NAME.test(item.name);
      if (!valid || RESERVED_NAMES.has(item.name) || item.name.startsWith("__")) {
        throw new Error("Module declaration names must be valid non-reserved identifiers; received " + JSON.stringify(item.name) + ".");
      }
      if (declarationNames.has(item.name)) throw new Error("Duplicate declaration " + JSON.stringify(item.name) + " in " + file + ".");
      declarationNames.add(item.name);
      symbolMap.set(item.name, prefix + item.name);
    }

    const exports = new Map();
    for (const item of declarations) {
      if (!item.exported) continue;
      const type = item.type === "ComponentDeclaration" ? "component"
        : item.type === "FunctionDeclaration" ? "function" : "constant";
      exports.set(item.name, { type, symbol: symbolMap.get(item.name) });
    }

    const importAliases = new Set();
    const dependencies = [];
    moduleGraph[file] = dependencies;
    for (const declaration of ast.imports || []) {
      currentImport = declaration;
      if (BUILTINS.has(declaration.source)) continue;
      if (!declaration.specifiers?.length) throw new Error("Imports must name at least one export.");
      if (declaration.source === "@vundeka/browser") {
        addBrowserImports(declaration, file, source, symbolMap, declarationNames, importAliases, prefix);
        continue;
      }
      const dependencyFile = resolveProjectImport(file, declaration.source);
      dependencies.push(dependencyFile);
      const dependency = await loadModule(dependencyFile, depth + 1);
      for (const specifier of declaration.specifiers) {
        if (specifier.imported === "default") throw new Error("Vundeka source modules require named imports.");
        const exported = dependency.exports.get(specifier.imported);
        if (!exported) throw new Error("Module " + JSON.stringify(declaration.source) + " does not export " + JSON.stringify(specifier.imported) + ".");
        if (!VALUE_NAME.test(specifier.local) || RESERVED_NAMES.has(specifier.local) || specifier.local.startsWith("__")) {
          throw new Error("Imported aliases must be valid non-reserved identifiers; received " + JSON.stringify(specifier.local) + ".");
        }
        if (importAliases.has(specifier.local) || declarationNames.has(specifier.local)) {
          throw new Error("Imported name " + JSON.stringify(specifier.local) + " conflicts with another name in " + file + ".");
        }
        importAliases.add(specifier.local);
        symbolMap.set(specifier.local, exported.symbol);
      }
    }

    for (const component of ast.components) {
      component.name = symbolMap.get(component.name);
      mapNodes(component.children, symbolMap, new Set(component.params));
      if (usedSymbols.has(component.name)) throw new Error("Internal module symbol collision for " + component.name + ".");
      usedSymbols.add(component.name);
      component.moduleId = file;
      allComponents.push(component);
    }
    for (const fn of ast.functions) {
      fn.name = symbolMap.get(fn.name);
      fn.value = mapValue(fn.value, symbolMap, new Set(fn.params));
      fn.body = mapFunctionStatements(fn.body, symbolMap, new Set(fn.params));
      if (usedSymbols.has(fn.name)) throw new Error("Internal module symbol collision for " + fn.name + ".");
      usedSymbols.add(fn.name);
      fn.moduleId = file;
      allFunctions.push(fn);
    }
    for (const constant of ast.constants) {
      constant.name = symbolMap.get(constant.name);
      constant.value = mapValue(constant.value, symbolMap);
      if (usedSymbols.has(constant.name)) throw new Error("Internal module symbol collision for " + constant.name + ".");
      usedSymbols.add(constant.name);
      constant.moduleId = file;
      allConstants.push(constant);
    }
    const result = { exports, files: [...new Set([file, ...dependencies.flatMap(name => moduleCache.get(name)?.files || [])])] };
    moduleCache.set(file, result);
    resolvedFiles.push(file);
    return result;
    } catch (error) {
      if (!error.node && currentImport) error.node = currentImport;
      if (!error.file) error.file = file;
      throw error;
    } finally {
      if (active[active.length - 1] === file) active.pop();
    }
  }

  let rootImportDeclaration = null;
  try {
    const entrySource = files.get(normalizedEntry);
    const parsed = parseWithDiagnostics(entrySource, {
      ...options,
      fileName: normalizedEntry
    });
    diagnostics.add(parsed.diagnostics);
    if (!parsed.ast || parsed.diagnostics.some(item => item.severity === "error")) {
      return makeFailure(diagnostics.list());
    }
    rootAst = attachSourceContext(parsed.ast, { name: normalizedEntry, text: entrySource });
    moduleGraph[normalizedEntry] = [];
    const rootSymbols = new Map(rootAst.components.map(component => [component.name, component.name]));
    const rootNames = new Set([
      ...rootAst.components.map(item => item.name),
      ...rootAst.functions.map(item => item.name),
      ...rootAst.constants.map(item => item.name),
      ...rootAst.app.states.map(item => item.name)
    ]);
    const rootAliases = new Set();

    for (const declaration of rootAst.imports || []) {
      rootImportDeclaration = declaration;
      if (BUILTINS.has(declaration.source)) continue;
      if (!declaration.specifiers?.length) throw new Error("Imports must name at least one export.");
      if (declaration.source === "@vundeka/browser") {
        addBrowserImports(declaration, normalizedEntry, entrySource, rootSymbols, rootNames, rootAliases, "VdkRoot");
        continue;
      }
      const dependencyFile = resolveProjectImport(normalizedEntry, declaration.source);
      moduleGraph[normalizedEntry].push(dependencyFile);
      const imported = await loadModule(dependencyFile, 1);
      for (const specifier of declaration.specifiers) {
        if (specifier.imported === "default") throw new Error("Vundeka source modules require named imports.");
        const exported = imported.exports.get(specifier.imported);
        if (!exported) throw new Error("Module " + JSON.stringify(declaration.source) + " does not export " + JSON.stringify(specifier.imported) + ".");
        const component = exported.type === "component";
        const valid = component ? COMPONENT_NAME.test(specifier.local) : VALUE_NAME.test(specifier.local);
        if (!valid || RESERVED_NAMES.has(specifier.local) || specifier.local.startsWith("__")) {
          throw new Error("Imported " + exported.type + " alias must be a valid non-reserved identifier; received " + JSON.stringify(specifier.local) + ".");
        }
        if (rootAliases.has(specifier.local) || rootNames.has(specifier.local)) {
          throw new Error("Imported name " + JSON.stringify(specifier.local) + " conflicts with an existing app, component or value name.");
        }
        rootAliases.add(specifier.local);
        rootSymbols.set(specifier.local, exported.symbol);
      }
    }

    for (const component of rootAst.components) mapNodes(component.children, rootSymbols, new Set(component.params));
    for (const fn of rootAst.functions) {
      fn.value = mapValue(fn.value, rootSymbols, new Set(fn.params));
      fn.body = mapFunctionStatements(fn.body, rootSymbols, new Set(fn.params));
    }
    for (const constant of rootAst.constants) constant.value = mapValue(constant.value, rootSymbols);
    for (const page of rootAst.app.pages) mapNodes(page.children, rootSymbols);

    rootAst.imports = (rootAst.imports || []).filter(item => BUILTINS.has(item.source));
    rootAst.components = allComponents.concat(rootAst.components);
    rootAst.functions = allFunctions.concat(rootAst.functions);
    rootAst.constants = allConstants.concat(rootAst.constants);
    rootAst.externalImports = externalImports;
    rootAst.valueBindings = valueBindings;

    const compilerOptions = {
      runtimeTarget: "frontend",
      runtimeImport: FRONTEND_RUNTIME,
      stateRuntimeImport: STATE_RUNTIME,
      httpRuntimeImport: HTTP_RUNTIME,
      stdRuntimeImport: STD_RUNTIME,
      ...options
    };
    delete compilerOptions.files;
    delete compilerOptions.source;
    delete compilerOptions.resourceLimits;
    delete compilerOptions.maxProjectDiagnostics;
    delete compilerOptions.dependencyLock;
    delete compilerOptions.packagePolicy;
    delete compilerOptions.packageSources;
    const moduleCodegenOrder = [...resolvedFiles];
    const moduleCodegen = Object.create(null);
    for (const moduleId of moduleCodegenOrder) {
      moduleCodegen[moduleId] = generateModuleDeclarations(rootAst, moduleId);
    }
    const result = compileProgram(rootAst, { ...compilerOptions, moduleCodegen, moduleCodegenOrder });
    diagnostics.add(result.diagnostics);
    const finalDiagnostics = diagnostics.list();
    const hasErrors = diagnostics.hasErrors() || !result.success;
    return {
      ...result,
      success: !hasErrors,
      diagnostics: finalDiagnostics,
      code: hasErrors ? null : result.code,
      runtimeTarget: compilerOptions.runtimeTarget,
      modules: moduleCodegenOrder.map(displayFileName),
      packages: Object.fromEntries([...approvedPackages.packages].map(([name, record]) => [name, { version: record.version, integrity: record.integrity }])),
      moduleGraph: Object.fromEntries(Object.entries(moduleGraph).map(([file, dependencies]) => [
        displayFileName(file), [...new Set(dependencies)].map(displayFileName).sort()
      ]))
    };
  } catch (error) {
    diagnostics.add([createDiagnostic(
      error.message || String(error),
      error.node || rootImportDeclaration,
      displayFileName(error.file || error.sourceFile || normalizedEntry),
      files.get(error.file || error.sourceFile || normalizedEntry) || "",
      error.diagnosticCode || "PAXI3020"
    )]);
    return makeFailure(diagnostics.list(), rootAst, [...resolvedFiles], moduleGraph);
  }
}
