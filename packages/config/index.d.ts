import type { AuthProvider } from '../auth/index.js';
import type { DataAdapter } from '../data/index.js';

export type PublicEnvironment = Readonly<Record<string, string>>;
export interface VundekaRuntimeConfig {
  publicEnv?: Record<string, string>;
  authProvider?: AuthProvider;
  dataAdapter?: DataAdapter;
  apiBaseUrl?: string;
  allowedOrigins?: string[];
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  timeout?: number;
  getToken?: () => string | null | Promise<string | null>;
}

declare global {
  // Host-injected runtime configuration. Only publicEnv is emitted by the CLI.
  // Providers are installed by trusted bootstrap code and are never serialized.
  var VUNDEKA_CONFIG: VundekaRuntimeConfig | undefined;
}

export function getPublicConfig(): PublicEnvironment;
export function getPublicEnv(name: string): string | undefined;
export function hasPublicEnv(name: string): boolean;
export function getAuthProvider<User extends { id: string | number } = { id: string | number }>(): AuthProvider<User> & Required<Pick<AuthProvider<User>, 'getSession'>>;
export function getDataAdapter(): DataAdapter;
