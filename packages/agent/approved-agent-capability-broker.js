import { createHash } from 'node:crypto';
import { authorizeToolCall, isPlainDataArray, isPlainDataRecord } from './policy.js';
import { createHostCapabilityBroker } from './capability-broker.js';
import { AGENT_AUTHORITY_CONTEXT, AGENT_APPROVAL_CONTEXT } from './authority-context.js';

const text = (value, max = 256) => typeof value === 'string' &&
  value.length > 0 && value.trim() === value && value.length <= max;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * Create a write-only broker whose single operation is covered by the exact,
 * already-consumed createAgentHost approval for the parent tool invocation.
 *
 * The broker permits one request per private approval envelope. The request
 * payload digest must equal the parent tool arguments digest exactly, and the
 * refreshed parent tool must remain declared write/required with current grants.
 * This deliberately does not create a second or weaker approval channel.
 */
export function createApprovedAgentCapabilityBroker(ports, entries, options = {}) {
  if (!isPlainDataRecord(ports) ||
      !ports.agentStore || typeof ports.agentStore.get !== 'function' ||
      !ports.grantStore || typeof ports.grantStore.load !== 'function' ||
      !isPlainDataArray(entries) || !isPlainDataRecord(options)) {
    throw new TypeError('Trusted agent and grant stores plus approved write capabilities are required.');
  }

  const { agentStore, grantStore } = ports;
  const usedApprovals = new WeakSet();
  const brokerEntries = entries.map(entry => {
    if (!isPlainDataRecord(entry) ||
        !text(entry.name, 128) ||
        typeof entry.handler !== 'function' ||
        entry.effect !== 'write' ||
        entry.approval !== 'required') {
      throw new TypeError('Approved broker entries must declare write effect and required approval.');
    }

    return {
      name: entry.name,
      maxInputBytes: entry.maxInputBytes,
      maxOutputBytes: entry.maxOutputBytes,
      authorize: async request => {
        if (request[AGENT_AUTHORITY_CONTEXT] !== AGENT_AUTHORITY_CONTEXT) return false;
        const envelope = request[AGENT_APPROVAL_CONTEXT];
        if (!envelope || typeof envelope !== 'object' || usedApprovals.has(envelope)) return false;

        // Reserve this one-use approval envelope before awaiting stores so
        // concurrent or replayed requests cannot race into the same operation.
        usedApprovals.add(envelope);

        const { agentId, agentName, toolName, principal, resource } = request;
        const approval = envelope.approval;
        const argumentsDigest = envelope.argumentsDigest;
        if (!text(agentId) || !text(agentName) || !text(toolName) ||
            !isPlainDataRecord(principal) ||
            !text(principal.subjectId) || !text(principal.tenantId) ||
            !isPlainDataRecord(resource) ||
            !text(resource.type) || !text(resource.id) || !text(resource.tenantId) ||
            resource.tenantId !== principal.tenantId ||
            !isPlainDataRecord(request.input) ||
            !/^[a-f0-9]{64}$/.test(argumentsDigest || '') ||
            digest(request.input) !== argumentsDigest ||
            !isPlainDataRecord(approval) ||
            approval.status !== 'approved' ||
            !text(approval.approvalId) ||
            approval.subjectId !== principal.subjectId ||
            approval.tenantId !== principal.tenantId ||
            approval.agentName !== agentName ||
            approval.toolName !== toolName ||
            approval.capability !== entry.name ||
            approval.resourceType !== resource.type ||
            approval.resourceId !== resource.id ||
            approval.argumentsDigest !== argumentsDigest) return false;

        let config;
        try {
          config = await agentStore.get(agentId, principal);
        } catch {
          return false;
        }
        if (!isPlainDataRecord(config) || !isPlainDataRecord(config.agent) ||
            !isPlainDataArray(config.tools) ||
            config.agent.name !== agentName ||
            !isPlainDataArray(config.agent.tools) ||
            !config.agent.tools.includes(toolName) ||
            !isPlainDataArray(config.agent.capabilities) ||
            !config.agent.capabilities.includes(entry.name)) return false;

        const parentTool = config.tools.find(tool =>
          isPlainDataRecord(tool) && tool.name === toolName
        );
        if (!parentTool || parentTool.capability !== entry.name ||
            parentTool.effect !== 'write' || parentTool.approval !== 'required') return false;

        let grants;
        try {
          grants = await grantStore.load({
            principal,
            agent: config.agent,
            tool: parentTool,
            resource
          });
        } catch {
          return false;
        }
        if (!isPlainDataRecord(grants) ||
            !isPlainDataArray(grants.hostGrants) ||
            !isPlainDataArray(grants.principalGrants)) return false;

        const decision = authorizeToolCall({
          agent: config.agent,
          tool: parentTool,
          principal,
          resource,
          hostGrants: grants.hostGrants,
          principalGrants: grants.principalGrants,
          approval,
          argumentsDigest
        });
        return decision.allowed === true;
      },
      handler: entry.handler
    };
  });

  const broker = createHostCapabilityBroker(brokerEntries, {
    ...options,
    maxConcurrentCalls: options.maxConcurrentCalls ?? 1
  });
  return Object.freeze({
    has: broker.has,
    list: broker.list,
    dispatch: broker.dispatch,
    singleUse: true
  });
}
