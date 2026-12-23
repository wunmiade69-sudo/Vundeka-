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
  modelAdapter: AgentModelAdapter;
  principal: AgentPrincipal;
  hostGrants: readonly HostCapabilityGrant[];
  principalGrants: readonly PrincipalCapabilityGrant[];
  resourceResolver: (context: { tool: unknown; input: unknown; principal: AgentPrincipal; signal: AbortSignal }) => AgentResourceScope | Promise<AgentResourceScope>;
  bindingRegistry: ToolBindingRegistry;
  signal?: AbortSignal;
  onEvent?: (event: Readonly<Record<string, unknown>>) => void;
}): Promise<AgentRuntimeResult<T>>;
