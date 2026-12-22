// Contract tests for the catalog hook (infra#806). The hook is new: every case
// is red until `web/src/hooks/useModelCatalog.ts` exists and keeps the contract
// fixed in red-web.md. `fetch` is the only thing stubbed; the hook is real.

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cloneCatalog, INDEX_HTML_BODY, MODEL_CATALOG } from "@/lib/__fixtures__/modelCatalog";
import { useModelCatalog } from "./useModelCatalog";

const STORAGE_KEY = "omnigent.modelCatalog.v1";

type Answer = () => Response | Promise<Response>;

/** Replace global fetch; every call gets the same answer. */
function stubFetch(answer: Answer) {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => answer());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const goodJson = () => JSON.stringify(cloneCatalog(MODEL_CATALOG));
const html200 = () => new Response(INDEX_HTML_BODY, { status: 200, headers: { "content-type": "text/html" } });
const wrongSchema = () =>
  new Response(JSON.stringify({ ...cloneCatalog(MODEL_CATALOG), schema: "omnigent-models/0" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

async function renderSettled() {
  const rendered = renderHook(() => useModelCatalog());
  await waitFor(() => expect(rendered.result.current.isLoading).toBe(false));
  return rendered;
}

/** Run one hook with a good answer so the hook writes its own stored copy. */
async function storeGoodCopy() {
  stubFetch(() => new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } }));
  const first = await renderSettled();
  const catalog = first.result.current.catalog;
  first.unmount();
  return catalog;
}

function glmIds(catalog: unknown): string[] {
  const providers = (catalog as { providers?: Record<string, { models?: { id: string }[] }> })?.providers;
  return providers?.glm?.models?.map((m) => m.id) ?? [];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("useModelCatalog", () => {
  it("fetches /models-catalog.json with cache no-store", async () => {
    const fetchMock = stubFetch(
      () => new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const { result } = await renderSettled();
    expect(fetchMock).toHaveBeenCalledWith("/models-catalog.json", expect.objectContaining({ cache: "no-store" }));
    expect(glmIds(result.current.catalog)).toContain("glm-5.4");
  });

  it("is loading until the fetch answers", async () => {
    let answer: (() => void) = () => {};
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          answer = () => resolve(new Response(goodJson(), { status: 200 }));
        }),
    );
    const rendered = renderHook(() => useModelCatalog());
    expect(rendered.result.current.isLoading).toBe(true);
    expect(rendered.result.current.catalog).toBeNull();
    answer();
    await waitFor(() => expect(rendered.result.current.isLoading).toBe(false));
    expect(glmIds(rendered.result.current.catalog)).toContain("glm-5.4");
  });

  it("stores the last good catalog under omnigent.modelCatalog.v1", async () => {
    stubFetch(
      () => new Response(goodJson(), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const { result } = await renderSettled();
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;
    expect(stored).not.toBeNull();
    expect(glmIds(stored)).toEqual(glmIds(result.current.catalog));
    expect(glmIds(stored)).toEqual([
      "glm-5.4",
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5-turbo",
      "glm-7-nova",
      "glm-99-fake",
    ]);
  });

  it("returns the stored last good copy when the fetch fails", async () => {
    const stored = await storeGoodCopy();
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    const { result } = await renderSettled();
    expect(result.current.catalog).toEqual(stored);
    expect(glmIds(result.current.catalog)).toContain("glm-5.4");
  });

  it("returns the stored last good copy when the server answers index.html with status 200", async () => {
    // The page server answers any unknown path with index.html and HTTP 200,
    // so the status alone says nothing. The body must be read.
    const stored = await storeGoodCopy();
    stubFetch(html200);
    const { result } = await renderSettled();
    expect(result.current.catalog).toEqual(stored);
  });

  it("returns the stored last good copy when the body has the wrong schema", async () => {
    const stored = await storeGoodCopy();
    stubFetch(wrongSchema);
    const { result } = await renderSettled();
    expect(result.current.catalog).toEqual(stored);
  });

  it.each([
    ["the fetch fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the server answers index.html with status 200", html200],
    ["the body has the wrong schema", wrongSchema],
  ])("returns null and does not throw when there is no stored copy and %s", async (_name, answer) => {
    stubFetch(answer);
    const { result } = await renderSettled();
    expect(result.current.catalog).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("does not let a bad answer overwrite the stored last good copy", async () => {
    await storeGoodCopy();
    const before = localStorage.getItem(STORAGE_KEY);
    stubFetch(html200);
    await renderSettled();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  });
});
