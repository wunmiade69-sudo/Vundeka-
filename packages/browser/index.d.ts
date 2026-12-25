export type BrowserCapability =
  | "clipboard.read"
  | "clipboard.write"
  | "dom.focus"
  | "dom.selection"
  | "dom.edit"
  | "timers.delay";

export interface BrowserHostBridgeOptions {
  /** Document or element subtree that contains the IDE's editor controls. */
  root?: Document | Element;
  /** Capabilities granted by trusted host code. Omitted capabilities are denied. */
  capabilities?: readonly BrowserCapability[] | Set<BrowserCapability>;
  clipboard?: Pick<Clipboard, "readText" | "writeText">;
  setTimeout?: typeof globalThis.setTimeout;
}

export interface BrowserHostBridge {
  copyText(value: string): Promise<boolean>;
  readText(): Promise<string>;
  focusElement(id: string): boolean;
  setSelectionRange(id: string, start: number, end: number, direction?: "none" | "forward" | "backward"): {
    start: number; end: number; direction: "none" | "forward" | "backward";
  };
  replaceSelection(id: string, text: string): string;
  delay(milliseconds: number): Promise<boolean>;
  dispose(): void;
}

export declare function createBrowserHostBridge(options?: BrowserHostBridgeOptions): BrowserHostBridge;
/** Install host-granted capabilities for imported @vundeka/browser functions. Returns a disposer. */
export declare function installBrowserHostBridge(options?: BrowserHostBridgeOptions): () => void;
export declare function copyText(value: string): Promise<boolean>;
export declare function readText(): Promise<string>;
export declare function focusElement(id: string): boolean;
export declare function setSelectionRange(id: string, start: number, end: number, direction?: "none" | "forward" | "backward"): {
  start: number; end: number; direction: "none" | "forward" | "backward";
};
export declare function replaceSelection(id: string, text: string): string;
export declare function delay(milliseconds: number): Promise<boolean>;
export declare const browserCapabilities: readonly BrowserCapability[];
