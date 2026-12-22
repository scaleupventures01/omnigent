import { isClaudeNativeAlias, isClaudeNativeModel } from "./claudeNativeModels";
import { CHOSE_DEFAULT_MODEL } from "./modePreferences";
import type { NativeModelOption } from "./types";

/**
 * Reader for the served model catalog (`omnigent-models/1`).
 *
 * A daily job asks each provider's models a test question through the route a
 * real session uses, and writes the outcome to one JSON file next to the page.
 * Every picker reads that file, so a new model shows up by itself. Nothing in
 * this module names a model version: each label is read from the live row.
 */

export type CatalogStatus = "ok" | "failed" | "not_tested";

/** One row of the catalog file. */
export interface CatalogModel {
  /** What a pick sends. */
  id: string;
  /** Exact model id the provider runs. */
  model: string;
  /** Name the daily job recorded. */
  name: string | null;
  status: CatalogStatus;
  /** Why a model failed or could not be tested; null when `ok`. */
  reason: string | null;
  tested_at: string | null;
  first_seen: string | null;
}

/** One provider's block of the catalog file. */
export interface CatalogProvider {
  checked_at: string | null;
  /** `live` when the list was fetched on the last run, else `last_good`. */
  list_status: "live" | "last_good";
  /** Exact model id a session starts on when nothing is saved. */
  default_model: string;
  models: CatalogModel[];
}

/** The whole catalog file. */
export interface ModelCatalog {
  schema: "omnigent-models/1";
  generated_at: string | null;
  providers: Record<string, CatalogProvider>;
}

const SCHEMA = "omnigent-models/1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** `ok` and `failed` as written. Anything else, including a status this page does not know, is `not_tested`. */
function catalogStatus(value: unknown): CatalogStatus {
  return value === "ok" || value === "failed" ? value : "not_tested";
}

function firstText(...values: (string | null | undefined)[]): string | null {
  return (
    values.find((value): value is string => typeof value === "string" && value.trim() !== "") ??
    null
  );
}

/**
 * Read a catalog out of a fetched or stored body.
 *
 * The page server answers a missing file with index.html and status 200, so the
 * body is what decides. Returns null for anything that is not a catalog.
 */
export function parseModelCatalog(body: unknown): ModelCatalog | null {
  if (!isRecord(body) || body.schema !== SCHEMA || !isRecord(body.providers)) return null;
  const providers: Record<string, CatalogProvider> = {};
  for (const [name, raw] of Object.entries(body.providers)) {
    if (!isRecord(raw)) continue;
    const models: CatalogModel[] = [];
    if (Array.isArray(raw.models)) {
      for (const entry of raw.models) {
        if (!isRecord(entry) || typeof entry.id !== "string" || entry.id === "") continue;
        models.push({
          id: entry.id,
          model: text(entry.model) ?? entry.id,
          name: text(entry.name),
          status: catalogStatus(entry.status),
          reason: text(entry.reason),
          tested_at: text(entry.tested_at),
          first_seen: text(entry.first_seen),
        });
      }
    }
    providers[name] = {
      checked_at: text(raw.checked_at),
      list_status: raw.list_status === "live" ? "live" : "last_good",
      default_model: text(raw.default_model) ?? "",
      models,
    };
  }
  return { schema: SCHEMA, generated_at: text(body.generated_at), providers };
}

/** The models a picker may show: everything except `failed`. */
export function visibleModels(provider: CatalogProvider | undefined): CatalogModel[] {
  if (!Array.isArray(provider?.models)) return [];
  const shown: CatalogModel[] = [];
  for (const row of provider.models) {
    if (!isRecord(row) || typeof row.id !== "string") continue;
    const status = catalogStatus(row.status);
    if (status === "failed") continue;
    shown.push(status === row.status ? row : { ...row, status });
  }
  return shown;
}

