export type AgentCapabilityDeclaration = {
  name: string;
  tools: readonly string[];
  capabilities: readonly string[];
};

export type ToolCapabilityDeclaration = {
  name: string;
  capability: string;
  effect: 'read' | 'write';
  approval: 'required' | 'none';
};

export type AgentPrincipal = {
  subjectId: string;
  tenantId: string;
};

export type AgentResourceScope = {
  type: string;
  id: string;
  tenantId: string;
};

export type HostCapabilityGrant = {
  capability: string;
  tenantId: string;
  resourceType: string;
  resourceId: string;
};

export type PrincipalCapabilityGrant = HostCapabilityGrant & {
  subjectId: string;
};

export type AuthorizationDecision =
  | { allowed: true; requiresApproval: false; reason: 'authorized' }
  | { allowed: false; requiresApproval: true; reason: 'approval_required' }
  | {
      allowed: false;
      requiresApproval: false;
      reason:
        | 'invalid_request'
        | 'invalid_contract'
        | 'invalid_scope'
        | 'tenant_mismatch'
        | 'tool_not_declared'
        | 'capability_not_declared'
        | 'unsafe_write_policy'
        | 'host_capability_not_granted'
        | 'principal_capability_not_granted';
    };

export function authorizeToolCall(request: {
  agent: AgentCapabilityDeclaration;
  tool: ToolCapabilityDeclaration;
  principal: AgentPrincipal;
  resource: AgentResourceScope;
  hostGrants: readonly HostCapabilityGrant[];
  principalGrants: readonly PrincipalCapabilityGrant[];
}): AuthorizationDecision;

export function isExactCapabilityGrant(
  grant: unknown,
  options?: { requireSubject?: boolean }
): boolean;

export type HostToolBinding = {
  binding: string;
  handler: (input: unknown, context?: unknown) => unknown | Promise<unknown>;
};

export type ToolBindingRegistry = Readonly<{
  has(binding: string): boolean;
  resolve(binding: string): HostToolBinding['handler'] | null;
  list(): readonly string[];
}>;

export function createToolBindingRegistry(
  entries: readonly HostToolBinding[]
): ToolBindingRegistry;

export function resolveToolBinding(
  tool: { host: string },
  registry: ToolBindingRegistry
): HostToolBinding['handler'] | null;

export type AgentRuntimeResult<T = unknown> = {
  status: 'completed' | 'approval_required' | 'denied' | 'failed' | 'cancelled' | 'timed_out' | 'limit_exceeded';
  reason: string;
  trace: readonly Readonly<Record<string, unknown>>[];
  output?: T;
  tool?: string;
};

export type AgentModelAdapter = {
  next(request: {
    profile: string;
    agentName: string;
    input: unknown;
    tools: readonly Readonly<Record<string, unknown>>[];
    messages: readonly Readonly<Record<string, unknown>>[];
    step: number;
    signal: AbortSignal;
  }): Promise<unknown>;
};

export function runAgentTurn<T = unknown>(options: {
  agent: Record<string, any>;
  tools: readonly Record<string, any>[];
  input: unknown;
  /** Trusted host-supplied agent ID; omitted only for direct low-level runtime use. */
  agentId?: string;
  modelAdapter: AgentModelAdapter;
  principal: AgentPrincipal;
  hostGrants: readonly HostCapabilityGrant[];
  principalGrants: readonly PrincipalCapabilityGrant[];
  resourceResolver: (context: { tool: unknown; input: unknown; principal: AgentPrincipal; signal: AbortSignal }) => AgentResourceScope | Promise<AgentResourceScope>;
  bindingRegistry: ToolBindingRegistry;
  authorizationResolver?: (context: {
    agent: Record<string, any>;
    tool: Record<string, any>;
    principal: AgentPrincipal;
    resource: AgentResourceScope;
    signal: AbortSignal;
  }) => Promise<{ hostGrants: readonly HostCapabilityGrant[]; principalGrants: readonly PrincipalCapabilityGrant[] }>;
  signal?: AbortSignal;
  onEvent?: (event: Readonly<Record<string, unknown>>) => void;
}): Promise<AgentRuntimeResult<T>>;


