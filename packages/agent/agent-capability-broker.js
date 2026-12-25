import { authorizeToolCall, isPlainDataArray, isPlainDataRecord } from './policy.js';
import { createHostCapabilityBroker } from './capability-broker.js';

const text = (value, max = 256) => typeof value === 'string' &&
  value.length > 0 && value.trim() === value && value.length <= max;

/**
 * Build an authority-aware, read-only host broker backed by Vundeka's trusted
 * agent and grant stores. Use this broker with a container handler that is
 * itself registered in the bindingRegistry supplied to createAgentHost().
 *
 * Each capability request reloads the agent declaration and current grants.
 * It checks the authenticated principal/resource from the trusted agent
 * runtime context through authorizeToolCall(); no caller-supplied authorize
 * callback can bypass these checks.
 */
export function createAgentCapabilityBroker(ports, entries, options = {}) {
  if (!isPlainDataRecord(ports) ||
      !ports.agentStore || typeof ports.agentStore.get !== 'function' ||
      !ports.grantStore || typeof ports.grantStore.load !== 'function' ||
      !isPlainDataArray(entries) || !isPlainDataRecord(options)) {
    throw new TypeError('Trusted agent and grant stores plus a capability list are required.');
  }

  const { agentStore, grantStore } = ports;
  const brokerEntries = entries.map(entry => {
    if (!isPlainDataRecord(entry) ||
        !text(entry.name, 128) ||
        typeof entry.handler !== 'function' ||
        (entry.effect !== undefined && entry.effect !== 'read') ||
        (entry.approval !== undefined && entry.approval !== 'none')) {
      throw new TypeError('Agent capability entries must be named read-only host handlers.');
    }

    return {
      name: entry.name,
      maxInputBytes: entry.maxInputBytes,
      maxOutputBytes: entry.maxOutputBytes,
      authorize: async request => {
        const { agentId, agentName, toolName, principal, resource } = request;
        if (!text(agentId) || !text(agentName) || !text(toolName) ||
            !isPlainDataRecord(principal) ||
            !text(principal.subjectId) || !text(principal.tenantId) ||
            !isPlainDataRecord(resource) ||
            !text(resource.type) || !text(resource.id) || !text(resource.tenantId) ||
            resource.tenantId !== principal.tenantId ||
            !Array.isArray(request.input)) {
          // Broker input is normally a record; reject arrays and primitive requests
          // here so authorization is always evaluated over a bounded object shape.
          if (!isPlainDataRecord(request.input)) return false;
        }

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
        if (!parentTool || parentTool.effect !== 'read' || parentTool.approval !== 'none') return false;

        let grants;
        try {
          grants = await grantStore.load({
            principal,
            agent: config.agent,
            tool: Object.freeze({
              name: toolName,
              capability: entry.name,
              effect: 'read',
              approval: 'none'
            }),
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
          tool: {
            name: toolName,
            capability: entry.name,
            effect: 'read',
            approval: 'none'
          },
          principal,
          resource,
          hostGrants: grants.hostGrants,
          principalGrants: grants.principalGrants
        });
        return decision.allowed === true;
      },
      handler: entry.handler
    };
  });

  return createHostCapabilityBroker(brokerEntries, options);
}