// A Claude id names its tier and version: `claude-<tier>-<major>-<minor>`.
// A dated snapshot adds a date after them, which is not part of the version.
const CLAUDE_ID = /claude-([a-z]+)-(\d+)(?:-(\d{1,7})(?!\d))?/i;
// A GLM id is its version, then words: `glm-<version>-<word>`.
const GLM_ID = /(?:^|[^a-z])glm-(\d[\w.]*)((?:-[a-z][\w.]*)*)$/i;

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The name and version a Claude model id carries, or null when it is not one. */
export function claudeModelLabel(model: string | null | undefined): string | null {
  const match = model == null ? null : CLAUDE_ID.exec(model);
  if (!match) return null;
  const version = match[3] ? `${match[2]}.${match[3]}` : match[2];
  return `${capitalize(match[1].toLowerCase())} ${version}`;
}

function glmModelLabel(model: string | null | undefined): string | null {
  const match = model == null ? null : GLM_ID.exec(model);
  if (!match) return null;
  const words = match[2].split("-").filter(Boolean).map(capitalize);
  return ["GLM", match[1], ...words].join(" ");
}

/** Any row a label can be read from: a catalog row or a live list row. */
export interface ModelLabelRow {
  id: string;
  model?: string | null;
  name?: string | null;
  displayName?: string | null;
}

/**
 * The name a picker shows for a model.
 *
 * Claude and GLM models are named for their tier and the version in their live
 * model id. A Codex id is shown as it is. Anything else falls back to its name,
 * then its display name, then its id.
 */
export function modelLabel(row: ModelLabelRow): string {
  const versioned = claudeModelLabel(row.model) ?? glmModelLabel(row.model);
  if (versioned) return versioned;
  if (/^gpt-/i.test(row.id)) return row.id;
  return firstText(row.name, row.displayName) ?? row.id;
}

/** Text a row carries when the daily check could not test it yet. */
export const NOT_TESTED_YET = "not tested yet";

/** One row of a picker's list. */
export interface PickerRow {
  /** What a pick sends. */
  id: string;
  /** The exact model id, when the row says which one it runs. */
  model: string | null;
  /** The model's name. */
  label: string;
  status: CatalogStatus;
  /** Set when the daily check never tests this row's family, so no note is shown. */
  outsideCheck?: boolean;
  /** Other ids that run this row's model, such as a tier's bare alias. */
  aliases?: readonly string[];
  /** The model this row's bare tier alias runs, when that model failed. */
  failedTierModel?: string;
}

/** The leading word of a model id, such as the vendor's name for its models. */
function modelFamily(id: string): string {
  return /^[a-z]*/i.exec(id)![0].toLowerCase();
}

/**
 * Whether a live row belongs to a family none of the catalog's rows are in.
 * Only a hyphenated id says which family it is; a bare alias does not. A route
 * prefix in front of the family still counts as the same family.
 */
function isOtherFamily(families: ReadonlySet<string>, id: string): boolean {
  if (families.size === 0 || !/^[a-z]+-/i.test(id)) return false;
  return !id
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((word) => families.has(word));
}

/** The tier and version a Claude model id names, or null when it is not one. */
function claudeVersion(model: string): { tier: string; version: [number, number] } | null {
  const match = CLAUDE_ID.exec(model);
  if (!match) return null;
  return {
    tier: match[1].toLowerCase(),
    version: [Number(match[2]), Number(match[3] ?? 0)],
  };
}

/** The row on the newest version of a Claude tier; `major` limits it to one generation. */
function newestOfTier<T extends NamedRow>(
  rows: readonly T[],
  tier: string,
  major: number | null = null,
): T | null {
  let newest: { row: T; version: [number, number] } | null = null;
  for (const row of rows) {
    const named = claudeVersion(row.model ?? row.id);
    if (!named || named.tier !== tier) continue;
    if (major !== null && named.version[0] !== major) continue;
    const [a, b] = named.version;
    if (!newest || a > newest.version[0] || (a === newest.version[0] && b > newest.version[1])) {
      newest = { row, version: named.version };
    }
  }
  return newest?.row ?? null;
}