export interface PrincipalTokenClaims {
  iss: string;
  sub: string;
  tenant: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
  scopes: string[];
}

export interface AgentHostPorts {
  trustedKeys: Map<string, unknown> | Record<string, unknown>;
  audience: string;
  agentStore: { get(agentId: string, principal: unknown): Promise<{ agent: unknown; tools: unknown[] } | null> };
  grantStore: { load(input: { principal: unknown; agent: unknown }): Promise<{ hostGrants: unknown[]; principalGrants: unknown[] }> };
  approvalStore: {
    createPending(record: unknown): Promise<{ approvalId: string }>;
    getPending(approvalId: string): Promise<unknown>;
    approvePending(approvalId: string, input: unknown): Promise<{ status: string }>;
    /** Atomically matches the full action fingerprint and consumes one approved request. */
    consumeApproved(approvalId: string, expected: unknown): Promise<unknown>;
  };
  modelAdapterResolver(input: unknown): Promise<{ next(input: unknown): Promise<unknown> }>;
  resourceResolver(input: unknown): Promise<unknown>;
  bindingRegistry: unknown;
  now?: () => number;
}

export function signPrincipalToken(claims: PrincipalTokenClaims, privateKey: unknown): string;
export function verifyPrincipalToken(token: string, options: {
  trustedKeys: Map<string, unknown> | Record<string, unknown>;
  audience: string;
  now?: number;
  maxLifetimeSeconds?: number;
}): Readonly<{ subjectId: string; tenantId: string; issuer: string; tokenId: string; scopes: readonly string[]; issuedAt: number; expiresAt: number }> | null;
export function createAgentHost(ports: AgentHostPorts): Readonly<{
  runTurn(input: { token: string; agentId: string; input: unknown; approvalId?: string; signal?: AbortSignal; onEvent?: (event: unknown) => void }): Promise<unknown>;
  approve(input: { token: string; approvalId: string }): Promise<unknown>;
}>;


export interface PostgresApprovalStore {
  createPending(record: unknown): Promise<{ approvalId: string }>;
  getPending(approvalId: string): Promise<unknown>;
  approvePending(approvalId: string, input: { expectedStatus: 'pending'; approvedBy: string; approvedAt: string }): Promise<{ status: 'approved' | 'conflict' }>;
  consumeApproved(approvalId: string, expected: unknown): Promise<unknown>;
}
export function createPostgresApprovalStore(options: { pool: { query(sql: string, params?: unknown[]): Promise<{ rows?: unknown[] }> } }): PostgresApprovalStore;

export interface ProcessToolHandlerOptions {
  /** Trusted absolute filesystem path or file: URL; never model-controlled. */
  module: string | URL;
  exportName?: string;
  timeoutMs?: number;
  /** V8 old-space ceiling in MiB; not a total process memory limit. */
  maxHeapMb?: number;
  maxInputBytes?: number;
  maxOutputBytes?: number;
  /** Explicit environment-variable allowlist; PATH and NODE_ENV are supplied by default. */
  env?: Readonly<Record<string, string>>;
}
/** Runs a trusted host tool in a fresh Node process. This is not an OS sandbox. */
export function createProcessToolHandler(
  options: ProcessToolHandlerOptions
): (input: unknown, context?: {
  agentId?: string;
  agentName?: string;
  toolName?: string;
  principal?: AgentPrincipal;
  resource?: AgentResourceScope;
  signal?: AbortSignal;
}) => Promise<unknown>;

