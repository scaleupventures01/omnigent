// Contract tests for the model catalog reader (infra#806). The module is new:
// every case here is red until `web/src/lib/modelCatalog.ts` exists and keeps
// the contract fixed in red-web.md.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  cloneCatalog,
  INDEX_HTML_BODY,
  MODEL_CATALOG,
  type CatalogModelFixture,
  type ModelCatalogFixture,
} from "./__fixtures__/modelCatalog";
import { modelLabel, parseModelCatalog, resolvePick, visibleModels } from "./modelCatalog";

function glmRow(id: string, status: CatalogModelFixture["status"] = "ok"): CatalogModelFixture {
  return {
    id,
    model: id,
    name: id,
    status,
    reason: status === "ok" ? null : "why",
    tested_at: null,
    first_seen: null,
  };
}

/** The picker's product sources, relative to `web/src`. */
const PICKER_SOURCES = [
  "lib/modelCatalog.ts",
  "lib/claudeNativeModels.ts",
  "lib/glmModels.ts",
  "hooks/useModelCatalog.ts",
  "shell/NewChatDialog.tsx",
  "pages/ChatPage.tsx",
  "components/scheduled/ModelEffortFields.tsx",
];

function sourceFile(source: string): string {
  // __dirname on purpose: the bundler rewrites `new URL(..., import.meta.url)`.
  return path.resolve(__dirname, "..", source);
}