/**
 * The rows one picker shows: the catalog's, then the live list's rows that the
 * catalog does not have. Those are shown as not tested yet, unless they are of
 * a family the provider's catalog never tests. A model the catalog
 * marked failed stays hidden even while the live list still offers it.
 *
 * @param label - Name shown for each row; `modelLabel` unless a picker has its
 *   own rule (the Codex picker shows the id).
 */
export function pickerRows(
  provider: CatalogProvider | undefined,
  live?: readonly NativeModelOption[] | null,
  label: (row: ModelLabelRow) => string = modelLabel,
): PickerRow[] {
  const rows: PickerRow[] = [];
  const known = new Set<string>();
  const families = new Set<string>();
  // The bare aliases of each catalog model: the live list says which model an
  // alias runs. Without a live list it is the tier's newest, failed or not.
  const aliases = new Map<string, string[]>();
  const alias = (model: string, id: string) => {
    if (id !== model) aliases.set(model, [...(aliases.get(model) ?? []), id]);
  };
  const catalogRows = (provider?.models ?? []).filter(
    (row) => isRecord(row) && typeof row.id === "string",
  );
  if (live?.length) {
    for (const option of live) {
      if (isRecord(option) && typeof option.id === "string" && text(option.model)) {
        alias(option.model!, option.id);
      }
    }
  } else {
    for (const tier of new Set(catalogRows.map((row) => claudeVersion(row.model)?.tier))) {
      if (!tier || catalogRows.some((row) => row.id === tier)) continue;
      alias(newestOfTier(catalogRows, tier)!.model, tier);
    }
  }
  // What each tier's bare alias runs, when the check says that model failed. A
  // pick of the alias then lands on another row of the tier, which is said.
  const failedTierModel = (model: string | null): string | undefined => {
    const tier = model === null ? undefined : claudeVersion(model)?.tier;
    if (!tier) return undefined;
    const runs =
      catalogRows.find((row) => row.id === tier)?.model ??
      (live ?? []).find((option) => isRecord(option) && option.id === tier)?.model ??
      newestOfTier(catalogRows, tier)?.model;
    const failed = catalogRows.some((row) => row.model === runs && row.status === "failed");
    return failed ? (runs ?? undefined) : undefined;
  };
  const add = (row: PickerRow) => {
    const failed = failedTierModel(row.model);
    if (failed) row.failedTierModel = failed;
    rows.push(row);
    known.add(row.id);
    if (row.model) known.add(row.model);
  };
  for (const row of visibleModels(provider)) {
    const names = aliases.get(row.model)?.filter((name) => name !== row.id);
    add({
      id: row.id,
      model: row.model,
      label: label(row),
      status: row.status,
      ...(names?.length && { aliases: names }),
    });
  }
  for (const row of provider?.models ?? []) {
    if (isRecord(row) && typeof row.id === "string") {
      known.add(row.id);
      if (typeof row.model === "string") known.add(row.model);
      const family = modelFamily(text(row.model) ?? row.id);
      if (family) families.add(family);
    }
  }
  for (const option of live ?? []) {
    if (!isRecord(option) || typeof option.id !== "string" || option.id === "") continue;
    const model = text(option.model) || null;
    if (known.has(option.id) || (model !== null && known.has(model))) continue;
    add({
      id: option.id,
      model,
      label: label(option),
      status: provider === undefined ? "ok" : "not_tested",
      ...(isOtherFamily(families, model ?? option.id) && { outsideCheck: true }),
    });
  }
  return rows;
}

/** What a picker shows for a row. A row the check could not test yet says so. */
export function pickerRowText(row: PickerRow): string {
  return row.status === "not_tested" && !row.outsideCheck
    ? `${row.label} (${NOT_TESTED_YET})`
    : row.label;
}

