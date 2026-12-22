import type { AvailableAgent } from "@/hooks/useAvailableAgents";

export const GLM_AGENT_NAME = "glm";

export function isGlmAgent(agent: Pick<AvailableAgent, "name"> | null | undefined): boolean {
  return agent?.name === GLM_AGENT_NAME;
}
