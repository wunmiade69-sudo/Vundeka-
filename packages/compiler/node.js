/**
 * Node-only project compiler. Resolves local Vundeka modules and the curated
 * @vundeka/std runtime package before passing one deterministic program to
 * the portable compiler.
 */
import { lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';
import { attachSourceContext, compileProgram, createCompilerDiagnostic, CompilerDiagnosticCode, normalizeCompilerError, parseWithDiagnostics, parseModuleWithDiagnostics, generateModuleDeclarations } from './index.js';
import { parseVundekaPackageSpecifier, resolveInstalledPackage, validateDependencyMap } from '../manager/index.js';

const BUILTIN_MODULES = new Set(['vundeka/ui', 'paxi/ui', 'vundeka/http', 'paxi/http']);
const RESERVED_NAMES = new Set(['UI', 'HTTP', 'h', 'render', 'createStore', 'createHttpClient', 'URLSearchParams']);
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9_]*$/;
const VALUE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STD_SUBMODULES = new Set(['string', 'number', 'array', 'object', 'json', 'result', 'date']);
const CURATED_MODULES = new Map([
  ['@vundeka/auth', { runtimePath: 'auth/index.js', exports: { createMemorySessionStore: [0, 1, 'sessionStore'], createAuthClient: [1, 2, 'authClient'] } }],
  ['@vundeka/data', { runtimePath: 'data/index.js', exports: { createDataClient: [1, 1, 'dataClient'] } }],
  ['@vundeka/supabase', { runtimePath: 'supabase/index.js', exports: { createSupabaseAdapter: [1, 1, 'dataAdapter'], createSupabaseAuthProvider: [1, 1, 'authProvider'] } }],
  ['@vundeka/config', { runtimePath: 'config/index.js', exports: { getPublicConfig: [0, 0, 'publicConfig'], getPublicEnv: [1, 1], hasPublicEnv: [1, 1], getAuthProvider: [0, 0, 'authProvider'], getDataAdapter: [0, 0, 'dataAdapter'] } }]
]);
const STD_MIN_ARGS = {
  string: { isBlank: 1, capitalize: 1, truncate: 2, slugify: 1, kebabCase: 1, camelCase: 1, padStart: 2, padEnd: 2 },
  number: { toFiniteNumber: 1, clamp: 3, inRange: 3, round: 1, formatDecimal: 1, formatCurrency: 2, formatPercent: 1 },
  array: { first: 1, last: 1, unique: 1, compact: 1, chunk: 2, range: 2, sum: 1, average: 1, groupBy: 2, partition: 2, flatten: 1, sumBy: 2 },
  object: { hasOwn: 2, pick: 2, omit: 2, mapValues: 2, entries: 1 },
  json: { parseJson: 1, stringifyJson: 1 },
  result: { ok: 1, err: 1, isOk: 1, isErr: 1, unwrap: 1, unwrapOr: 2, map: 2, mapError: 2, andThen: 2, all: 1 },
  date: { isValidDate: 1, toISOString: 1, formatDateTime: 1, compareDates: 2 }
};
const STD_ROOT_EXPORTS = new Map([...STD_SUBMODULES].map(name => [name, 'namespace']));
const COMPILER_DIR = dirname(fileURLToPath(import.meta.url));
const STD_DIR = resolve(COMPILER_DIR, '../std');

class ModuleResolutionError extends Error {
  constructor(message, node, code = 'PAXI3001') {
    super(message);
    this.name = 'ModuleResolutionError';
    this.code = code;
    this.line = node?.line ?? 1;
    this.column = node?.column ?? 1;
    this.node = node;
    this.sourceText = node?.sourceText || null;
    this.startOffset = node?.startOffset;
    this.endOffset = node?.endOffset;
  }
}

function isInside(root, file) {
  const path = relative(root, file);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

function moduleName(file, root) {
  const identity = relative(root, file).split(sep).join('/');
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 8);
  return { identity, digest };
}

function annotateSource(nodes, sourceFile) {
  for (const node of nodes || []) {
    node.sourceFile = sourceFile;
    if (node.type === 'If') {
      annotateSource(node.consequent, sourceFile);
      annotateSource(node.alternate, sourceFile);
    } else if (node.type === 'Each') annotateSource(node.children, sourceFile);
    else annotateSource(node.children, sourceFile);
  }
}

function mapValue(value, symbols, locals = new Set()) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => mapValue(item, symbols, locals));
  if (value.type === 'IdentifierReference') {
    return locals.has(value.name) ? value : { ...value, name: symbols.get(value.name) || value.name };
  }
  if (value.type === 'MemberExpression') return { ...value, object: mapValue(value.object, symbols, locals) };
  if (value.type === 'CallExpression') return { ...value, callee: mapValue(value.callee, symbols, locals), args: value.args.map(item => mapValue(item, symbols, locals)) };
  if (value.type === 'BinaryExpression') return { ...value, left: mapValue(value.left, symbols, locals), right: mapValue(value.right, symbols, locals) };
  if (value.type === 'UnaryExpression' || value.type === 'AwaitExpression') return { ...value, argument: mapValue(value.argument, symbols, locals) };
  if (value.type === 'ObjectLiteral') return { ...value, value: Object.fromEntries(Object.entries(value.value).map(([key, item]) => [key, mapValue(item, symbols, locals)])) };
  return value;
}

function mapFunctionStatements(statements, symbols, inheritedLocals = new Set()) {
  const locals = new Set(inheritedLocals);
  for (const statement of statements || []) {
    if (statement.type === 'VariableDeclaration') {
      statement.value = mapValue(statement.value, symbols, locals);
      locals.add(statement.name);
    } else if (statement.type === 'AssignmentStatement') {
      statement.value = mapValue(statement.value, symbols, locals);
    } else if (statement.type === 'ReturnStatement' || statement.type === 'ExpressionStatement') {
      statement.value = mapValue(statement.value, symbols, locals);
    } else if (statement.type === 'IfStatement') {
      statement.condition = mapValue(statement.condition, symbols, locals);
      statement.consequent = mapFunctionStatements(statement.consequent, symbols, locals);
      statement.alternate = mapFunctionStatements(statement.alternate, symbols, locals);
    } else if (statement.type === 'ForEachStatement') {
      statement.source = mapValue(statement.source, symbols, locals);
      const loopLocals = new Set(locals);
      loopLocals.add(statement.name);
      statement.body = mapFunctionStatements(statement.body, symbols, loopLocals);
    } else if (statement.type === 'WhileStatement') {
      statement.condition = mapValue(statement.condition, symbols, locals);
      statement.body = mapFunctionStatements(statement.body, symbols, locals);
    }
  }
  return statements;
}