/** A product source with its comments removed, so only code and strings stay. */
function codeWithoutComments(source: string): string {
  return readFileSync(sourceFile(source), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

describe("parseModelCatalog", () => {
  it("returns null unless the body says schema omnigent-models/1", () => {
    const good = cloneCatalog(MODEL_CATALOG);
    expect(parseModelCatalog(good)).not.toBeNull();

    for (const schema of ["omnigent-models/2", "omnigent-models", "", undefined]) {
      expect(parseModelCatalog({ ...good, schema })).toBeNull();
    }
    expect(parseModelCatalog({ ...good, schema: 1 })).toBeNull();
  });

  it("returns null unless providers is an object", () => {
    const good = cloneCatalog(MODEL_CATALOG);
    for (const providers of [undefined, null, "claude", 3, []]) {
      expect(parseModelCatalog({ ...good, providers })).toBeNull();
    }
  });

  it("returns null for a body that is not JSON data: index.html, a string, null, an array", () => {
    // The page server answers a missing file with index.html and HTTP 200.
    expect(parseModelCatalog(INDEX_HTML_BODY)).toBeNull();
    expect(parseModelCatalog("<!doctype html><html></html>")).toBeNull();
    expect(parseModelCatalog(JSON.stringify(MODEL_CATALOG))).toBeNull();
    expect(parseModelCatalog(null)).toBeNull();
    expect(parseModelCatalog(undefined)).toBeNull();
    expect(parseModelCatalog([MODEL_CATALOG])).toBeNull();
    expect(parseModelCatalog(42)).toBeNull();
  });

  it("reads the three providers of a real file", () => {
    const catalog = parseModelCatalog(cloneCatalog(MODEL_CATALOG));
    expect(catalog).not.toBeNull();
    if (catalog === null) return;
    expect(Object.keys(catalog.providers).sort()).toEqual(["claude", "codex", "glm"]);
    expect(visibleModels(catalog.providers.glm).map((m) => m.id)).toContain("glm-5.4");
  });
});

describe("visibleModels", () => {
  it("drops a failed model", () => {
    const provider = cloneCatalog(MODEL_CATALOG).providers.glm;
    const ids = visibleModels(provider).map((m) => m.id);
    expect(ids).toEqual(["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5-turbo", "glm-7-nova"]);
    expect(ids).not.toContain("glm-99-fake");
  });

  it("keeps a not_tested model", () => {
    const provider = cloneCatalog(MODEL_CATALOG).providers.codex;
    const ids = visibleModels(provider).map((m) => m.id);
    expect(ids).toContain("gpt-6.3-astra");
    expect(ids).toContain("gpt-6-astra");
  });

  it("keeps an unknown status as not_tested", () => {
    const provider = cloneCatalog(MODEL_CATALOG).providers.glm;
    provider.models = [glmRow("glm-5.4"), { ...glmRow("glm-x"), status: "sideways" as never }];
    const shown = visibleModels(provider as never);
    expect(shown.map((m) => m.id)).toEqual(["glm-5.4", "glm-x"]);
    expect(shown[1].status).toBe("not_tested");
  });

  it("returns an empty list for a provider that is not there", () => {
    expect(visibleModels(undefined)).toEqual([]);
  });
});

describe("modelLabel", () => {
  it.each<[string, string]>([
    ["claude-opus-5-6", "Opus 5.6"],
    ["claude-fable-5-2", "Fable 5.2"],
    ["claude-haiku-5-5-20261001", "Haiku 5.5"],
    ["claude-sonnet-6", "Sonnet 6"],
    ["claude-sonnet-5-6", "Sonnet 5.6"],
  ])("reads the version of %s: %s", (model, label) => {
    expect(modelLabel({ id: "anything", model, name: null, displayName: "Bare" })).toBe(label);
  });

  it.each<[string, string]>([
    ["glm-5.4", "GLM 5.4"],
    ["glm-5.3-flash", "GLM 5.3 Flash"],
    ["glm-5-turbo", "GLM 5 Turbo"],
    ["glm-7-nova", "GLM 7 Nova"],
  ])("reads %s as %s", (model, label) => {
    expect(modelLabel({ id: model, model })).toBe(label);
  });

  it.each(["gpt-6-astra", "gpt-6.3-astra", "gpt-5.6-luna"])("shows the Codex id %s as it is", (id) => {
    expect(modelLabel({ id, model: id, displayName: "GPT-6-Astra" })).toBe(id);
  });

  it("falls back to name, then displayName, then id when it cannot parse the model", () => {
    const weird = { id: "row-1", model: "weird-thing", name: "Named", displayName: "Shown" };
    expect(modelLabel(weird)).toBe("Named");
    expect(modelLabel({ ...weird, name: null })).toBe("Shown");
    expect(modelLabel({ ...weird, name: null, displayName: null })).toBe("row-1");
    expect(modelLabel({ id: "row-2", model: null, name: "", displayName: "" })).toBe("row-2");
  });

  it("types no version number in the picker's product code", () => {
    // The label is read from the live `model` field, so a version that is
    // typed here would go stale the day the provider moves on. Comments are
    // left out of the check; code and strings are not.
    const typedVersion = /\b(Opus|Sonnet|Haiku|Fable|GLM)\s?\d+(?:\.\d+)?/;
    // The check reads real files: the three picker sources that exist today
    // must be found, or the loop below would look at nothing.
    expect(
      PICKER_SOURCES.filter((source) => existsSync(sourceFile(source))),
    ).toEqual(expect.arrayContaining([
      "shell/NewChatDialog.tsx",
      "pages/ChatPage.tsx",
      "components/scheduled/ModelEffortFields.tsx",
    ]));
    const offenders = PICKER_SOURCES.filter(
      (source) => existsSync(sourceFile(source)) && typedVersion.test(codeWithoutComments(source)),
    );
    expect(offenders).toEqual([]);
  });

  it("no longer ships the typed GLM option list", () => {
    // GLM_MODEL_OPTIONS is gone: the module is deleted, or what is left of it
    // exports nothing by that name. (Read from the source on purpose: an
    // import of a deleted module would fail the whole file.)
    if (!existsSync(sourceFile("lib/glmModels.ts"))) return;
    const code = codeWithoutComments("lib/glmModels.ts");
    expect({
      source: "lib/glmModels.ts",
      stillNamesGLM_MODEL_OPTIONS: /\bGLM_MODEL_OPTIONS\b/.test(code),
    }).toEqual({ source: "lib/glmModels.ts", stillNamesGLM_MODEL_OPTIONS: false });
  });
});

describe("resolvePick", () => {
  const glm = () => cloneCatalog(MODEL_CATALOG).providers.glm;

  it("lets a saved pick that is listed win", () => {
    expect(resolvePick({ saved: "glm-5.4", defaultModel: "glm-5.3", models: visibleModels(glm()) }))
      .toEqual({ model: "glm-5.4", missing: null });
    // Listed by the row id, which may differ from the model id.
    const claude = cloneCatalog(MODEL_CATALOG).providers.claude;
    expect(
      resolvePick({ saved: "opus", defaultModel: "claude-sonnet-5-6", models: visibleModels(claude) }),
    ).toEqual({ model: "opus", missing: null });
    // Listed by the model id.
    expect(
      resolvePick({
        saved: "claude-opus-5-6",
        defaultModel: "claude-sonnet-5-6",
        models: visibleModels(claude),
      }),
    ).toEqual({ model: "claude-opus-5-6", missing: null });
  });

  it("reports a saved pick that is no longer listed and hands back the default", () => {
    expect(resolvePick({ saved: "glm-4.9", defaultModel: "glm-5.3", models: visibleModels(glm()) }))
      .toEqual({ model: "glm-5.3", missing: "glm-4.9" });
  });

  it("treats a saved pick whose model failed as no longer listed", () => {
    // A failed model is hidden in every picker, so it cannot be shown as the
    // pick either: the picker must say so and name what it will use.
    expect(resolvePick({ saved: "glm-99-fake", defaultModel: "glm-5.3", models: visibleModels(glm()) }))
      .toEqual({ model: "glm-5.3", missing: "glm-99-fake" });
  });

  it("keeps a saved pick whose model is merely not tested yet", () => {
    const codex = cloneCatalog(MODEL_CATALOG).providers.codex;
    expect(
      resolvePick({ saved: "gpt-6.3-astra", defaultModel: "gpt-6-astra", models: visibleModels(codex) }),
    ).toEqual({ model: "gpt-6.3-astra", missing: null });
  });

  it("reports a default that is no longer listed and takes the first ok model", () => {
    const provider = glm();
    provider.models = [glmRow("glm-a", "failed"), glmRow("glm-b", "not_tested"), glmRow("glm-c"), glmRow("glm-d")];
    expect(resolvePick({ saved: null, defaultModel: "glm-5.3", models: visibleModels(provider) }))
      .toEqual({ model: "glm-c", missing: "glm-5.3" });
    // With a stale saved pick too, the default is what the message names.
    expect(resolvePick({ saved: "glm-4.9", defaultModel: "glm-5.3", models: visibleModels(provider) }))
      .toEqual({ model: "glm-c", missing: "glm-5.3" });
  });

  it("returns the default when nothing is saved", () => {
    expect(resolvePick({ saved: null, defaultModel: "glm-5.3", models: visibleModels(glm()) })).toEqual({
      model: "glm-5.3",
      missing: null,
    });
    expect(resolvePick({ saved: "", defaultModel: "glm-5.3", models: visibleModels(glm()) })).toEqual({
      model: "glm-5.3",
      missing: null,
    });
  });

  it("changes nothing when there are no models at all: an outage is not a retirement", () => {
    const none: CatalogModelFixture[] = [];
    expect(resolvePick({ saved: "glm-5.4", defaultModel: "glm-5.3", models: none })).toEqual({
      model: "glm-5.4",
      missing: null,
    });
    expect(resolvePick({ saved: null, defaultModel: "glm-5.3", models: none })).toEqual({
      model: "glm-5.3",
      missing: null,
    });
    expect(resolvePick({ saved: null, defaultModel: null, models: none })).toEqual({
      model: null,
      missing: null,
    });
  });
});

describe("the fixture is a whole catalog", () => {
  it("holds one pretend passing model and one rejected model for the GLM provider", () => {
    const catalog: ModelCatalogFixture = cloneCatalog(MODEL_CATALOG);
    const statuses = Object.fromEntries(catalog.providers.glm.models.map((m) => [m.id, m.status]));
    expect(statuses["glm-7-nova"]).toBe("ok");
    expect(statuses["glm-99-fake"]).toBe("failed");
  });
});
