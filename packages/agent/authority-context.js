// Internal, non-package-exported marker proving a tool context originated
// inside createAgentHost after token verification and trusted store loading.
export const AGENT_AUTHORITY_CONTEXT = Symbol('Vundeka agent authority context');

// Private envelope carrying the already-consumed exact-action approval for one tool invocation.
export const AGENT_APPROVAL_CONTEXT = Symbol('Vundeka consumed agent approval context');
