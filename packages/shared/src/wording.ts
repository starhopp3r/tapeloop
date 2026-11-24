/**
 * TapeLoop's wording where Pi's own would mislead. Pi's messages about a missing model or API key
 * ("No models available.", "No model selected.", "No API key found for …") end with the same login
 * help, which names paths inside node_modules (Pi's docs/providers.md and docs/models.md; built by
 * getProviderLoginHelp in Pi's core/auth-guidance.js). TapeLoop says how to log in instead. Pi's
 * docs/providers.md is the source for /login and the API key variables; `tapeloop --help` lists
 * every variable.
 */

/** How to log in, in the TUI where /login works. */
export const LOGIN_HELP_TUI =
  "Type /login to sign in to a provider or add an API key, then /model to pick a model.";

/** How to log in, in print, JSON and RPC modes, where no command can run. */
export const LOGIN_HELP_CLI =
  "Start tapeloop and type /login to sign in to a provider, or set your provider's API key in the environment (for example ANTHROPIC_API_KEY or OPENAI_API_KEY; tapeloop --help lists them all).";

export const NO_MODELS_TUI = `No model is set up yet. ${LOGIN_HELP_TUI}`;
export const NO_MODELS_CLI = `No model is set up yet. ${LOGIN_HELP_CLI}`;

/** Pi's whole no-models message: "No models available. Use /login … See:" and two doc paths. */
const PI_NO_MODELS = /No models available\. Use \/login[^\n]*(?:\n[^\n]*\.md[ \t]*)*/;
/** Pi's login help on its own, as the other messages carry it. */
const PI_LOGIN_HELP = /Use \/login to log into a provider[^\n]*(?:\n[^\n]*\.md[ \t]*)*/;

/** Replaces Pi's messages in text (ANSI colours around them are kept); other text is unchanged. */
export function rewriteNoModels(text: string, mode: "tui" | "cli" = "cli"): string {
  return text
    .replace(PI_NO_MODELS, mode === "tui" ? NO_MODELS_TUI : NO_MODELS_CLI)
    .replace(PI_LOGIN_HELP, mode === "tui" ? LOGIN_HELP_TUI : LOGIN_HELP_CLI);
}

export function isNoModelsMessage(text: string): boolean {
  return PI_NO_MODELS.test(text) || PI_LOGIN_HELP.test(text);
}
