// Fixtures for the model-catalog tests (infra#806).
//
// Built from captures taken on 2026-12-22 against the live providers:
//   - live-claude-model-options.json: the claude-native model-options answer of
//     a connected host
//   - glm-list-live.json: the model list of the zai launch
//   - the codex-native model-options answer of the same isolated host
// Only the model rows are kept. Host ids, session ids and local paths from the
// captures are left out on purpose.
//
// The catalog file is written by the daily job, which did not exist when these
// were captured, so the per-row `status`, `reason` and timestamps are set here
// by hand. What is captured: every id and model name, every display name, every
// default, the reason a made-up model is rejected, and the usage-limit reason.

export type CatalogStatus = "ok" | "failed" | "not_tested";

/** One row of the `omnigent-models/1` file (see CONTRACT.md). */
export interface CatalogModelFixture {
  id: string;
  model: string;
  name: string | null;
  status: CatalogStatus;
  reason: string | null;
  tested_at: string | null;
  first_seen: string | null;
}

export interface CatalogProviderFixture {
  checked_at: string;
  list_status: "live" | "last_good";
  default_model: string;
  models: CatalogModelFixture[];
}

export interface ModelCatalogFixture {
  schema: string;
  generated_at: string;
  providers: Record<string, CatalogProviderFixture>;
}

const CHECKED_AT = "2026-12-22T17:30:00Z";

function row(
  id: string,
  model: string,
  name: string,
  status: CatalogStatus = "ok",
  reason: string | null = null,
): CatalogModelFixture {
  return {
    id,
    model,
    name,
    status,
    reason,
    tested_at: status === "not_tested" ? null : CHECKED_AT,
    first_seen: CHECKED_AT,
  };
}

/**
 * The claude-native model-options answer, as the page receives it from
 * `GET /v1/hosts/{host}/harnesses/claude-native/model-options`.
 */
export const LIVE_CLAUDE_HOST_LIST = [
  {
    id: "sonnet",
    model: "claude-sonnet-5-6",
    displayName: "Sonnet",
    isDefault: true,
    source: { kind: "subscription", label: "Subscription", name: "claude" },
  },
  {
    id: "claude-fable-5-2[1m]",
    model: "claude-fable-5-2",
    displayName: "Fable",
    source: { kind: "subscription", label: "Subscription", name: "claude" },
  },
  {
    id: "opus",
    model: "claude-opus-5-6",
    displayName: "Opus",
    source: { kind: "subscription", label: "Subscription", name: "claude" },
  },
  {
    id: "haiku",
    model: "claude-haiku-5-5",
    displayName: "Haiku",
    source: { kind: "subscription", label: "Subscription", name: "claude" },
  },
];

/**
 * The codex-native model-options answer of the same host. `isDefault` is the
 * default the host itself reports.
 */
