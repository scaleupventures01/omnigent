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
  const add = (row: PickerRow) => {
    rows.push(row);
    known.add(row.id);
    if (row.model) known.add(row.model);
  };
  for (const row of visibleModels(provider)) {
    add({ id: row.id, model: row.model, label: label(row), status: row.status });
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

/** The row a value names, by its id or by the model it runs. */
export function findPickerRow(
  rows: readonly PickerRow[],
  value: string | null | undefined,
): PickerRow | null {
  if (!value) return null;
  return rows.find((row) => row.id === value || row.model === value) ?? null;
}

/**
 * Which model a session starts on, and whether the picker must say that a
 * remembered pick is gone.
 *
 * A saved pick that is still listed wins. One that is not listed, or whose
 * model failed, is reported missing and the default is used instead. A default
 * that is not listed is reported too, and the first model that answered is
 * used. With no models at all nothing is reported and nothing is changed: an
 * outage is not a retirement.
 */
export function resolvePick({
  saved,
  defaultModel,
  models,
}: {
  saved: string | null;
  defaultModel: string | null;
  // The rows the picker shows. A live row may not say which model it runs.
  models: readonly Pick<PickerRow, "id" | "model" | "status">[];
}): { model: string | null; missing: string | null } {
  if (models.length === 0) return { model: saved || defaultModel, missing: null };
  const listed = (value: string) => models.some((row) => row.id === value || row.model === value);
  const missing = saved || null;
  if (missing !== null && listed(missing)) return { model: missing, missing: null };
  if (defaultModel && listed(defaultModel)) return { model: defaultModel, missing };
  if (!defaultModel) return { model: null, missing };
  const fallback = models.find((row) => row.status === "ok") ?? models[0];
  return { model: fallback?.model || fallback?.id || null, missing: defaultModel };
}