function mapNodes(nodes, symbols, locals = new Set()) {
  for (const node of nodes || []) {
    if (node.type === 'If') {
      node.condition = mapValue(node.condition, symbols, locals);
      mapNodes(node.consequent, symbols, locals);
      mapNodes(node.alternate, symbols, locals);
    } else if (node.type === 'Each') {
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

function diagnostic(error) {
  if (error?.diagnosticCode) {
    return createCompilerDiagnostic({
      severity: 'error',
      diagnosticCode: error.diagnosticCode,
      message: error.message,
      file: error.file,
      line: error.line || 1,
      column: error.column || 1
    });
  }
  return normalizeCompilerError(error, {
    file: error.file || error.node?.sourceFile,
    sourceText: error.sourceText || error.node?.sourceText
  });
}

async function resolveStandardModule(specifier, declaration, runtimeBase, packageRuntimeBase = '/packages') {
  const curated = CURATED_MODULES.get(specifier);
  if (curated) {
    const curatedRuntime = String(packageRuntimeBase).replace(/\/$/, '') + '/' + curated.runtimePath;
    const exports = new Map();
    for (const [name, [minArgs, maxArgs, returns]] of Object.entries(curated.exports)) {
      exports.set(name, { type: 'function', symbol: name, imported: name, runtimeSource: curatedRuntime, minArgs, maxArgs, ...(returns ? { returns } : {}) });
    }
    return { exports };
  }
  if (specifier === '@vundeka/std') {
    const exports = new Map();
    for (const submodule of STD_SUBMODULES) {
      const child = await resolveStandardModule(`@vundeka/std/${submodule}`, declaration, runtimeBase, packageRuntimeBase);
      exports.set(submodule, {
        type: 'namespace', symbol: submodule, imported: submodule,
        runtimeSource: `${runtimeBase}/index.js`, members: child.exports
      });
    }
    return { exports };
  }
  const match = /^@vundeka\/std\/([a-z]+)$/.exec(specifier);
  if (!match || !STD_SUBMODULES.has(match[1])) {
    throw new ModuleResolutionError(`Unsupported Vundeka standard-library module ${JSON.stringify(specifier)}.`, declaration, 'PAXI3015');
  }
  const submodule = match[1];
  const sourceFile = resolve(STD_DIR, `${submodule}.js`);
  const source = await readFile(sourceFile, 'utf8');
  const exports = new Map();
  for (const item of source.matchAll(/^export\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gm)) {
    const params = item[2].trim() ? item[2].split(',').map(value => value.trim()) : [];
    const optionalIndex = params.findIndex(value => value.includes('='));
    const minArgs = optionalIndex === -1 ? params.length : optionalIndex;
    exports.set(item[1], {
      type: 'function', symbol: item[1], imported: item[1],
      runtimeSource: `${runtimeBase}/${submodule}.js`,
      minArgs: STD_MIN_ARGS[submodule]?.[item[1]] ?? minArgs,
      maxArgs: params.length
    });
  }
  return { exports };
}



const INCREMENTAL_PARSER_CACHE_VERSION = '0.10.3-alpha.16';
const INCREMENTAL_PARSER_CACHE_SCHEMA = 1;
const MAX_PARSER_CACHE_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_PROGRAM_CACHE_ENTRY_BYTES = 32 * 1024 * 1024;

/** Cache parser output only; dependency resolution, linking, analysis and code generation remain fresh. */
async function createIncrementalParserCache(rootDir, requestedDirectory, maxDiagnostics) {
  const counters = { enabled: false, cacheHits: 0, cacheMisses: 0, parsedFiles: 0, reusedFiles: 0, programCacheHits: 0, programCacheMisses: 0, moduleCodegenHits: 0, moduleCodegenMisses: 0 };
  if (!requestedDirectory) return {
    parse(_kind, _file, _source, parser) { counters.cacheMisses++; counters.parsedFiles++; return parser(); },
    async moduleCodegen(program, ids) { const result = {}; for (const id of ids) { result[id] = generateModuleDeclarations(program, id); counters.moduleCodegenMisses++; } return result; },
    compile(_program, _options, compiler) { counters.programCacheMisses++; return compiler(); },
    stats() { return { ...counters }; }
  };
  const directory = resolve(rootDir, requestedDirectory);
  if (!isInside(rootDir, directory)) throw new RangeError('Incremental parser cache must be inside the project root.');
  let cacheRoot = directory;
  try {
    await mkdir(cacheRoot, { recursive: true });
    cacheRoot = await realpath(cacheRoot);
    if (!isInside(rootDir, cacheRoot)) throw new RangeError('Incremental parser cache cannot resolve outside the project root.');
    counters.enabled = true;
  } catch (error) {
    if (error instanceof RangeError) throw error;
    counters.reason = 'cache-unavailable';
  }
  return {
    async parse(kind, file, source, parser) {
      const relativeFile = relative(rootDir, file).split(sep).join('/');
      const sourceHash = createHash('sha256').update(source, 'utf8').digest('hex');
      const key = createHash('sha256').update(INCREMENTAL_PARSER_CACHE_VERSION + '\0' + kind + '\0' + relativeFile).digest('hex');
      const cacheFile = resolve(cacheRoot, key + '.json');
      if (counters.enabled) {
        try {
          const metadata = await lstat(cacheFile);
          if (metadata.isFile() && !metadata.isSymbolicLink() && metadata.size > 0 && metadata.size <= MAX_PARSER_CACHE_ENTRY_BYTES) {
            const record = JSON.parse(await readFile(cacheFile, 'utf8'));
            if (record?.format === 'vundeka-parser-cache' && record.schemaVersion === INCREMENTAL_PARSER_CACHE_SCHEMA &&
                record.parserVersion === INCREMENTAL_PARSER_CACHE_VERSION && record.kind === kind &&
                record.relativeFile === relativeFile && record.sourceHash === sourceHash &&
                record.maxDiagnostics === (maxDiagnostics ?? null) &&
                record.result && typeof record.result === 'object' && Array.isArray(record.result.diagnostics)) {
              counters.cacheHits++; counters.reusedFiles++;
              return structuredClone(record.result);
            }
          }
        } catch { /* corrupt, absent, oversized, symlinked or stale entries are reparsed */ }
      }
      const result = parser();
      counters.cacheMisses++; counters.parsedFiles++;
      if (counters.enabled) {
        try {
          const serialized = JSON.stringify({
            format:'vundeka-parser-cache',schemaVersion:INCREMENTAL_PARSER_CACHE_SCHEMA,
            parserVersion:INCREMENTAL_PARSER_CACHE_VERSION,kind,relativeFile,sourceHash,
            maxDiagnostics:maxDiagnostics ?? null,result
          });
          if (Buffer.byteLength(serialized,'utf8') <= MAX_PARSER_CACHE_ENTRY_BYTES) {
            const temporary = cacheFile + '.' + process.pid + '.' + randomUUID() + '.tmp';
            try { await writeFile(temporary,serialized,{flag:'wx',mode:0o600}); await rename(temporary,cacheFile); }
            catch(error) { await rm(temporary,{force:true}).catch(()=>{}); throw error; }
          }
        } catch { /* best-effort optimization; clean parsing remains authoritative */ }
      }
      return result;
    },
    async moduleCodegen(program, moduleIds, moduleGraph, compilerOptions) {
      const output = Object.create(null);
      const declarationsFor = id => ({ constants: (program.constants || []).filter(item => item.moduleId === id), functions: (program.functions || []).filter(item => item.moduleId === id), components: (program.components || []).filter(item => item.moduleId === id) });
      const fingerprints = new Map();
      const fingerprint = id => { if (fingerprints.has(id)) return fingerprints.get(id); const dependencies = [...new Set(moduleGraph[id] || [])].sort(); const value = createHash('sha256').update(JSON.stringify({ compilerAbi: INCREMENTAL_PARSER_CACHE_VERSION, moduleId: id, declarations: declarationsFor(id), dependencies: dependencies.map(dependency => [dependency, fingerprint(dependency)]), compilerOptions })).digest('hex'); fingerprints.set(id, value); return value; };
      for (const id of moduleIds) {
        const key = fingerprint(id), cacheFile = resolve(cacheRoot, 'module-codegen-' + key + '.json'); let hit = false;
        try { const metadata = await lstat(cacheFile); if (metadata.isFile() && !metadata.isSymbolicLink() && metadata.size > 0 && metadata.size <= MAX_PROGRAM_CACHE_ENTRY_BYTES) { const record = JSON.parse(await readFile(cacheFile, 'utf8')); if (record?.format === 'vundeka-module-codegen-cache' && record.compilerAbi === INCREMENTAL_PARSER_CACHE_VERSION && record.moduleId === id && record.fingerprint === key && ['constants','functions','components'].every(field => typeof record.code?.[field] === 'string')) { output[id] = record.code; counters.moduleCodegenHits++; hit = true; } } } catch { /* stale or corrupt artifact */ }
        if (hit) continue;
        const generated = generateModuleDeclarations(program, id); output[id] = generated; counters.moduleCodegenMisses++;
        try { const serialized = JSON.stringify({ format: 'vundeka-module-codegen-cache', compilerAbi: INCREMENTAL_PARSER_CACHE_VERSION, moduleId: id, fingerprint: key, code: generated }); if (Buffer.byteLength(serialized, 'utf8') <= MAX_PROGRAM_CACHE_ENTRY_BYTES) { const temporary = cacheFile + '.' + process.pid + '.' + randomUUID() + '.tmp'; try { await writeFile(temporary, serialized, { flag: 'wx', mode: 0o600 }); await rename(temporary, cacheFile); } catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; } } } catch { /* best-effort optimization */ }
      }
      return output;
    },
    async compile(program, compilerOptions, compiler) {
      let programKey;
      try {
        const fingerprint = JSON.stringify({
          compilerAbi: INCREMENTAL_PARSER_CACHE_VERSION,
          program,
          compilerOptions
        });
        if (typeof fingerprint !== 'string') throw new TypeError('Program cache fingerprint is not serializable');
        programKey = createHash('sha256').update(fingerprint, 'utf8').digest('hex');
      } catch {
        counters.programCacheMisses++;
        return compiler();
      }
      const cacheFile = resolve(cacheRoot, 'program-' + programKey + '.json');
      if (counters.enabled) {
        try {
          const metadata = await lstat(cacheFile);
          if (metadata.isFile() && !metadata.isSymbolicLink() && metadata.size > 0 &&
              metadata.size <= MAX_PROGRAM_CACHE_ENTRY_BYTES) {
            const record = JSON.parse(await readFile(cacheFile, 'utf8'));
            if (record?.format === 'vundeka-program-cache' &&
                record.schemaVersion === INCREMENTAL_PARSER_CACHE_SCHEMA &&
                record.compilerAbi === INCREMENTAL_PARSER_CACHE_VERSION &&
                record.programKey === programKey &&
                record.result?.success === true &&
                typeof record.result.code === 'string' &&
                Array.isArray(record.result.diagnostics)) {
              counters.programCacheHits++;
              return { ...structuredClone(record.result), ast: program };
            }
          }
        } catch { /* absent, stale, corrupt, oversized or symlinked entries compile normally */ }
      }
      counters.programCacheMisses++;
      const result = compiler();
      if (result?.success && typeof result.code === 'string' && counters.enabled) {
        try {
          const serialized = JSON.stringify({
            format: 'vundeka-program-cache',
            schemaVersion: INCREMENTAL_PARSER_CACHE_SCHEMA,
            compilerAbi: INCREMENTAL_PARSER_CACHE_VERSION,
            programKey,
            result: {
              success: true,
              diagnostics: result.diagnostics || [],
              code: result.code
            }
          });
          if (Buffer.byteLength(serialized, 'utf8') <= MAX_PROGRAM_CACHE_ENTRY_BYTES) {
            const temporary = cacheFile + '.' + process.pid + '.' + randomUUID() + '.tmp';
            try {
              await writeFile(temporary, serialized, { flag: 'wx', mode: 0o600 });
              await rename(temporary, cacheFile);
            } catch (error) {
              await rm(temporary, { force: true }).catch(() => {});
              throw error;
            }
          }
        } catch { /* cache writes are best-effort; the compiled result remains authoritative */ }
      }
      return result;
    },
    stats() { return { ...counters }; }
  };
}

const DEFAULT_MAX_PROJECT_DIAGNOSTICS = 500;
const MAX_PROJECT_DIAGNOSTICS_LIMIT = 50000;

export const DEFAULT_PROJECT_RESOURCE_LIMITS = Object.freeze({
  maxSourceBytes: 1_048_576,
  maxProjectSourceBytes: 10_485_760,
  maxProjectModules: 256,
  maxDependencyDepth: 64
});

const MAX_PROJECT_RESOURCE_LIMITS = Object.freeze({
  maxSourceBytes: 16_777_216,
  maxProjectSourceBytes: 134_217_728,
  maxProjectModules: 4096,
  maxDependencyDepth: 256
});

function invalidProjectResourceLimit(message) {
  const error = new RangeError(message);
  error.diagnosticCode = CompilerDiagnosticCode.PROJECT_RESOURCE_LIMIT_EXCEEDED;
  return error;
}

function resolveProjectResourceLimits(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalidProjectResourceLimit('resourceLimits must be an object.');
  }
  const unknown = Object.keys(input).filter(key => !Object.hasOwn(DEFAULT_PROJECT_RESOURCE_LIMITS, key));
  if (unknown.length) throw invalidProjectResourceLimit(`Unknown project resource limit(s): ${unknown.join(', ')}`);

  const limits = {};
  for (const [name, defaultValue] of Object.entries(DEFAULT_PROJECT_RESOURCE_LIMITS)) {
    const value = input[name] ?? defaultValue;
    const maximum = MAX_PROJECT_RESOURCE_LIMITS[name];
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw invalidProjectResourceLimit(`${name} must be an integer between 1 and ${maximum}.`);
    }
    limits[name] = value;
  }
  if (limits.maxProjectSourceBytes < limits.maxSourceBytes) {
    throw invalidProjectResourceLimit('maxProjectSourceBytes must be greater than or equal to maxSourceBytes.');
  }
  return Object.freeze(limits);
}

