import type { AgentChoice, AgentConfig, Effort, ModelOption } from "../shared/agent.ts";

const extended: Effort[] = ["low", "medium", "high", "xhigh", "max"];
export const DEFAULT_MODEL = "claude-opus-5-5";

interface Catalog { models: ModelOption[]; error?: string }

export function agentConfig(env: NodeJS.ProcessEnv, codex: Catalog, pi: Catalog = { models: [] }): AgentConfig {
  const models: ModelOption[] = [
    { provider: "claude", model: "claude-opus-5-6", label: "Opus 5.6", efforts: extended },
    { provider: "claude", model: DEFAULT_MODEL, label: "Opus 5.5", efforts: extended },
    { provider: "claude", model: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: extended },
    { provider: "claude", model: "claude-fable-5-2", label: "Fable 5.2", efforts: extended },
    { provider: "claude", model: "claude-fable-5-1", label: "Fable 5.1", efforts: extended },
    { provider: "claude", model: "claude-fable-5", label: "Fable 5", efforts: extended },
    ...codex.models,
    ...pi.models,
  ];
  const model = env.SPECSLATE_MODEL || DEFAULT_MODEL;
  let option = models.find(m => m.model === model);
  if (!option) {
    // Preserve explicitly configured models, including custom Claude deployments.
    option = { provider: model.startsWith("pi:") ? "pi" : model.startsWith("gpt-") ? "openai" : "claude", model, label: model, efforts: extended };
    if (option.provider !== "pi") models.push(option);
  }
  const effort = option.efforts.find(e => e === env.SPECSLATE_EFFORT)
    ?? (option.efforts.includes("medium") ? "medium" : option.efforts[0]!);
  return { models, defaultAgent: { provider: option.provider, model, effort }, codexError: codex.error, piError: pi.error };
}

export function validAgent(config: AgentConfig, value: unknown): value is AgentChoice {
  if (!value || typeof value !== "object") return false;
  const choice = value as AgentChoice;
  return config.models.some(m => m.model === choice.model && m.provider === choice.provider && m.efforts.includes(choice.effort));
}
