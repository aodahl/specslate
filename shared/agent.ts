export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AgentChoice {
  provider: "claude" | "openai";
  model: string;
  effort: Effort;
}

export interface ModelOption {
  provider: AgentChoice["provider"];
  model: string;
  label: string;
  efforts: readonly Effort[];
}

export interface AgentConfig {
  models: ModelOption[];
  defaultAgent: AgentChoice;
  codexError?: string;
}