function createProjectResourceLimitError(name, limit, actual, file) {
  const error = new Error(
    `Project resource limit exceeded: ${name} is ${limit}; the project requires ${actual}. ` +
    'Adjust resourceLimits in vundeka.json only when the larger project is intentional.'
  );
  error.name = 'ProjectResourceLimitError';
  error.diagnosticCode = CompilerDiagnosticCode.PROJECT_RESOURCE_LIMIT_EXCEEDED;
  error.file = file;
  return error;
}

function resolveProjectDiagnosticLimit(options = {}) {
  const limit = options?.maxProjectDiagnostics ?? DEFAULT_MAX_PROJECT_DIAGNOSTICS;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PROJECT_DIAGNOSTICS_LIMIT) {
    throw new RangeError(`maxProjectDiagnostics must be an integer between 1 and ${MAX_PROJECT_DIAGNOSTICS_LIMIT}`);
  }
  return limit;
}

function createProjectDiagnosticCollector(limit) {
  const diagnostics = [];
  let truncated = false;
  let suppressedCount = 0;
  let suppressedErrors = 0;

  function add(items) {
    for (const item of items || []) {
      if (diagnostics.length < limit) {
        diagnostics.push(item);
      } else {
        truncated = true;
        suppressedCount += 1;
        if ((item?.severity || 'error') === 'error') suppressedErrors += 1;
      }
    }
  }

  function list() {
    const result = [...diagnostics];
    if (truncated) {
      result.push(createCompilerDiagnostic({
        code: CompilerDiagnosticCode.PROJECT_DIAGNOSTIC_LIMIT_REACHED,
        severity: 'warning',
        message: `Additional project diagnostics were suppressed after reaching maxProjectDiagnostics (${limit}); ${suppressedCount} item(s) omitted, including ${suppressedErrors} error(s). Increase this option to see more diagnostics.`
      }));
    }
    return result;
  }

  function hasErrors() {
    return suppressedErrors > 0 || diagnostics.some(item => (item?.severity || 'error') === 'error');
  }

  return { add, list, hasErrors };
}

