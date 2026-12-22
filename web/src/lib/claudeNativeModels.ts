/**
 * Claude Code's version-agnostic model aliases (not pinned IDs), so
 * `/model opus` resolves to the latest installed Opus. The ucode
 * `ANTHROPIC_DEFAULT_*_MODEL` env pins redirect the same alias.
 *
 * For matching only. Which model an alias runs is read from the live row
 * (see `lib/modelCatalog.ts`), so this list carries no label and no version.
 *
 * Lives in a leaf module (no React / store imports) so both the picker UI
 * (`ChatPage`) and the store (`chatStore`) can read it without a circular
 * import.
 */
export const CLAUDE_NATIVE_MODELS = [
  // Ordered by capability tier, most powerful first.
  "fable",
  "opus",
  "sonnet",
  // Claude Code's one custom /model slot (ANTHROPIC_CUSTOM_MODEL_OPTION), not
  // a family alias.
  "sonnet_5",
  "haiku",
] as const;

/**
 * Whether `model`, already lower-cased, is one of the alias ids above.
 */
export function isClaudeNativeAlias(model: string): boolean {
  return CLAUDE_NATIVE_MODELS.some((id) => id === model);
}

/**
 * Is `model` something a Claude Code (claude-native) session can actually
 * run — i.e. a Claude model rather than a foreign harness's id?
 *
 * Accepts the version-agnostic aliases (`fable` / `opus` / `sonnet` /
 * `haiku`) and any fully-qualified Anthropic id (anything containing
 * `claude`, e.g. `claude-fable-5`, `anthropic/claude-opus-4-8`,
 * `databricks-claude-sonnet-4-6`). Rejects everything else — notably the
 * Codex / OpenAI defaults (`gpt-5.4`, `gpt-5.4-mini`, …) that leak into the
 * cross-harness global picker selection.
 *
 * This is the guard for the sticky-model handoff: the auto-apply only
 * pushes a model onto a claude-native session when it passes this check,
 * so a `gpt-*` id picked up from a Codex session can never be handed to
 * Claude Code (which would launch `claude --model gpt-5.4` and fail).
 *
 * @param model - A model id / alias, or null/undefined.
 * @returns True only for a Claude-compatible model.
 */
export function isClaudeNativeModel(model: string | null | undefined): boolean {
  if (model == null) return false;
  const id = model.toLowerCase();
  return isClaudeNativeAlias(id) || id.includes("claude");
}
