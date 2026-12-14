import { createGigachatClient } from "./gigachat.js";

export function createLlm(config) {
  if (config.provider === "gigachat" && config.authKey) {
    return createGigachatClient(config);
  }

  return {
    name: "mock",
    model: null,
    async chat() {
      const error = new Error("LLM не настроена: не задан GIGACHAT_AUTH_KEY");
      error.code = "llm_not_configured";
      throw error;
    },
  };
}
