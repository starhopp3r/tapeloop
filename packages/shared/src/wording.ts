/**
 * TapeLoop's wording where Pi's own would mislead: Pi's "No models available" message names paths
 * inside node_modules (its docs/providers.md and docs/models.md). TapeLoop says how to log in
 * instead. Pi's docs/providers.md is the source for /login and the API key variables;
 * `tapeloop --help` lists every variable.
 */

/** In the TUI, where /login works. */
export const NO_MODELS_TUI =
  "No model is set up yet. Type /login to sign in to a provider or add an API key, then /model to pick a model.";

/** In print, JSON and RPC modes, where Pi exits before any command can run. */
export const NO_MODELS_CLI =
  "No model is set up yet. Start tapeloop and type /login to sign in to a provider, or set your provider's API key in the environment (for example ANTHROPIC_API_KEY or OPENAI_API_KEY; tapeloop --help lists them all).";

/** Pi's message: "No models available. Use /login … See:" and two doc paths. */
const PI_NO_MODELS = /No models available\. Use \/login[^\n]*(?:\n[^\n]*\.md)*/;

/** Replaces Pi's message in text (ANSI colours around it are kept); other text is unchanged. */
export function rewriteNoModels(text: string, replacement: string = NO_MODELS_CLI): string {
  return text.replace(PI_NO_MODELS, replacement);
}

export function isNoModelsMessage(text: string): boolean {
  return PI_NO_MODELS.test(text);
}