/** Compile an application, its local module graph and approved standard-library imports. */
export async function compileProject(entryFile, options = {}) {
  const maxProjectDiagnostics = resolveProjectDiagnosticLimit(options);
  const projectDiagnostics = createProjectDiagnosticCollector(maxProjectDiagnostics);
  let rootFile;
  let rootDir;
  let incrementalParserCache = null;
  try {
    rootFile = await realpath(resolve(entryFile));
    rootDir = await realpath(resolve(options.rootDir || dirname(rootFile)));
    if (!(await stat(rootFile)).isFile()) throw new ModuleResolutionError('The application entry must be a regular source file.', null, 'PAXI3002');
    if (!isInside(rootDir, rootFile)) throw new ModuleResolutionError('The entry file must be inside the configured project root.', null, 'PAXI3002');

    let projectManifest = null;
    try { projectManifest = JSON.parse(await readFile(resolve(rootDir, 'vundeka.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const resourceLimits = resolveProjectResourceLimits({ ...(projectManifest?.resourceLimits || {}), ...(options.resourceLimits || {}) });
    const sourceOverrides = options.sourceOverrides;
    if (sourceOverrides !== undefined &&
        (!(sourceOverrides instanceof Map) ||
         [...sourceOverrides.values()].some(value => typeof value !== 'string'))) {
      throw new TypeError('sourceOverrides must be a Map of absolute source paths to source text.');
    }
    if (sourceOverrides && sourceOverrides.size > resourceLimits.maxProjectModules + 1) {
      throw createProjectResourceLimitError(
        'maxProjectModules',
        resourceLimits.maxProjectModules + 1,
        sourceOverrides.size,
        'in-memory source overrides'
      );
    }
    if (sourceOverrides) {
      for (const [overridePath, overrideText] of sourceOverrides) {
        if (typeof overridePath !== 'string' || !isAbsolute(overridePath) ||
            typeof overrideText !== 'string') {
          throw new TypeError('sourceOverrides must use absolute file paths and string source text.');
        }
        let canonicalOverride;
        try {
          canonicalOverride = await realpath(overridePath);
        } catch {
          throw new TypeError('Every source override must refer to an existing project source file.');
        }
        if (!isInside(rootDir, canonicalOverride) || !isInside(rootDir, resolve(overridePath))) {
          throw new RangeError('Source overrides must remain inside the configured project root.');
        }
      }
    }
    const rootDependencies = validateDependencyMap(projectManifest?.dependencies, 'dependencies');
    let npmProjectManifest = {};
    try { npmProjectManifest = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new ModuleResolutionError(`package.json could not be read: ${error.message}`, null, 'PAXI3020'); }
    const npmDependencyNames = new Set([
      ...Object.keys(npmProjectManifest.dependencies || {}),
      ...Object.keys(npmProjectManifest.devDependencies || {}),
      ...Object.keys(npmProjectManifest.optionalDependencies || {})
    ]);
    let packageLock = null;
    try { packageLock = JSON.parse(await readFile(resolve(rootDir, 'vundeka.lock.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const packageOwnerRoots = [];
    if (packageLock?.packages && typeof packageLock.packages === 'object' && !Array.isArray(packageLock.packages)) {
      for (const [name, record] of Object.entries(packageLock.packages)) {
        if (!parseVundekaPackageSpecifier(name) || parseVundekaPackageSpecifier(name).exportKey !== '.') continue;
        try {
          const packageDir = await realpath(resolve(rootDir, 'vundeka_modules', ...name.split('/')));
          if (isInside(resolve(rootDir, 'vundeka_modules'), packageDir)) packageOwnerRoots.push({ name, directory: packageDir, dependencies: record?.dependencies || {} });
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    packageOwnerRoots.sort((a, b) => b.directory.length - a.directory.length);

    function getNpmPackageName(specifier) {
      if (typeof specifier !== 'string' || !specifier || specifier.startsWith('.') ||
          specifier.startsWith('/') || specifier.startsWith('#') || specifier.includes('\\\\')) return null;
      const parts = specifier.split('/');
      if (parts[0].startsWith('@')) return parts.length >= 2 ? parts.slice(0, 2).join('/') : null;
      return parts[0];
    }

    function isDeclaredVundekaPackage(specifier, importerFile) {
      const parsed = parseVundekaPackageSpecifier(specifier);
      if (!parsed) return false;
      const owner = packageOwnerRoots.find(item => isInside(item.directory, importerFile));
      const dependencies = owner ? owner.dependencies : rootDependencies;
      return Object.hasOwn(dependencies || {}, parsed.name);
    }

    function resolveNpmImport(importerFile, declaration) {
      const packageName = getNpmPackageName(declaration.source);
      if (!packageName) return null;
      const isNodeBuiltin = declaration.source.startsWith('node:') ||
        builtinModules.includes(declaration.source) ||
        builtinModules.includes(declaration.source.replace(/^node:/, ''));
      if (isNodeBuiltin) {
        throw new ModuleResolutionError(`Node.js built-in module ${JSON.stringify(declaration.source)} cannot be bundled into a browser application.`, declaration, 'PAXI3021');
      }
      if (isDeclaredVundekaPackage(declaration.source, importerFile)) return null;
      if (!npmDependencyNames.has(packageName)) {
        throw new ModuleResolutionError(
          `npm package ${JSON.stringify(packageName)} is not declared in package.json. Add it to dependencies or devDependencies, install it, and rebuild.`,
          declaration,
          'PAXI3020'
        );
      }
      const exports = new Map();
      for (const item of declaration.specifiers || []) {
        if (/^[A-Z]/.test(item.local)) {
          throw new ModuleResolutionError(
            `Imported npm binding ${JSON.stringify(item.local)} uses the component naming convention. This release supports callable JavaScript bindings, not third-party component renderers; import a lower-case utility function instead.`,
            declaration,
            'PAXI3022'
          );
        }
        exports.set(item.imported, {
          type: 'function',
          symbol: item.local,
          imported: item.imported,
          runtimeSource: declaration.source,
          minArgs: 0,
          maxArgs: 64
        });
      }
      return { exports, npm: true };
    }

    async function resolvePackageSource(importerFile, declaration) {
      const parsedSpecifier = parseVundekaPackageSpecifier(declaration.source);
      if (!parsedSpecifier) throw new ModuleResolutionError(`Unsupported package specifier ${JSON.stringify(declaration.source)}.`, declaration, 'PAXI3003');
      const owner = packageOwnerRoots.find(item => isInside(item.directory, importerFile));
      const allowedDependencies = owner ? owner.dependencies : rootDependencies;
      if (!Object.hasOwn(allowedDependencies || {}, parsedSpecifier.name)) {
        const ownerLabel = owner ? `package ${owner.name}` : 'this project';
        throw new ModuleResolutionError(`Package ${parsedSpecifier.name} is not declared as a dependency of ${ownerLabel}. Add it with vundeka add and run vundeka install.`, declaration, 'PAXI3017');
      }
      if (!packageLock || packageLock.lockfileVersion !== 1 || (projectManifest && (packageLock.project?.name !== projectManifest.name || packageLock.project?.version !== projectManifest.version)) || JSON.stringify(Object.fromEntries(Object.entries(packageLock.dependencies || {}).sort(([a], [b]) => a.localeCompare(b)))) !== JSON.stringify(Object.fromEntries(Object.entries(rootDependencies).sort(([a], [b]) => a.localeCompare(b))))) {
        throw new ModuleResolutionError('The Vundeka package lock is missing, unsupported or out of sync with vundeka.json. Run vundeka install.', declaration, 'PAXI3018');
      }
      try {
        const result = await resolveInstalledPackage(rootDir, parsedSpecifier.name, parsedSpecifier.exportKey);
        return result.file;
      } catch (error) {
        throw new ModuleResolutionError(error.message, declaration, 'PAXI3018');
      }
    }

    let projectSourceBytes = 0;
    const countedSourceFiles = new Set();
    const visitedSourceFiles = new Set([rootFile]);

    async function readBoundedSource(file) {
      const relativeFile = relative(rootDir, file).split(sep).join('/');
      const override = sourceOverrides?.get(file) ?? sourceOverrides?.get(resolve(file));
      const metadata = await stat(file);
      if (!metadata.isFile()) {
        throw new ModuleResolutionError('A project source module must be a regular file.', null, 'PAXI3002');
      }
      if (override === undefined && metadata.size > resourceLimits.maxSourceBytes) {
        throw createProjectResourceLimitError('maxSourceBytes', resourceLimits.maxSourceBytes, metadata.size, relativeFile);
      }
      const content = override === undefined ? await readFile(file, 'utf8') : override;
      const sourceBytes = Buffer.byteLength(content, 'utf8');
      if (!countedSourceFiles.has(file) &&
          projectSourceBytes + sourceBytes > resourceLimits.maxProjectSourceBytes) {
        throw createProjectResourceLimitError(
          'maxProjectSourceBytes',
          resourceLimits.maxProjectSourceBytes,
          projectSourceBytes + sourceBytes,
          relativeFile
        );
      }
      const actualBytes = sourceBytes;
      if (actualBytes > resourceLimits.maxSourceBytes) {
        throw createProjectResourceLimitError('maxSourceBytes', resourceLimits.maxSourceBytes, actualBytes, relativeFile);
      }
      if (!countedSourceFiles.has(file)) {
        if (projectSourceBytes + actualBytes > resourceLimits.maxProjectSourceBytes) {
          throw createProjectResourceLimitError(
            'maxProjectSourceBytes',
            resourceLimits.maxProjectSourceBytes,
            projectSourceBytes + actualBytes,
            relativeFile
          );
        }
        countedSourceFiles.add(file);
        projectSourceBytes += actualBytes;
      }
      return content;
    }

    const source = await readBoundedSource(rootFile);
    const rootSourceName = relative(rootDir, rootFile).split(sep).join('/');
    incrementalParserCache = await createIncrementalParserCache(rootDir, options.cacheDirectory, options.maxDiagnostics);
    const rootParse = await incrementalParserCache.parse('program', rootFile, source, () => parseWithDiagnostics(source, {
      fileName: rootSourceName,
      maxDiagnostics: options.maxDiagnostics
    }));
    projectDiagnostics.add(rootParse.diagnostics);
    if (!rootParse.ast) {
      return { success: false, ast: null, diagnostics: projectDiagnostics.list(), code: null, modules: [], incremental: incrementalParserCache.stats() };
    }
    const program = attachSourceContext(rootParse.ast, {
      name: rootSourceName,
      text: source
    });
    const moduleCache = new Map();
    const active = [rootFile];
    const allModuleComponents = [];
    const allModuleFunctions = [];
    const allModuleConstants = [];
    const addedSymbols = new Set();
    const resolvedFiles = new Set();
    const moduleGraph = Object.create(null);
    const externalImports = [];
    const valueBindings = new Map();
    const stdRuntime = options.compiler?.stdRuntimeImport || '/packages/std';
    const curatedRuntimeBase = options.compiler?.curatedRuntimeBase || '/packages';

    async function resolveSource(importerFile, declaration) {
      const specifier = declaration.source;
      if (typeof specifier !== 'string' || !specifier.startsWith('.') || specifier.startsWith('..\\') || specifier.includes('\\') || /[?#\0]/.test(specifier) || isAbsolute(specifier)) {
        throw new ModuleResolutionError(`Local module imports must use a relative .vdk or .paxi path; received ${JSON.stringify(specifier)}.`, declaration, 'PAXI3003');
      }
      const base = resolve(dirname(importerFile), specifier);
      const extension = extname(base).toLowerCase();
      const candidates = extension ? (['.vdk', '.paxi'].includes(extension) ? [base] : []) : [`${base}.vdk`, `${base}.paxi`];
      if (!candidates.length) throw new ModuleResolutionError('Vundeka source imports must target .vdk or .paxi files.', declaration, 'PAXI3003');
      for (const candidate of candidates) {
        try {
          const actual = await realpath(candidate);
          if (!(await stat(actual)).isFile()) continue;
          if (!isInside(rootDir, actual)) throw new ModuleResolutionError('Module resolution cannot escape the configured project root.', declaration, 'PAXI3004');
          return actual;
        } catch (error) {
          if (error instanceof ModuleResolutionError) throw error;
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        }
      }
      throw new ModuleResolutionError(`Cannot resolve module ${JSON.stringify(specifier)} from ${relative(rootDir, importerFile)}. Tried ${candidates.map(file => relative(rootDir, file)).join(' and ')}.`, declaration, 'PAXI3005');
    }

    function addExternalImport(sourceSpecifier, exportRecord, localSymbol, declaration) {
      if (exportRecord.type !== 'function' && exportRecord.type !== 'namespace') {
        throw new ModuleResolutionError(`Only standard-library functions and namespaces can be imported from ${JSON.stringify(sourceSpecifier)}.`, declaration, 'PAXI3016');
      }
      externalImports.push({
        source: sourceSpecifier,
        imported: exportRecord.imported,
        local: localSymbol,
        runtimeSource: exportRecord.runtimeSource
      });
      valueBindings.set(localSymbol, exportRecord.type === 'namespace'
        ? { kind: 'namespace', members: exportRecord.members }
        : { kind: 'function', minArgs: exportRecord.minArgs, maxArgs: exportRecord.maxArgs, ...(exportRecord.returns ? { returns: exportRecord.returns } : {}) });
    }

    async function loadModule(file, depth) {
      if (depth > resourceLimits.maxDependencyDepth) {
        throw createProjectResourceLimitError(
          'maxDependencyDepth',
          resourceLimits.maxDependencyDepth,
          depth,
          relative(rootDir, file).split(sep).join('/')
        );
      }
      if (active.includes(file)) {
        const cycle = [...active.slice(active.indexOf(file)), file].map(item => relative(rootDir, item)).join(' -> ');
        throw new ModuleResolutionError(`Circular module dependency detected: ${cycle}`, null, 'PAXI3006');
      }
      if (moduleCache.has(file)) return moduleCache.get(file);
      if (!visitedSourceFiles.has(file)) {
        if (visitedSourceFiles.size >= resourceLimits.maxProjectModules) {
          throw createProjectResourceLimitError(
            'maxProjectModules',
            resourceLimits.maxProjectModules,
            visitedSourceFiles.size + 1,
            relative(rootDir, file).split(sep).join('/')
          );
        }
        visitedSourceFiles.add(file);
      }
      active.push(file);
      let moduleAst;
      const relativeFile = relative(rootDir, file).split(sep).join('/');
      try {
        const moduleSource = await readBoundedSource(file);
        const parsedModule = await incrementalParserCache.parse('module', file, moduleSource, () => parseModuleWithDiagnostics(moduleSource, {
          fileName: relativeFile,
          maxDiagnostics: options.maxDiagnostics
        }));
        projectDiagnostics.add(parsedModule.diagnostics);
        if (!parsedModule.ast) {
          const parseError = new Error(parsedModule.diagnostics[0]?.message || `Unable to parse module ${relativeFile}`);
          parseError.diagnostics = parsedModule.diagnostics;
          throw parseError;
        }
        moduleAst = attachSourceContext(parsedModule.ast, {
          name: relativeFile,
          text: moduleSource
        });
        for (const declaration of moduleAst.imports) declaration.sourceFile = relativeFile;
        annotateSource(moduleAst.components, relativeFile);
        for (const declaration of [...moduleAst.functions, ...moduleAst.constants]) declaration.sourceFile = relativeFile;
      } catch (error) {
        if (error instanceof ModuleResolutionError) throw error;
        error.message = `${relativeFile}: ${error.message}`;
        error.file = relativeFile;
        throw error;
      }

      const declarations = [...moduleAst.components, ...moduleAst.functions, ...moduleAst.constants];
      const declarationNames = new Set();
      const symbolMap = new Map();
      const { digest } = moduleName(file, rootDir);
      for (const item of declarations) {
        const isComponent = item.type === 'ComponentDeclaration';
        const valid = isComponent ? COMPONENT_NAME.test(item.name) : VALUE_NAME.test(item.name);
        if (!valid || RESERVED_NAMES.has(item.name) || item.name.startsWith('__')) {
          throw new ModuleResolutionError(`${isComponent ? 'Component' : 'Function/constant'} names must be valid non-reserved identifiers; received ${JSON.stringify(item.name)}.`, item, 'PAXI3013');
        }
        if (declarationNames.has(item.name)) throw new ModuleResolutionError(`Duplicate declaration ${JSON.stringify(item.name)} in ${relativeFile}.`, item, 'PAXI3007');
        declarationNames.add(item.name);
        symbolMap.set(item.name, `Vdk${digest}${item.name}`);
      }

      const exports = new Map();
      for (const item of declarations) {
        if (!item.exported) continue;
        if (exports.has(item.name)) throw new ModuleResolutionError(`Duplicate export ${JSON.stringify(item.name)} in ${relativeFile}.`, item, 'PAXI3008');
        const type = item.type === 'ComponentDeclaration' ? 'component' : item.type === 'FunctionDeclaration' ? 'function' : 'constant';
        exports.set(item.name, { type, symbol: symbolMap.get(item.name) });
      }

      const importAliases = new Set();
      const dependencies = [];
      const directDependencies = [];
      moduleGraph[relativeFile] = directDependencies;
      for (const declaration of moduleAst.imports) {
        if (BUILTIN_MODULES.has(declaration.source)) continue;
        if (!declaration.specifiers?.length) {
          throw new ModuleResolutionError('Imports must name at least one export.', declaration, 'PAXI3009');
        }
        let dependency;
        const isStd = declaration.source === '@vundeka/std' || declaration.source.startsWith('@vundeka/std/');
        const isCurated = CURATED_MODULES.has(declaration.source);
        const hasVundekaSpecifier = Boolean(parseVundekaPackageSpecifier(declaration.source));
        const declaredVundeka = hasVundekaSpecifier && isDeclaredVundekaPackage(declaration.source, file);
        const npmName = getNpmPackageName(declaration.source);
        const declaredNpm = typeof npmName === 'string' && npmDependencyNames.has(npmName);
        const hasDefaultImport = declaration.specifiers.some(item => item.imported === 'default');
        const npmImportIntent = hasDefaultImport && Boolean(npmName);
        const isVundekaPackage = !isStd && !isCurated && !npmImportIntent && hasVundekaSpecifier && (declaredVundeka || !declaredNpm);
        const isNpm = !isStd && !isCurated && !isVundekaPackage && Boolean(npmName);
        if (declaration.specifiers.some(item => item.imported === 'default') && !isNpm) {
          throw new ModuleResolutionError('Vundeka source modules require named imports; default imports are supported for declared npm dependencies only.', declaration, 'PAXI3009');
        }
        if (isStd || isCurated) {
          dependency = await resolveStandardModule(declaration.source, declaration, String(stdRuntime).replace(/\/$/, ''), String(curatedRuntimeBase).replace(/\/$/, ''));
        } else {
          dependency = isNpm ? resolveNpmImport(file, declaration) : null;
          if (!dependency) {
            const dependencyFile = parseVundekaPackageSpecifier(declaration.source)
              ? await resolvePackageSource(file, declaration)
              : await resolveSource(file, declaration);
            directDependencies.push(relative(rootDir, dependencyFile).split(sep).join('/'));
            dependency = await loadModule(dependencyFile, depth + 1);
            dependencies.push(...dependency.files);
          }
        }
        for (const specifier of declaration.specifiers) {
          if (!VALUE_NAME.test(specifier.local) || RESERVED_NAMES.has(specifier.local) || specifier.local.startsWith('__')) {
            throw new ModuleResolutionError(`Imported aliases must be valid non-reserved identifiers; received ${JSON.stringify(specifier.local)}.`, declaration, 'PAXI3013');
          }
          if (importAliases.has(specifier.local) || declarationNames.has(specifier.local)) {
            throw new ModuleResolutionError(`Imported name ${JSON.stringify(specifier.local)} conflicts with another name in ${relativeFile}.`, declaration, 'PAXI3010');
          }
          const exported = dependency.exports.get(specifier.imported);
          if (!exported) throw new ModuleResolutionError(`Module ${JSON.stringify(declaration.source)} does not export ${JSON.stringify(specifier.imported)}.`, declaration, 'PAXI3011');
          const localSymbol = `Vdk${digest}Import${specifier.local}`;
          importAliases.add(specifier.local);
          symbolMap.set(specifier.local, localSymbol);
          if (dependency.npm || declaration.source === '@vundeka/std' || declaration.source.startsWith('@vundeka/std/') || CURATED_MODULES.has(declaration.source)) {
            addExternalImport(declaration.source, { ...exported, runtimeSource: exported.runtimeSource || declaration.source }, localSymbol, declaration);
            if (dependency.npm) valueBindings.set(localSymbol, { kind: 'npm', minArgs: 0, maxArgs: 64 });
          } else {
            // Local Vundeka module exports are linked to their generated declarations.
            symbolMap.set(specifier.local, exported.symbol);
          }
        }
      }

      for (const component of moduleAst.components) {
        component.name = symbolMap.get(component.name);
        mapNodes(component.children, symbolMap, new Set(component.params));
        if (addedSymbols.has(component.name)) throw new ModuleResolutionError(`Internal module symbol collision for ${component.name}.`, component, 'PAXI3012');
        addedSymbols.add(component.name);
        component.moduleId = relativeFile;
        allModuleComponents.push(component);
      }
      for (const fn of moduleAst.functions) {
        fn.name = symbolMap.get(fn.name);
        fn.value = mapValue(fn.value, symbolMap, new Set(fn.params));
        fn.body = mapFunctionStatements(fn.body, symbolMap, new Set(fn.params));
        if (addedSymbols.has(fn.name)) throw new ModuleResolutionError(`Internal module symbol collision for ${fn.name}.`, fn, 'PAXI3012');
        addedSymbols.add(fn.name);
        fn.moduleId = relativeFile;
        allModuleFunctions.push(fn);
      }
      for (const constant of moduleAst.constants) {
        constant.name = symbolMap.get(constant.name);
        constant.value = mapValue(constant.value, symbolMap);
        if (addedSymbols.has(constant.name)) throw new ModuleResolutionError(`Internal module symbol collision for ${constant.name}.`, constant, 'PAXI3012');
        addedSymbols.add(constant.name);
        constant.moduleId = relativeFile;
        allModuleConstants.push(constant);
      }
      const result = { exports, files: [...new Set([file, ...dependencies])] };
      moduleCache.set(file, result);
      resolvedFiles.add(file);
      active.pop();
      return result;
    }

    moduleGraph[rootSourceName] = [];
    const rootSymbols = new Map(program.components.map(component => [component.name, component.name]));
    const localRootNames = new Set([
      ...program.components.map(item => item.name),
      ...program.functions.map(item => item.name),
      ...program.constants.map(item => item.name),
      ...program.app.states.map(item => item.name)
    ]);
    const rootAliases = new Set();
    for (const declaration of program.imports) {
      if (BUILTIN_MODULES.has(declaration.source)) continue;
      if (!declaration.specifiers?.length) {
        throw new ModuleResolutionError('Imports must name at least one export.', declaration, 'PAXI3009');
      }
      const isStd = declaration.source === '@vundeka/std' || declaration.source.startsWith('@vundeka/std/');
      const isCurated = CURATED_MODULES.has(declaration.source);
      const hasVundekaSpecifier = Boolean(parseVundekaPackageSpecifier(declaration.source));
      const declaredVundeka = hasVundekaSpecifier && isDeclaredVundekaPackage(declaration.source, rootFile);
      const npmName = getNpmPackageName(declaration.source);
      const declaredNpm = typeof npmName === 'string' && npmDependencyNames.has(npmName);
      const hasDefaultImport = declaration.specifiers.some(item => item.imported === 'default');
      const npmImportIntent = hasDefaultImport && Boolean(npmName);
      const isVundekaPackage = !isStd && !isCurated && !npmImportIntent && hasVundekaSpecifier && (declaredVundeka || !declaredNpm);
      const isNpm = !isStd && !isCurated && !isVundekaPackage && Boolean(npmName);
      if (declaration.specifiers.some(item => item.imported === 'default') && !isNpm) {
        throw new ModuleResolutionError('Default imports are supported for declared npm dependencies only; Vundeka source modules use named imports.', declaration, 'PAXI3009');
      }
      let imported;
      if (isStd || isCurated) {
        imported = await resolveStandardModule(declaration.source, declaration, String(stdRuntime).replace(/\/$/, ''), String(curatedRuntimeBase).replace(/\/$/, ''));
      } else if (isNpm) {
        imported = resolveNpmImport(rootFile, declaration);
      } else {
        const dependencyFile = isVundekaPackage
          ? await resolvePackageSource(rootFile, declaration)
          : await resolveSource(rootFile, declaration);
        moduleGraph[rootSourceName].push(relative(rootDir, dependencyFile).split(sep).join('/'));
        imported = await loadModule(dependencyFile, 1);
      }
      for (const specifier of declaration.specifiers) {
        const exported = imported.exports.get(specifier.imported);
        if (!exported) throw new ModuleResolutionError(`Module ${JSON.stringify(declaration.source)} does not export ${JSON.stringify(specifier.imported)}.`, declaration, 'PAXI3011');
        const isComponent = exported.type === 'component';
        if (!(isComponent ? COMPONENT_NAME.test(specifier.local) : VALUE_NAME.test(specifier.local)) || RESERVED_NAMES.has(specifier.local) || specifier.local.startsWith('__')) {
          throw new ModuleResolutionError(`Imported ${exported.type} alias must be a valid non-reserved identifier; received ${JSON.stringify(specifier.local)}.`, declaration, 'PAXI3013');
        }
        if (rootAliases.has(specifier.local) || localRootNames.has(specifier.local)) {
          throw new ModuleResolutionError(`Imported name ${JSON.stringify(specifier.local)} conflicts with an existing app, component or value name.`, declaration, 'PAXI3010');
        }
        rootAliases.add(specifier.local);
        if (isStd || isCurated || isNpm) {
          const localSymbol = `VdkRoot${specifier.local}`;
          addExternalImport(declaration.source, { ...exported, runtimeSource: exported.runtimeSource || declaration.source }, localSymbol, declaration);
          if (isNpm) valueBindings.set(localSymbol, { kind: 'npm', minArgs: 0, maxArgs: 64 });
          rootSymbols.set(specifier.local, localSymbol);
        } else {
          rootSymbols.set(specifier.local, exported.symbol);
        }
      }
    }

    for (const component of program.components) mapNodes(component.children, rootSymbols, new Set(component.params));
    for (const fn of program.functions) {
      fn.value = mapValue(fn.value, rootSymbols, new Set(fn.params));
      fn.body = mapFunctionStatements(fn.body, rootSymbols, new Set(fn.params));
    }
    for (const constant of program.constants) constant.value = mapValue(constant.value, rootSymbols);
    for (const page of program.app.pages) mapNodes(page.children, rootSymbols);

    program.imports = program.imports.filter(item => BUILTIN_MODULES.has(item.source));
    program.components = [...allModuleComponents, ...program.components];
    program.functions = [...allModuleFunctions, ...program.functions];
    program.constants = [...allModuleConstants, ...program.constants];
    program.externalImports = externalImports;
    program.valueBindings = valueBindings;

    const manifestRuntime = projectManifest?.runtime || {};
    const callerCompilerOptions = options.compiler || {};
    const runtimeTarget = callerCompilerOptions.runtimeTarget || manifestRuntime.target ||
      (extname(rootFile).toLowerCase() === '.vdk' ? 'frontend' : 'legacy');
    const compilerOptions = {
      ...(manifestRuntime.import ? { runtimeImport: manifestRuntime.import } : {}),
      ...callerCompilerOptions,
      runtimeTarget
    };
    const moduleCodegenOrder = [...resolvedFiles].map(file => relative(rootDir, file).split(sep).join('/'));
    const moduleCodegen = await incrementalParserCache.moduleCodegen(program, moduleCodegenOrder, moduleGraph, compilerOptions);
    const result = await incrementalParserCache.compile(program, compilerOptions, () => compileProgram(program, { ...compilerOptions, moduleCodegen, moduleCodegenOrder }));
    projectDiagnostics.add(result.diagnostics);
    const diagnostics = projectDiagnostics.list();
    const hasErrors = projectDiagnostics.hasErrors();
    return {
      ...result,
      success: !hasErrors && result.success,
      diagnostics,
      code: hasErrors ? null : result.code,
      runtimeTarget,
      modules: [...resolvedFiles].map(file => relative(rootDir, file).split(sep).join('/')),
      moduleGraph: Object.fromEntries(Object.entries(moduleGraph).map(([file, dependencies]) => [
        file,
        [...new Set(dependencies)].sort()
      ])),
      incremental: incrementalParserCache?.stats() || { enabled: false, cacheHits: 0, cacheMisses: 0, parsedFiles: 0, reusedFiles: 0 }
    };
  } catch (error) {
    // Parser diagnostics from an imported module are already collected before
    // its AST is rejected. Add only a new resolution/runtime diagnostic here.
    if (!Array.isArray(error.diagnostics)) projectDiagnostics.add([diagnostic(error)]);
    return {
      success: false,
      ast: null,
      diagnostics: projectDiagnostics.list(),
      code: null,
      modules: [],
      incremental: incrementalParserCache?.stats() || { enabled: false, cacheHits: 0, cacheMisses: 0, parsedFiles: 0, reusedFiles: 0 }
    };
  }
}