export interface ContainerToolHandlerOptions {
  /** Immutable registry image reference with @sha256 digest, or a full local image ID. */
  image: string;
  /** Absolute module path baked into the image under /opt/vundeka/tools. */
  modulePath: string;
  exportName?: string;
  timeoutMs?: number;
  memoryMb?: number;
  maxHeapMb?: number;
  cpuCount?: number;
  pidsLimit?: number;
  tmpfsMb?: number;
  maxInputBytes?: number;
  maxOutputBytes?: number;
  /** Trusted container CLI executable; defaults to docker. */
  runtime?: string;
  /** Optional trusted host-only callback for bounded runtime diagnostics. */
  onDiagnostic?: (message: string) => void;
  /** Explicit host operations the offline container may request. */
  allowedCapabilities?: readonly string[];
  /** Trusted host-side broker; never passed into the container. */
  capabilityBroker?: HostCapabilityBroker;
  maxBrokerCalls?: number;
  maxBrokerInputBytes?: number;
}
/** Executes a prebuilt tool module in a locked-down container. Requires a trusted Docker daemon and digest-pinned image. */
export function createContainerToolHandler(
  options: ContainerToolHandlerOptions
): (input: unknown, context?: {
  agentId?: string;
  agentName?: string;
  toolName?: string;
  principal?: AgentPrincipal;
  resource?: AgentResourceScope;
  signal?: AbortSignal;
}) => Promise<unknown>;

export interface HostCapabilityRequest {
  agentId?: string;
  agentName?: string;
  toolName?: string;
  principal?: AgentPrincipal;
  resource?: AgentResourceScope;
  capability: string;
  input: unknown;
  signal?: AbortSignal;
}
export interface HostCapabilityEntry {
  name: string;
  /** Must return true for this exact invocation. False, errors or other values deny it. */
  authorize(request: HostCapabilityRequest): boolean | Promise<boolean>;
  handler(input: unknown, request: HostCapabilityRequest): unknown | Promise<unknown>;
  maxInputBytes?: number;
  maxOutputBytes?: number;
}
export interface HostCapabilityBroker {
  has(name: string): boolean;
  list(): readonly string[];
  dispatch(name: string, input: unknown, context?: {
    agentId?: string;
    agentName?: string;
    toolName?: string;
    principal?: AgentPrincipal;
    resource?: AgentResourceScope;
    signal?: AbortSignal;
  }): Promise<unknown>;
}
/** Creates a trusted host-side broker. Authorization is checked on every dispatch. */
export function createHostCapabilityBroker(
  entries: readonly HostCapabilityEntry[],
  options?: { maxConcurrentCalls?: number }
): HostCapabilityBroker;

export interface AgentCapabilityBrokerEntry {
  name: string;
  /** Trusted host implementation for this read-only capability. */
  handler(input: unknown, request: HostCapabilityRequest): unknown | Promise<unknown>;
  /** Write capabilities and approval-requiring entries are rejected. */
  effect?: 'read';
  approval?: 'none';
  maxInputBytes?: number;
  maxOutputBytes?: number;
}
export interface AgentCapabilityBrokerPorts {
  agentStore: {
    get(agentId: string, principal: AgentPrincipal): Promise<{
      agent: AgentCapabilityDeclaration & { name: string };
      tools: readonly ToolCapabilityDeclaration[];
    } | null>;
  };
  grantStore: {
    load(input: {
      principal: AgentPrincipal;
      agent: AgentCapabilityDeclaration;
      tool?: ToolCapabilityDeclaration;
      resource?: AgentResourceScope;
    }): Promise<{
      hostGrants: readonly HostCapabilityGrant[];
      principalGrants: readonly PrincipalCapabilityGrant[];
    }>;
  };
}
/** Creates a read-only broker that reloads trusted agent declarations and exact-scope grants on every request. */
export function createAgentCapabilityBroker(
  ports: AgentCapabilityBrokerPorts,
  entries: readonly AgentCapabilityBrokerEntry[],
  options?: { maxConcurrentCalls?: number }
): HostCapabilityBroker;

export interface ApprovedAgentCapabilityBrokerEntry {
  name: string;
  effect: 'write';
  approval: 'required';
  /** Trusted host implementation for the exact action approved by the human. */
  handler(input: unknown, request: HostCapabilityRequest): unknown | Promise<unknown>;
  maxInputBytes?: number;
  maxOutputBytes?: number;
}
/** Builds a one-operation write broker bound to the consumed createAgentHost approval for the exact parent arguments. */
export function createApprovedAgentCapabilityBroker(
  ports: AgentCapabilityBrokerPorts,
  entries: readonly ApprovedAgentCapabilityBrokerEntry[],
  options?: { maxConcurrentCalls?: number }
): HostCapabilityBroker & { singleUse: true };
