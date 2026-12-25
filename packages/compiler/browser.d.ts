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
