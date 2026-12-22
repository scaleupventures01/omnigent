// Global policies page model combobox against the served model catalog
// (infra#806). The real PoliciesPage is rendered; the catalog hook is stubbed
// (its fetch behaviour is tested in hooks/useModelCatalog.test.tsx).

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PoliciesPage } from "./PoliciesPage";
import * as identity from "@/lib/identity";
import * as defaultPolicies from "@/hooks/useDefaultPolicies";
import * as policies from "@/hooks/usePolicies";
import {
  cloneCatalog,
  MODEL_CATALOG,
  type ModelCatalogFixture,
} from "@/lib/__fixtures__/modelCatalog";

const serverInfoMocks = vi.hoisted(() => ({
  accountsEnabled: true,
  loginUrl: null as string | null,
  serverVersion: "0.3.0.dev0" as string | null,
  singleUser: false,
}));

vi.mock("@/lib/CapabilitiesContext", () => ({
  useServerInfo: () => ({
    accounts_enabled: serverInfoMocks.accountsEnabled,
    login_url: serverInfoMocks.loginUrl,
    server_version: serverInfoMocks.serverVersion,
    single_user: serverInfoMocks.singleUser,
  }),
}));

const addMutate = vi.fn();
const updateMutate = vi.fn();
const deleteMutate = vi.fn();

vi.mock("@/lib/identity", () => ({
  resolveIdentity: vi.fn(),
  getCurrentIsAdmin: vi.fn(),
}));
vi.mock("@/hooks/useDefaultPolicies", () => ({
  useDefaultPolicies: vi.fn(),
  useAddDefaultPolicy: vi.fn(),
  useUpdateDefaultPolicy: vi.fn(),
  useDeleteDefaultPolicy: vi.fn(),
}));
vi.mock("@/hooks/usePolicies", () => ({ usePolicyRegistry: vi.fn() }));

const catalogEnv = vi.hoisted(() => ({ catalog: null as ModelCatalogFixture | null }));
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({ catalog: catalogEnv.catalog, isLoading: false }),
}));

/** A useMutation-shaped stub whose mutate invokes onSuccess synchronously. */
function mutationStub(mutate: ReturnType<typeof vi.fn>) {
  mutate.mockImplementation((_arg: unknown, opts?: { onSuccess?: () => void }) =>
    opts?.onSuccess?.(),
  );
  return { mutate, isPending: false, isError: false, error: null };
}

function setPolicies(list: unknown[]) {
  vi.mocked(defaultPolicies.useDefaultPolicies).mockReturnValue({
    data: list,
  } as never);
}

function renderPage() {
  return render(
    <MemoryRouter>
      <PoliciesPage />
    </MemoryRouter>,
  );
}

/** A factory policy whose model list the page fills in itself. */
const BUDGET_GUARD = {
  handler: "omnigent.policies.budget",
  kind: "factory",
  name: "Budget Guard",
  description: "blocks expensive models",
  params_schema: {
    properties: {
      expensive_models: { type: "array", items: { type: "string", "x-enum-source": "models" } },
    },
    required: [],
  },
};

/** The option texts of the add-policy dialog's model combobox. */
async function modelOptionNames(): Promise<string[]> {
  vi.mocked(policies.usePolicyRegistry).mockReturnValue({ data: [BUDGET_GUARD] } as never);
  renderPage();
  // The admin gate resolves first; the button follows.
  fireEvent.click(await screen.findByRole("button", { name: /add policy/i }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByText("Budget Guard"));
  fireEvent.focus(within(dialog).getByPlaceholderText("Select or type a value…"));
  return within(dialog)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

beforeEach(() => {
  catalogEnv.catalog = cloneCatalog(MODEL_CATALOG);
  serverInfoMocks.accountsEnabled = true;
  serverInfoMocks.loginUrl = null;
  serverInfoMocks.serverVersion = "0.3.0.dev0";
  serverInfoMocks.singleUser = false;
  vi.mocked(identity.resolveIdentity).mockResolvedValue("admin");
  vi.mocked(identity.getCurrentIsAdmin).mockReturnValue(true);
  setPolicies([]);
  vi.mocked(policies.usePolicyRegistry).mockReturnValue({ data: [] } as never);
  vi.mocked(defaultPolicies.useAddDefaultPolicy).mockReturnValue(mutationStub(addMutate) as never);
  vi.mocked(defaultPolicies.useUpdateDefaultPolicy).mockReturnValue(
    mutationStub(updateMutate) as never,
  );
  vi.mocked(defaultPolicies.useDeleteDefaultPolicy).mockReturnValue(
    mutationStub(deleteMutate) as never,
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PoliciesPage model ids (catalog contract)", () => {
  it("9. offers the catalog's Claude models and nothing stale or failed", async () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.models.push({
      id: "claude-99-fake",
      model: "claude-99-fake",
      name: null,
      status: "failed",
      reason: "Unknown Model",
      tested_at: null,
      first_seen: null,
    });
    catalogEnv.catalog = catalog;

    const offered = await modelOptionNames();
    for (const model of catalog.providers.claude.models) {
      if (model.status === "failed") continue;
      expect(
        offered.some((name) => name === model.id || name === model.model),
        `${model.model} is offered`,
      ).toBe(true);
    }
    expect(offered).not.toContain("claude-99-fake");
    // The static list's ids are not offered unless the catalog lists them.
    expect(offered).not.toContain("sonnet_5");
    expect(offered).not.toContain("fable");
  });
});

// The server's rule (omnigent/policies/builtins/cost.py,
// _model_blocked_over_budget): a model is blocked when any lower-cased token of
// `expensive_models` is a SUBSTRING of the lower-cased model id the session
// reports. That id is the plain one (`claude-fable-5-2`): it carries no `[1m]`
// suffix and is not the picker's alias. So every value offered here must occur
// in a plain model id, and every offered model needs a value that occurs in its
// own id. A value that does not is a budget that silently never blocks.
describe("PoliciesPage values match the server's substring rule (amendment 3)", () => {
  const extra = (id: string, model: string) => ({
    id,
    model,
    name: null,
    status: "ok" as const,
    reason: null,
    tested_at: null,
    first_seen: null,
  });

  it("A3-6. a [1m] row and an alias row are offered as values that block them", async () => {
    // The fixture's Fable row already has the id `claude-fable-5-2[1m]`.
    catalogEnv.catalog!.providers.claude.models.push(extra("sonnet_5", "claude-sonnet-5-7"));
    const plain = catalogEnv.catalog!.providers.claude.models.map((m) => m.model.toLowerCase());
    vi.mocked(policies.usePolicyRegistry).mockReturnValue({ data: [BUDGET_GUARD] } as never);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /add policy/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByText("Budget Guard"));
    const input = within(dialog).getByPlaceholderText("Select or type a value…");
    fireEvent.focus(input);
    const offered = within(input.parentElement!)
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");

    const lower = offered.map((value) => value.toLowerCase());
    expect(
      lower.filter((value) => !plain.some((model) => model.includes(value))),
      "offered values that match no plain model id",
    ).toEqual([]);
    expect(
      plain.filter((model) => !lower.some((value) => model.includes(value))),
      "models no offered value would block",
    ).toEqual([]);
  });
});
