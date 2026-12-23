# Vundeka 0.10.3-alpha.8 — Agent and Tool Declaration Contracts

This compiler milestone introduces a compiler-only contract layer for agent-native programs.

## Tool declaration

```vundeka
tool findHelpArticles(query: string): { articles: string[] } {
  capability "help.articles.read"
  effect read
  approval none
  host "support.searchArticles"
}
```

A tool declares typed parameters and output, one scoped capability, an effect (`read` or `write`), an approval mode (`required` or `none`) and a logical host binding. The host binding is an identifier, not executable code or a credential.

Write-effect tools must use `approval required` in this initial milestone.

## Agent declaration

```vundeka
agent SupportAssistant(input: { caseId: string, question: string }): { answer: string, sources: string[] } {
  model "supportReasoning"
  tools [findHelpArticles]
  capabilities ["help.articles.read"]
  memory session
  limits { maxSteps: 8, timeoutMs: 15000, maxOutputBytes: 32768 }
}
```

The model value is a logical profile name. Provider configuration and secrets belong to a trusted host, never the source declaration or browser bundle.

The compiler validates:
- Agent and tool names and declaration collisions.
- Supported input, output and tool parameter types.
- Duplicate and unknown tool references.
- Capability identifier syntax and whether each selected tool's capability is declared by its agent.
- Read/write effect and approval policy.
- Model profile identifier and memory scope (`turn`, `session`, `user`).
- Required execution limits: `maxSteps` (1–100), `timeoutMs` (1–300000) and `maxOutputBytes` (1–1048576).

## Deliberate limitations

This milestone does not execute agents or tools. It does not create credentials, resolve model providers, grant capabilities, access memory, or implement approvals. Host authorization must later intersect agent-declared capabilities with trusted host grants, user permissions and resource-level policy.

Agent and tool declarations are currently local to the source file and cannot be exported from modules. Cross-module declarations, async invocation, streaming, execution lifecycle, host bindings and runtime authorization are later milestones.

## Verification

The compiler tests cover valid contracts, type validation, unknown tools, missing capabilities, unsafe write-tool approval and invalid resource limits.