/** What a value is matched against: any picker, catalog or live list row. */
type NamedRow = Pick<PickerRow, "id" | "aliases" | "failedTierModel"> & { model?: string | null };

/** A model id without its context-window suffix. */
function withoutSuffix(id: string): string {
  return id.replace(/\[1m\]$/i, "");
}

/** A stored model value, or null when it says "no explicit pick". */
export function savedModel(value: string | null | undefined): string | null {
  const saved = value?.trim();
  return !saved || saved === "default" || saved === CHOSE_DEFAULT_MODEL ? null : saved;
}

/** The tier and generation a bare alias names, or null when it is not one. */
function aliasTier(value: string): { tier: string; major: number | null } | null {
  const match = /^([a-z]+)(?:_(\d+))?$/i.exec(value);
  return match && { tier: match[1].toLowerCase(), major: match[2] ? Number(match[2]) : null };
}

/** The failed model a saved alias runs, when `row` stands in for it; else null. */
function stoodInFor(row: NamedRow, saved: string): string | null {
  const alias = aliasTier(withoutSuffix(saved));
  const failed = row.failedTierModel;
  if (!alias || !failed) return null;
  return alias.major === null || claudeVersion(failed)?.version[0] === alias.major ? failed : null;
}

/** Whether a row answers to a value as written: its id, its model or one of its aliases. */
function answersTo(row: NamedRow, value: string): boolean {
  return row.id === value || row.model === value || (row.aliases?.includes(value) ?? false);
}

/**
 * The row a value names.
 *
 * An exact id, model or alias first, then the same without a `[1m]` suffix. A
 * bare tier alias (`<tier>`, or `<tier>_<generation>`) that no row answers to
 * names the tier's newest row, one that answered before an untested one.
 */
export function findPickerRow<T extends NamedRow & { status?: CatalogStatus }>(
  rows: readonly T[],
  value: string | null | undefined,
): T | null {
  const saved = savedModel(value);
  if (saved === null) return null;
  const bare = withoutSuffix(saved);
  const exact =
    rows.find((row) => row.id === saved) ??
    rows.find((row) => answersTo(row, saved)) ??
    rows.find((row) => answersTo(row, bare)) ??
    rows.find((row) => withoutSuffix(row.id) === bare || withoutSuffix(row.model ?? "") === bare);
  if (exact) return exact;
  const alias = aliasTier(bare);
  if (!alias) return null;
  const { tier, major } = alias;
  return (
    newestOfTier(
      rows.filter((row) => row.status === "ok"),
      tier,
      major,
    ) ?? newestOfTier(rows, tier, major)
  );
}

/**
 * Whether a saved pick no row answers to may still be offered by a live list
 * that has not arrived. One the catalog already marks failed may not.
 */
export function mayStillArrive(
  provider: CatalogProvider | undefined,
  saved: string | null,
  loading: boolean,
): boolean {
  return loading && findPickerRow(provider?.models ?? [], saved)?.status !== "failed";
}

/**
 * Which model a session starts on, and whether the picker must say that a
 * remembered pick is gone.
 *
 * A saved pick that is still listed wins, and is sent as it was saved while a
 * row answers to it as written; otherwise the id of the row it names is sent.
 * An alias whose own model failed is kept on another row of its tier, and the
 * failed model is reported missing. One that is not listed, or whose model failed, is reported missing and the
 * default is used instead. A default that is not listed is reported too, and
 * the first model that answered is used. With no models at all nothing is
 * reported and nothing is changed: an outage is not a retirement.
 *
 * @param partial - The live list has not arrived, so a saved pick that is not
 *   listed yet is kept and not reported.
 */
