export interface BrowserCompilerOptions {
  fileName?: string;
  sourceName?: string;
  maxDiagnostics?: number;
  mountSelector?: string;
  runtimeImport?: string;
  stateRuntimeImport?: string;
  httpRuntimeImport?: string;
  stdRuntimeImport?: string;
  runtimeTarget?: "frontend" | "legacy";
  development?: boolean;
  [option: string]: unknown;
}

export interface BrowserCompilerDiagnostic {
  code?: string;
  diagnosticCode?: string;
  severity: "error" | "warning" | "info";
  message: string;
  file?: string | null;
  line?: number;
  column?: number;
}

export interface BrowserCompileResult {
  success: boolean;
  ast: unknown | null;
  diagnostics: BrowserCompilerDiagnostic[];
  code: string | null;
}

export interface BrowserPreviewResult extends BrowserCompileResult {
  module?: Record<string, unknown>;
  dispose(): void;
}

export declare function compileForBrowser(source: string, options?: BrowserCompilerOptions): BrowserCompileResult;
export declare function runInBrowser(source: string, options?: BrowserCompilerOptions): Promise<BrowserPreviewResult>;
export declare const browserCompilerRuntime: Readonly<{
  frontend: string;
  browserCapabilities: string;
}>;


export type BrowserVirtualFiles = Map<string, string> | Record<string, string>;

export interface BrowserProjectResourceLimits {
  maxSourceBytes?: number;
  maxProjectSourceBytes?: number;
  maxProjectModules?: number;
  maxDependencyDepth?: number;
}

export interface BrowserPackageLockRecord {
  version: string;
  resolved: string;
  integrity: string;
  dependencies: Record<string, string>;
}

export interface BrowserDependencyLock {
  lockfileVersion: 1;
  project: { name: string; version: string };
  dependencies: Record<string, string>;
  packages: Record<string, BrowserPackageLockRecord>;
}

export interface BrowserPackageApproval {
  /** Exact package version approved by the trusted IDE host. */
  version: string;
  /** Exact SHA-256 integrity from the Vundeka dependency lockfile. */
  integrity: string;
}

export type BrowserPackageSources = Map<string, BrowserVirtualFiles> | Record<string, BrowserVirtualFiles>;

export interface BrowserProjectCompilerOptions extends BrowserCompilerOptions {
  files: BrowserVirtualFiles;
  /** Optional entry source override; useful for an unsaved editor buffer. */
  source?: string;
  resourceLimits?: BrowserProjectResourceLimits;
  maxProjectDiagnostics?: number;
  /** Project vundeka.lock.json content. */
  dependencyLock?: BrowserDependencyLock;
  /** Trusted IDE-host allowlist, never derived from the project's source files. */
  packagePolicy?: Record<string, BrowserPackageApproval>;
  /** In-memory package snapshots keyed by exact package name. */
  packageSources?: BrowserPackageSources;
}

export interface BrowserProjectCompileResult extends BrowserCompileResult {
  modules: string[];
  moduleGraph: Record<string, string[]>;
  packages?: Record<string, { version: string; integrity: string }>;
  runtimeTarget?: "frontend" | "legacy";
}

export declare function compileProjectForBrowser(
  entryFile: string,
  options: BrowserProjectCompilerOptions
): Promise<BrowserProjectCompileResult>;
