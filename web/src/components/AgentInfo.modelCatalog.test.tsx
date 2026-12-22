// Agent info panel policy combobox against the served model catalog (infra#806).
// The real AgentInfoContent is rendered; the catalog hook is stubbed (its fetch
// behaviour is tested in hooks/useModelCatalog.test.tsx).

import type * as IdentityModule from "@/lib/identity";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Agent } from "@/hooks/useAgents";
import { useChatStore } from "@/store/chatStore";

// Mock the policies data layer so SessionPoliciesSection and AddPolicyDialog
// render deterministically without network. The add/delete mutations expose
// `mutate` spies we can assert on.
const { addMutate, deleteMutate, copyTextMock } = vi.hoisted(() => ({
  addMutate: vi.fn(),
  deleteMutate: vi.fn(),
  copyTextMock: vi.fn(() => Promise.resolve()),
}));
const { createMcpMutate, updateMcpMutate, deleteMcpMutate } = vi.hoisted(() => ({
  createMcpMutate: vi.fn((_payload, options?: { onSuccess?: () => void }) =>
    options?.onSuccess?.(),
  ),
  updateMcpMutate: vi.fn((_payload, options?: { onSuccess?: () => void }) =>
    options?.onSuccess?.(),
  ),
  deleteMcpMutate: vi.fn(),
}));
const policiesData = { current: [] as unknown[] };
const registryData = { current: [] as unknown[] };
// Session owner + viewer identity, controllable per test. Dereferenced lazily
// inside the mock hooks (same pattern as policiesData) so the closures are safe
// despite vi.mock hoisting. Default null → no owner row, keeping the pre-existing
// cost/id/usage tests untouched.
const ownerData = { current: null as string | null | undefined };
const viewerData = { current: null as string | null };
// Grants the owner has handed out, returned by usePermissions. Only consulted
// when the viewer owns the session; the owner row shows once it includes a
// principal other than the viewer (a user or the __public__ sentinel).
const grantsData = { current: undefined as { user_id: string }[] | undefined };
vi.mock("@/hooks/usePolicies", () => ({
  usePolicies: () => ({ data: policiesData.current }),
  usePolicyRegistry: () => ({ data: registryData.current }),
  useAddPolicy: () => ({ mutate: addMutate, isPending: false, isError: false, error: null }),
  useDeletePolicy: () => ({ mutate: deleteMutate }),
}));
vi.mock("@/hooks/useAgents", () => ({
  useCreateMcpServer: () => ({ mutate: createMcpMutate, isPending: false, error: null }),
  useUpdateMcpServer: () => ({ mutate: updateMcpMutate, isPending: false, error: null }),
  useDeleteMcpServer: () => ({ mutate: deleteMcpMutate, isPending: false, error: null }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  useSessionOwner: () => ({ data: ownerData.current }),
  usePermissions: () => ({ data: grantsData.current }),
}));
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  getCurrentUserId: () => viewerData.current,
}));
vi.mock("@/lib/clipboard", () => ({ copyText: copyTextMock }));
// The codex-only "Restart with model…" dialog mounts (closed) inside
// AgentInfoContent for codex sessions; stub its routing + fork deps so it
// renders without a Router/network in jsdom.
vi.mock("@/lib/routing", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/sessionsApi", () => ({ forkSession: vi.fn() }));

// The version footer reads the server version (capabilities probe) and the
// per-session host version (health poll). Mock both hooks so the footer
// renders deterministically without those providers; `versionEnv` lets each
// case dial the values. Defaults (server null / host undefined) keep the
// footer hidden, so the unrelated cases above are unaffected.
const versionEnv = vi.hoisted(() => ({
  serverVersion: null as string | null,
  hostVersion: undefined as string | null | undefined,
}));
vi.mock("@/lib/CapabilitiesContext", () => ({
  useServerInfo: () => ({ server_version: versionEnv.serverVersion }),
}));
vi.mock("@/hooks/RunnerHealthProvider", () => ({
  useSessionHostVersion: () => versionEnv.hostVersion,
}));

import { AgentInfoContent } from "./AgentInfo";
import {
  cloneCatalog,
  MODEL_CATALOG,
  type ModelCatalogFixture,
} from "@/lib/__fixtures__/modelCatalog";

const catalogEnv = vi.hoisted(() => ({ catalog: null as ModelCatalogFixture | null }));
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({ catalog: catalogEnv.catalog, isLoading: false }),
}));

afterEach(() => {
  cleanup();
  policiesData.current = [];
  registryData.current = [];
});

const AGENT: Agent = {
  id: "agent_1",
  name: "coding_agent",
  description: "Codes.",
  mcp_servers_editable: true,
  mcp_servers: [{ name: "jira", transport: "stdio", command: "jira-mcp" }],
  policies: [],
};

function renderContent() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <AgentInfoContent agent={AGENT} sessionId="conv_test" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

/** Open Add policy, pick the guard, return the combobox's option texts. */
function modelOptionNames(): string[] {
  renderContent();
  fireEvent.click(screen.getByTitle("Add policy"));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByText("Budget Guard"));
  fireEvent.focus(within(dialog).getByPlaceholderText("Select or type a value…"));
  return within(dialog)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

const BUDGET_GUARD = {
  handler: "h.budget",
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

describe("AgentInfo model ids (catalog contract)", () => {
  beforeEach(() => {
    addMutate.mockReset();
    deleteMutate.mockReset();
    policiesData.current = [];
    registryData.current = [BUDGET_GUARD];
    useChatStore.setState({ codexModelOptions: [] });
  });

  it("9. offers the catalog's Claude models and nothing stale or failed", () => {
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
    const offered = modelOptionNames();
    for (const model of catalog.providers.claude.models) {
      if (model.status === "failed") continue;
      expect(
        offered.some((name) => name === model.id || name === model.model),
        `${model.model} is offered`,
      ).toBe(true);
    }
    expect(offered).not.toContain("claude-99-fake");
    // The retired static ids are not offered unless the catalog lists them.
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
describe("AgentInfo values match the server's substring rule (amendment 3)", () => {
  const extra = (id: string, model: string) => ({
    id,
    model,
    name: null,
    status: "ok" as const,
    reason: null,
    tested_at: null,
    first_seen: null,
  });

  it("A3-6. catalog and session rows with [1m] or an alias are offered as values that block them", () => {
    registryData.current = [BUDGET_GUARD];
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.models.push(extra("sonnet_5", "claude-sonnet-5-7"));
    catalogEnv.catalog = catalog;
    // A row only the session's own list has.
    const sessionRow = { id: "claude-opus-6-1[1m]", model: "claude-opus-6-1", displayName: "Opus" };
    useChatStore.setState({ codexModelOptions: [sessionRow] });
    const plain = [...catalog.providers.claude.models, sessionRow].map((m) =>
      m.model.toLowerCase(),
    );
    renderContent();
    fireEvent.click(screen.getByTitle("Add policy"));
    const dialog = screen.getByRole("dialog");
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