export function resolvePick({
  saved,
  defaultModel,
  models,
  partial = false,
}: {
  saved: string | null;
  defaultModel: string | null;
  // The rows the picker shows. A live row may not say which model it runs.
  models: readonly Pick<PickerRow, "id" | "model" | "status" | "aliases" | "failedTierModel">[];
  partial?: boolean;
}): { model: string | null; missing: string | null } {
  const missing = savedModel(saved);
  if (models.length === 0) return { model: missing ?? defaultModel, missing: null };
  const listed = (value: string | null) => {
    const row = findPickerRow(models, value);
    return row && value ? (answersTo(row, value) ? value : row.id) : null;
  };
  const kept = listed(missing) ?? (partial ? missing : null);
  if (kept !== null) {
    const row = findPickerRow(models, missing);
    return { model: kept, missing: row && missing ? stoodInFor(row, missing) : null };
  }
  if (!defaultModel) return { model: null, missing };
  const usual = listed(defaultModel);
  if (usual !== null) return { model: usual, missing };
  const fallback = models.find((row) => row.status === "ok") ?? models[0];
  return { model: fallback.model || fallback.id || null, missing: defaultModel };
}

/**
 * The pick a new-session form starts from: its own saved one, else the model
 * last picked in a chat when that is one of this provider's. Choosing Default
 * in the form counts as its own pick. Null means the recorded default.
 *
 * A chat pick no row answers to is still this provider's when it is written the
 * way the provider names its models, so its retirement can be said. Anything
 * else belongs to another provider and is left alone.
 */
export function newSessionPick(
  provider: "claude" | "codex",
  form: string | null | undefined,
  inChat: string | null,
  rows: readonly PickerRow[],
): string | null {
  if (form === CHOSE_DEFAULT_MODEL) return null;
  const own = savedModel(form);
  const picked = savedModel(inChat);
  if (own !== null || picked === null) return own;
  const bare = withoutSuffix(picked).toLowerCase();
  const row = findPickerRow(rows, picked);
  if (provider === "codex") {
    return (row && !row.outsideCheck) || bare.startsWith("gpt-") ? picked : null;
  }
  const listed = row !== null && isClaudeNativeModel(bare);
  return listed || isClaudeNativeAlias(bare) || /^claude-[a-z]+-\d/.test(bare) ? picked : null;
}

/** Said when a pick is no longer offered: names it and the model that will be used. */
export function missingPickNotice(
  { model, missing }: { model: string | null; missing: string | null },
  rows: readonly PickerRow[],
): string | null {
  if (missing === null) return null;
  const name = findPickerRow(rows, model)?.label ?? model;
  return name
    ? `${missing} is no longer offered. This session will use ${name}.`
    : `${missing} is no longer offered. This session will use the agent's own default model.`;
}

/** The "no explicit pick" row, naming the model that will be used when one is known. */
export function defaultModelLabel(row: PickerRow | null): string {
  return row ? `Default (${row.label})` : "Default";
}

/**
 * A Select's options: the rows, then the current value when no row answers to
 * it, so a value that is kept is never shown as a blank field.
 */
export function pickerOptions(
  rows: readonly PickerRow[],
  current: string,
): { id: string; label: string }[] {
  const options = rows.map((row) => ({ id: row.id, label: pickerRowText(row) }));
  if (savedModel(current) !== null && findPickerRow(rows, current) === null) {
    options.push({ id: current, label: modelLabel({ id: current, model: current }) });
  }
  return options;
}

/**
 * The values a policy's model list offers. The server blocks a model when a
 * value occurs in the plain id the session reports, so an alias is replaced by
 * the model it runs, and a route prefix and the `[1m]` suffix are left out.
 */
export function policyModelValues(
  provider: CatalogProvider | undefined,
  live?: readonly NativeModelOption[] | null,
): string[] {
  const values = pickerRows(provider, live).map((row) => {
    const model = withoutSuffix(row.model ?? row.id);
    const start = model.toLowerCase().indexOf("claude-");
    return start > 0 ? model.slice(start) : model;
  });
  return [...new Set(values)];
}
