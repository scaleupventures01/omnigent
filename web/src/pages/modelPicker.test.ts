import { describe, expect, it } from "vitest";

import { cloneCatalog, MODEL_CATALOG } from "@/lib/__fixtures__/modelCatalog";
import {
  codexEffortLevelsForModel,
  findNativeModelOption,
  isCodexNativeModel,
} from "@/lib/codexNativeModels";
import { modelLabel, parseModelCatalog, visibleModels } from "@/lib/modelCatalog";
import type { NativeModelOption } from "@/lib/types";
import { isModelImplicitlySelected } from "./ChatPage";

const CODEX_MODEL_OPTIONS: NativeModelOption[] = [
  {
    id: "gpt-5.5",
    model: "databricks-gpt-5-5",
    displayName: "GPT-5.5",
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: [
      { reasoningEffort: "low", description: "Low" },
      { reasoningEffort: "medium", description: "Medium" },
      { reasoningEffort: "high", description: "High" },
      { reasoningEffort: "xhigh", description: "Extra high" },
    ],
    isDefault: true,
  },
  {
    id: "gpt-5.4-mini",
    model: "databricks-gpt-5-4-mini",
    displayName: "GPT-5.4 mini",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [
      { reasoningEffort: "minimal", description: "Minimal" },
      { reasoningEffort: "low", description: "Low" },
      { reasoningEffort: "medium", description: "Medium" },
    ],
    isDefault: false,
  },
];

describe("Claude model rows (catalog contract)", () => {
  it("are the catalog's rows, each labelled with the version of its live model", () => {
    // The static alias list with typed labels is gone. A row is whatever the
    // served catalog lists, and its label is read from the live `model` field.
    const catalog = parseModelCatalog(cloneCatalog(MODEL_CATALOG));
    expect(catalog).not.toBeNull();
    expect(visibleModels(catalog?.providers.claude).map((row) => modelLabel(row))).toEqual([
      "Sonnet 5.6",
      "Fable 5.2",
      "Opus 5.6",
      "Haiku 5.5",
    ]);
  });

  it("carry no version typed in the page: the next Opus reads from its id", () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.models.find((m) => m.id === "opus")!.model = "claude-opus-6-1";
    const rows = visibleModels(parseModelCatalog(catalog)?.providers.claude);
    expect(modelLabel(rows.find((row) => row.id === "opus")!)).toBe("Opus 6.1");
  });
});

describe("Codex model-list helpers", () => {
  it("matches Codex picker aliases and provider-facing model ids", () => {
    expect(findNativeModelOption(CODEX_MODEL_OPTIONS, "gpt-5.5")?.id).toBe("gpt-5.5");
    expect(findNativeModelOption(CODEX_MODEL_OPTIONS, "databricks-gpt-5-5")?.id).toBe("gpt-5.5");
    expect(isCodexNativeModel(CODEX_MODEL_OPTIONS, "gpt-5.4-mini")).toBe(true);
    expect(isCodexNativeModel(CODEX_MODEL_OPTIONS, "databricks-gpt-5-4-mini")).toBe(true);
    expect(isCodexNativeModel(CODEX_MODEL_OPTIONS, "opus")).toBe(false);
  });

  it("derives effort levels from the matched Codex model", () => {
    expect(codexEffortLevelsForModel(CODEX_MODEL_OPTIONS, "gpt-5.4-mini")).toEqual([
      "minimal",
      "low",
      "medium",
    ]);
    expect(codexEffortLevelsForModel(CODEX_MODEL_OPTIONS, null)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
  });
});

describe("isModelImplicitlySelected", () => {
  it("matches a tier alias against the bound spec's concrete versioned model", () => {
    // The core of the alias switch: a spec pinned to a brand-new version
    // (Opus 4.8) must still light up the "opus" row, and a now-retired
    // version (4.7) must not break matching — both resolve to the tier.
    expect(isModelImplicitlySelected("opus", "anthropic/claude-opus-4-8")).toBe(true);
    expect(isModelImplicitlySelected("opus", "anthropic/claude-opus-4-7")).toBe(true);
    // The default "sonnet" row is bound to 4.6, so a 4.6 pin lights it up.
    expect(isModelImplicitlySelected("sonnet", "anthropic/claude-sonnet-4-6")).toBe(true);
    // Fable's concrete id (claude-fable-5) must light up the "fable" row.
    expect(isModelImplicitlySelected("fable", "anthropic/claude-fable-5")).toBe(true);
    // ucode gateway IDs carry the tier token too, so the same row lights up.
    expect(isModelImplicitlySelected("haiku", "databricks-claude-haiku-4-5")).toBe(true);
    expect(isModelImplicitlySelected("fable", "databricks-claude-fable-5")).toBe(true);
  });

  it("matches when llmModel is already the bare alias", () => {
    expect(isModelImplicitlySelected("opus", "opus")).toBe(true);
  });

  it("lights the default Sonnet row for the live Sonnet 5.6 model", () => {
    // The catalog binds the "sonnet" row to claude-sonnet-5-6, so a session on
    // that model must light this row. The "sonnet_5" opt-in row is gone with
    // the static list: there is one Sonnet row and the catalog says which.
    expect(isModelImplicitlySelected("sonnet", "claude-sonnet-5-6")).toBe(true);
    expect(isModelImplicitlySelected("sonnet", "anthropic/claude-sonnet-5-6")).toBe(true);
    expect(isModelImplicitlySelected("sonnet", "claude-opus-5-6")).toBe(false);
    expect(isModelImplicitlySelected("opus", "claude-opus-5-6")).toBe(true);
  });

  it("does not cross-match a different tier", () => {
    expect(isModelImplicitlySelected("opus", "anthropic/claude-sonnet-4-6")).toBe(false);
    expect(isModelImplicitlySelected("haiku", "anthropic/claude-opus-4-8")).toBe(false);
    expect(isModelImplicitlySelected("fable", "anthropic/claude-opus-4-8")).toBe(false);
    expect(isModelImplicitlySelected("opus", "anthropic/claude-fable-5")).toBe(false);
  });

  it("returns false when no model is bound", () => {
    expect(isModelImplicitlySelected("opus", null)).toBe(false);
  });
});
