// Contract amendment 2 (infra#806): a row that comes only from the live list and
// belongs to a family the provider's catalog never tests carries no "not tested
// yet". A new model of the provider's own family keeps the note.

import { describe, expect, it } from "vitest";

import { cloneCatalog, MODEL_CATALOG } from "./__fixtures__/modelCatalog";
import { pickerRows, pickerRowText, type ModelLabelRow } from "./modelCatalog";

const providers = () => cloneCatalog(MODEL_CATALOG).providers;

/** What the picker shows for one live row, or undefined when the row is hidden. */
function claudeText(live: { id: string; model?: string }) {
  const row = pickerRows(providers().claude, [live]).find((r) => r.id === live.id);
  return row && pickerRowText(row);
}

const codexLabel = (row: ModelLabelRow) => row.id;

describe("live-only rows of a family the provider's catalog never tests", () => {
  it("shows a GLM model in the Claude picker without the note", () => {
    expect(claudeText({ id: "glm-5.4", model: "glm-5.4" })).toBe("GLM 5.4");
  });

  it("does the same for a GLM row that names no model", () => {
    const text = claudeText({ id: "glm-5.3-flash" });
    expect(text).toBeDefined();
    expect(text).not.toContain("not tested yet");
  });

  it("leaves the catalog's own rows as they were", () => {
    const texts = pickerRows(providers().claude, [{ id: "glm-5.4", model: "glm-5.4" }]).map(
      pickerRowText,
    );
    expect(texts).toEqual(["Sonnet 5.6", "Fable 5.2", "Opus 5.6", "Haiku 5.5", "GLM 5.4"]);
  });
});

describe("live-only rows of the provider's own family", () => {
  it("keeps the note on a new claude model", () => {
    expect(claudeText({ id: "claude-opus-6-1", model: "claude-opus-6-1" })).toBe(
      "Opus 6.1 (not tested yet)",
    );
  });

  it("reads the family from the model when the row id is an alias", () => {
    expect(claudeText({ id: "mythos", model: "claude-mythos-7" })).toBe(
      "Mythos 7 (not tested yet)",
    );
  });

  it("keeps the note on a new gpt model in the Codex picker", () => {
    const rows = pickerRows(
      providers().codex,
      [{ id: "gpt-7-nova", model: "gpt-7-nova" }],
      codexLabel,
    );
    expect(pickerRowText(rows.find((r) => r.id === "gpt-7-nova")!)).toBe(
      "gpt-7-nova (not tested yet)",
    );
  });
});

describe("a model the catalog marked failed", () => {
  it("stays hidden while the live list still offers it", () => {
    const claude = providers().claude;
    claude.models = claude.models.map((m) =>
      m.id === "opus" ? { ...m, status: "failed" as const, reason: "why" } : m,
    );
    const rows = pickerRows(claude, [{ id: "opus", model: "claude-opus-5-6" }]);
    expect(rows.map((r) => r.id)).not.toContain("opus");

    const glm = pickerRows(providers().glm, [{ id: "glm-99-fake", model: "glm-99-fake" }]);
    expect(glm.map((r) => r.id)).not.toContain("glm-99-fake");
  });
});