export const LIVE_CODEX_HOST_LIST = [
  { id: "gpt-6.3-astra", model: "gpt-6.3-astra", displayName: "GPT-6.3-Astra", isDefault: false },
  { id: "gpt-6.2-astra", model: "gpt-6.2-astra", displayName: "GPT-6.2-Astra", isDefault: false },
  { id: "gpt-6.2-sol", model: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", isDefault: false },
  { id: "gpt-6.1-terra", model: "gpt-6.1-terra", displayName: "GPT-6.1 Terra", isDefault: false },
  { id: "gpt-6.1-sol", model: "gpt-6.1-sol", displayName: "GPT-6.1-Sol", isDefault: false },
  { id: "gpt-6-astra", model: "gpt-6-astra", displayName: "GPT-6-Astra", isDefault: true },
  { id: "gpt-6-sol", model: "gpt-6-sol", displayName: "GPT-6-Sol", isDefault: false },
  { id: "gpt-6-luna", model: "gpt-6-luna", displayName: "GPT-6-Luna", isDefault: false },
  { id: "gpt-5.6-luna", model: "gpt-5.6-luna", displayName: "GPT-5.6-Luna", isDefault: false },
];

const GLM_EFFORTS = [
  { reasoningEffort: "low", description: "Light reasoning" },
  { reasoningEffort: "high", description: "Enhanced reasoning" },
  { reasoningEffort: "max", description: "Deep reasoning" },
];

/** The zai launch's own model list (the capture's `probe.rows`). */
export const LIVE_GLM_HOST_LIST = [
  {
    id: "glm-5.4",
    model: "glm-5.4",
    displayName: "glm-5.4",
    description: "Flagship model for advanced coding and agents",
    supportedReasoningEfforts: GLM_EFFORTS,
    defaultReasoningEffort: "max",
    isDefault: false,
  },
  {
    id: "glm-5.3",
    model: "glm-5.3",
    displayName: "glm-5.3",
    description: "Powerful model for complex coding and long-horizon agents",
    supportedReasoningEfforts: GLM_EFFORTS,
    defaultReasoningEffort: "max",
    isDefault: true,
  },
  {
    id: "glm-5.3-flash",
    model: "glm-5.3-flash",
    displayName: "glm-5.3-flash",
    description: "Fast and efficient model for coding and multimodal tasks",
    supportedReasoningEfforts: GLM_EFFORTS,
    defaultReasoningEffort: "max",
    isDefault: false,
  },
  {
    id: "glm-5-turbo",
    model: "glm-5-turbo",
    displayName: "glm-5-turbo",
    description: "Agent-optimized model",
    supportedReasoningEfforts: [],
    defaultReasoningEffort: "max",
    isDefault: false,
  },
];

/** A model that does not exist. The provider's answer, captured. */
export const GLM_FAKE_MODEL_REASON = "Unknown Model, please check the model code.";

/** A model that could not be tested because of a usage limit. Captured. */
export const CODEX_USAGE_LIMIT_REASON =
  "turn failed: usage limit reached (usageLimitExceeded); retry after the limit resets";

const CLAUDE_PROVIDER: CatalogProviderFixture = {
  checked_at: CHECKED_AT,
  list_status: "live",
  default_model: "claude-sonnet-5-6",
  models: [
    row("sonnet", "claude-sonnet-5-6", "Sonnet"),
    row("claude-fable-5-2[1m]", "claude-fable-5-2", "Fable"),
    row("opus", "claude-opus-5-6", "Opus"),
    row("haiku", "claude-haiku-5-5", "Haiku"),
  ],
};

const CODEX_PROVIDER: CatalogProviderFixture = {
  checked_at: CHECKED_AT,
  list_status: "live",
  default_model: "gpt-6-astra",
  models: [
    row("gpt-6.3-astra", "gpt-6.3-astra", "GPT-6.3-Astra", "not_tested", CODEX_USAGE_LIMIT_REASON),
    row("gpt-6.2-astra", "gpt-6.2-astra", "GPT-6.2-Astra"),
    row("gpt-6.2-sol", "gpt-6.2-sol", "GPT-6.2-Sol"),
    row("gpt-6.1-terra", "gpt-6.1-terra", "GPT-6.1 Terra"),
    row("gpt-6.1-sol", "gpt-6.1-sol", "GPT-6.1-Sol"),
    row("gpt-6-astra", "gpt-6-astra", "GPT-6-Astra"),
    row("gpt-6-sol", "gpt-6-sol", "GPT-6-Sol"),
    row("gpt-6-luna", "gpt-6-luna", "GPT-6-Luna"),
    row("gpt-5.6-luna", "gpt-5.6-luna", "GPT-5.6-Luna"),
  ],
};

/**
 * The GLM provider. The four real rows all answered their nonce (captured).
 * `glm-7-nova` is a pretend model that passes, and `glm-99-fake` is a model
 * that does not exist: the provider rejected it with the captured reason.
 */
const GLM_PROVIDER: CatalogProviderFixture = {
  checked_at: CHECKED_AT,
  list_status: "live",
  default_model: "glm-5.3",
  models: [
    row("glm-5.4", "glm-5.4", "glm-5.4"),
    row("glm-5.3", "glm-5.3", "glm-5.3"),
    row("glm-5.3-flash", "glm-5.3-flash", "glm-5.3-flash"),
    row("glm-5-turbo", "glm-5-turbo", "glm-5-turbo"),
    row("glm-7-nova", "glm-7-nova", "glm-7-nova"),
    row("glm-99-fake", "glm-99-fake", "glm-99-fake", "failed", GLM_FAKE_MODEL_REASON),
  ],
};

/** A whole `omnigent-models/1` file, as the daily job writes it. */
export const MODEL_CATALOG: ModelCatalogFixture = {
  schema: "omnigent-models/1",
  generated_at: CHECKED_AT,
  providers: {
    claude: CLAUDE_PROVIDER,
    codex: CODEX_PROVIDER,
    glm: GLM_PROVIDER,
  },
};

/** The page server's answer for any unknown path: index.html, status 200. */
export const INDEX_HTML_BODY =
  "<!doctype html><html><head><title>Omnigent</title></head><body><div id=\"root\"></div>" +
  '<script type="module" src="/assets/index-B0.js"></script></body></html>';

/** Deep clone, so a test can edit one provider without touching the fixture. */
export function cloneCatalog(catalog: ModelCatalogFixture): ModelCatalogFixture {
  return JSON.parse(JSON.stringify(catalog)) as ModelCatalogFixture;
}

/** The catalog with some provider rows replaced (`{claude: [...], glm: [...]}`). */
export function catalogWith(
  rows: Partial<Record<"claude" | "codex" | "glm", CatalogModelFixture[]>>,
): ModelCatalogFixture {
  const catalog = cloneCatalog(MODEL_CATALOG);
  for (const [provider, models] of Object.entries(rows) as [
    keyof typeof rows,
    CatalogModelFixture[],
  ][]) {
    catalog.providers[provider].models = models;
  }
  return catalog;
}
