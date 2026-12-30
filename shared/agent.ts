export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AgentChoice {
  provider: "claude" | "openai" | "pi";
  model: string;
  effort: Effort | "off";
}

export interface ModelOption {
  provider: AgentChoice["provider"];
  model: string;
  label: string;
  efforts: readonly AgentChoice["effort"][];
}

export interface AgentConfig {
  models: ModelOption[];
  defaultAgent: AgentChoice;
  codexError?: string;
  piError?: string;
}

export function providerError(config: AgentConfig, provider: AgentChoice["provider"]) {
  return provider === "pi" ? config.piError : provider === "openai" ? config.codexError : undefined;
}

export function agentUnavailable(config: AgentConfig, choice: AgentChoice) {
  return !!providerError(config, choice.provider) ||
    !config.models.some(m => m.provider === choice.provider && m.model === choice.model);
}
