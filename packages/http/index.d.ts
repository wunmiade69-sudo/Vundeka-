export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
export type HttpCredentials = 'omit' | 'same-origin' | 'include';
export type HttpResponseType = 'auto' | 'json' | 'text' | 'blob' | 'arrayBuffer';
export type QueryScalar = string | number | boolean | bigint | Date;
export type QueryParams = URLSearchParams | Record<string, QueryScalar | null | undefined | readonly (QueryScalar | null | undefined)[]>;

export interface SchemaContext {
  method?: HttpMethod;
  url?: string;
  status?: number;
  statusText?: string;
  headers?: Headers;
  ok?: boolean;
}

/** A synchronous parser/validator. Compatible with Zod's parse/safeParse shape. */
export type RuntimeSchema<T> =
  | ((value: unknown, context?: SchemaContext) => T | boolean | void)
  | { parse(value: unknown): T }
  | { safeParse(value: unknown): { success: true; data: T } | { success: false; error?: { issues?: unknown[] }; issues?: unknown[] } };

export interface TokenRequestContext {
  url: string;
  method: HttpMethod;
  signal: AbortSignal;
}

export interface HttpClientOptions {
  timeout?: number;
  headers?: HeadersInit;
  credentials?: HttpCredentials;
  allowedOrigins?: string[];
  getToken?: (context: TokenRequestContext) => string | null | undefined | Promise<string | null | undefined>;
}

export interface HttpRequestOptions<TRequest = unknown, TResponse = unknown> {
  params?: QueryParams;
  headers?: HeadersInit;
  credentials?: HttpCredentials;
  timeout?: number;
  signal?: AbortSignal;
  responseType?: HttpResponseType;
  requestId?: string;
  getToken?: (context: TokenRequestContext) => string | null | undefined | Promise<string | null | undefined>;
  requestSchema?: RuntimeSchema<TRequest>;
  responseSchema?: RuntimeSchema<TResponse>;
}

export interface HttpResponse<T = unknown> {
  data: T;
  status: number;
  statusText: string;
  headers: Headers;
  url: string;
  ok: boolean;
  requestId?: string;
}

export class VundekaHttpError extends Error {
  code: string;
  status?: number;
  statusText?: string;
  data?: unknown;
  url?: string;
  method?: HttpMethod;
  headers?: Headers;
  requestId?: string;
  retryAfter?: string;
  issues?: unknown[];
}
export class VundekaNetworkError extends VundekaHttpError {}
export class VundekaTimeoutError extends VundekaHttpError {}
export class VundekaCancelError extends VundekaHttpError {}
export class VundekaOriginError extends VundekaHttpError {}
export class VundekaResponseError extends VundekaHttpError {}
export class VundekaValidationError extends VundekaHttpError {}

export interface HttpClient {
  readonly baseURL: string;
  request<TResponse = unknown, TRequest = unknown>(method: HttpMethod, path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<TResponse>;
  requestWithMeta<TResponse = unknown, TRequest = unknown>(method: HttpMethod, path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<HttpResponse<TResponse>>;
  get<TResponse = unknown>(path: string, options?: HttpRequestOptions<never, TResponse>): Promise<TResponse>;
  head(path: string, options?: HttpRequestOptions<never, null>): Promise<null>;
  post<TRequest = unknown, TResponse = unknown>(path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<TResponse>;
  put<TRequest = unknown, TResponse = unknown>(path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<TResponse>;
  patch<TRequest = unknown, TResponse = unknown>(path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<TResponse>;
  delete<TRequest = unknown, TResponse = unknown>(path: string, body?: TRequest, options?: HttpRequestOptions<TRequest, TResponse>): Promise<TResponse>;
  options<TResponse = unknown>(path: string, options?: HttpRequestOptions<never, TResponse>): Promise<TResponse>;
}

export function createHttpClient(baseURL?: string, options?: HttpClientOptions): HttpClient;

export interface ApiEndpoint<TInput = void, TOutput = unknown> {
  method?: HttpMethod;
  path: string | ((input: TInput) => string);
  body?: TInput | ((input: TInput) => unknown);
  params?: QueryParams | ((input: TInput) => QueryParams);
  requestSchema?: RuntimeSchema<unknown>;
  responseSchema?: RuntimeSchema<TOutput>;
}
type EndpointInput<TEndpoint> = Extract<TEndpoint extends { path: infer TPath } ? TPath : never, (input: any) => string> extends (input: infer TInput) => string
  ? TInput
  : Extract<TEndpoint extends { body?: infer TBody } ? TBody : never, (input: any) => unknown> extends (input: infer TInput) => unknown
    ? TInput : void;
type EndpointOutput<TEndpoint> = NonNullable<TEndpoint extends { responseSchema?: infer TSchema } ? TSchema : never> extends RuntimeSchema<infer TOutput>
  ? TOutput : unknown;
type EndpointArgs<TEndpoint> = [EndpointInput<TEndpoint>] extends [void]
  ? [input?: void, options?: HttpRequestOptions<unknown, EndpointOutput<TEndpoint>>]
  : [input: EndpointInput<TEndpoint>, options?: HttpRequestOptions<unknown, EndpointOutput<TEndpoint>>];
export type ApiClient<TEndpoints extends Record<string, ApiEndpoint<any, any>>> = {
  readonly [K in keyof TEndpoints]: (...args: EndpointArgs<TEndpoints[K]>) => Promise<EndpointOutput<TEndpoints[K]>>;
};
export function createApiClient<TEndpoints extends Record<string, ApiEndpoint<any, any>>>(httpClient: HttpClient, endpoints: TEndpoints): ApiClient<TEndpoints>;
