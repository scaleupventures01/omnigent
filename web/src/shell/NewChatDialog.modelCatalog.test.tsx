// New-session picker against the served model catalog (infra#806). The real
// NewChatLandingScreen is rendered; the catalog hook is stubbed the same way
// the host list hook already is (its own fetch behaviour is tested in
// hooks/useModelCatalog.test.tsx). Asserted here: the text the picker renders
// and the body of the real create request.

import type * as IdentityModule from "@/lib/identity";
import type * as UseConversationsModule from "@/hooks/useConversations";
import type * as AgentLabelsModule from "@/lib/agentLabels";
import type * as ChatStoreModule from "@/store/chatStore";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { NewChatLandingScreen, resetLandingDraft } from "./NewChatDialog";
import { CapabilitiesProvider } from "@/lib/CapabilitiesContext";
import type { ServerInfo } from "@/lib/capabilities";
import { authenticatedFetch } from "@/lib/identity";
import {
  useHostModelOptions,
  useHosts,
  useInstallHarness,
  useInstallingHarnesses,
  type Host,
} from "@/hooks/useHosts";
import { useAvailableAgents, type AvailableAgent } from "@/hooks/useAvailableAgents";
import { useHostFilesystem } from "@/hooks/useHostFilesystem";
import { useHostWorktrees } from "@/hooks/useHostWorktrees";
import { useDirectorySessions } from "@/hooks/useDirectorySessions";
import { useRunnerHealthRegistration } from "@/hooks/RunnerHealthProvider";
import { setOmnigentHostConfig } from "@/lib/host";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  cloneCatalog,
  LIVE_CLAUDE_HOST_LIST,
  LIVE_CODEX_HOST_LIST,
  MODEL_CATALOG,
  type ModelCatalogFixture,
} from "@/lib/__fixtures__/modelCatalog";

vi.mock("@/lib/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  authenticatedFetch: vi.fn(),
}));
vi.mock("@/hooks/useHosts", () => ({
  useHosts: vi.fn(),
  useHostModelOptions: vi.fn(),
  useInstallHarness: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useInstallingHarnesses: vi.fn(() => new Set<string>()),
  useStoreCredential: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useDetectedCredentials: vi.fn(() => ({ data: [] })),
}));
vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn(() => Promise.resolve()) }));
vi.mock("@/components/ui/toast", () => ({ showToast: vi.fn() }));
vi.mock("@/hooks/useAvailableAgents", () => ({
  useAvailableAgents: vi.fn(),
  prefetchAvailableAgentDetails: vi.fn(),
}));
vi.mock("@/hooks/useHostFilesystem", () => ({
  useHostFilesystem: vi.fn(),
  useCreateHostDirectory: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}));
vi.mock("@/hooks/useHostWorktrees", () => ({ useHostWorktrees: vi.fn() }));
vi.mock("@/hooks/useDirectorySessions", () => ({ useDirectorySessions: vi.fn() }));
vi.mock("@/hooks/RunnerHealthProvider", () => ({ useRunnerHealthRegistration: vi.fn() }));
vi.mock("@/hooks/useConversations", async (importOriginal) => ({
  ...(await importOriginal<typeof UseConversationsModule>()),
  useProjects: () => ({ data: [] }),
}));
vi.mock("@/lib/agentLabels", async (importOriginal) => ({
  ...(await importOriginal<typeof AgentLabelsModule>()),
  useBrainHarnessLabels: () => ({
    "claude-sdk": "Claude SDK",
    codex: "Codex",
    cursor: "Cursor",
    pi: "Pi",
    antigravity: "Antigravity",
    copilot: "Copilot",
  }),
  useHarnessSetupSteps: () => ({
    "codex-native": [
      {
        kind: "install",
        title: "Install Codex",
        detail: "We'll install Codex on the host for you.",
        action: "install",
        command: null,
        status_key: "installed",
      },
      {
        kind: "auth",
        title: "Set up authentication",
        detail: "Sign in.",
        action: "auth",
        command: "codex login",
        status_key: "authed",
      },
    ],
  }),
}));
vi.mock("@/store/chatStore", async (importOriginal) => ({
  ...(await importOriginal<typeof ChatStoreModule>()),
  setPendingInitialPrompt: vi.fn(),
}));

// The catalog hook, stubbed like the host list hook above. A test sets
// `catalogEnv.catalog`; null is what the hook returns for a missing file with
// nothing stored.
const catalogEnv = vi.hoisted(() => ({ catalog: null as ModelCatalogFixture | null }));
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({ catalog: catalogEnv.catalog, isLoading: false }),
}));

const authenticatedFetchMock = vi.mocked(authenticatedFetch);
const useHostsMock = vi.mocked(useHosts);
const useHostModelOptionsMock = vi.mocked(useHostModelOptions);
const useAvailableAgentsMock = vi.mocked(useAvailableAgents);

const HARNESS_OPTIONS_KEY = "omnigent:last-mode-by-harness";
const CATALOG_STORAGE_KEY = "omnigent.modelCatalog.v1";
// The last agent picked, read on mount (see lib/agentPreferences). The GLM
// agent is not a harness row, so a test selects it before the first render.
const LAST_AGENT_KEY = "omnigent:last-agent-id";

interface HostListRow {
  id: string;
  model: string;
  displayName: string;
  isDefault?: boolean;
}

/** The live list with another row marked as the host's default. */
function withDefault<T extends { id: string }>(rows: T[], id: string): T[] {
  return rows.map((row) => ({ ...row, isDefault: row.id === id }));
}

const AGENTS: AvailableAgent[] = [
  {
    id: "a1",
    name: "claude-native-ui",
    display_name: "Claude Code",
    description: null,
    harness: "claude-native",
    skills: [],
  },
  {
    id: "a2",
    name: "codex-native-ui",
    display_name: "Codex",
    description: null,
    harness: "codex-native",
    skills: [],
  },
  {
    id: "a3",
    name: "glm",
    display_name: "GLM",
    description: null,
    harness: "codex-native",
    skills: [],
  },
];

function setupMocks(options: { claude?: HostListRow[]; codex?: HostListRow[] } = {}) {
  authenticatedFetchMock.mockReset();
  authenticatedFetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ id: "conv_new" }),
  } as unknown as Response);
  useHostsMock.mockReset();
  useHostModelOptionsMock.mockReset();
  useAvailableAgentsMock.mockReset();
  vi.mocked(useInstallHarness).mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof useInstallHarness>);
  vi.mocked(useInstallingHarnesses).mockReturnValue(new Set<string>());
  vi.mocked(useHostFilesystem).mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
    isPlaceholderData: false,
  } as unknown as ReturnType<typeof useHostFilesystem>);
  vi.mocked(useHostWorktrees).mockReturnValue({
    data: undefined,
  } as unknown as ReturnType<typeof useHostWorktrees>);
  vi.mocked(useDirectorySessions).mockReturnValue({
    data: [],
  } as unknown as ReturnType<typeof useDirectorySessions>);
  vi.mocked(useRunnerHealthRegistration).mockReturnValue(new Map<string, boolean>());
  setOmnigentHostConfig({});
  resetLandingDraft();
  localStorage.clear();
  localStorage.setItem(
    "omnigent:recent-workspaces",
    JSON.stringify({ host_1: ["/Users/corey/repo"] }),
  );
  useHostsMock.mockReturnValue({
    data: [{ host_id: "host_1", name: "machine-1", owner: "me", status: "online" } as Host],
  } as unknown as ReturnType<typeof useHosts>);
  const claude = options.claude ?? LIVE_CLAUDE_HOST_LIST;
  const codex = options.codex ?? LIVE_CODEX_HOST_LIST;
  useHostModelOptionsMock.mockImplementation(
    (_hostId, harness) =>
      ({
        data: harness === "codex-native" ? codex : claude,
        isLoading: false,
        isError: false,
      }) as unknown as ReturnType<typeof useHostModelOptions>,
  );
  useAvailableAgentsMock.mockReturnValue({ data: AGENTS } as unknown as ReturnType<
    typeof useAvailableAgents
  >);
}

function renderLanding() {
  const info: ServerInfo = {
    accounts_enabled: false,
    single_user: false,
    login_url: null,
    needs_setup: false,
    databricks_features: false,
    managed_sandboxes_enabled: false,
    sandbox_provider: null,
    sharing_mode: "on",
    public_sharing_enabled: true,
    server_version: null,
    smart_routing_enabled: false,
    smart_routing_sources: { external: false, oss: false },
    harness_install_enabled: false,
    installable_harnesses: [],
    dictation_available: false,
  };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CapabilitiesProvider info={info}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/"]}>
            <NewChatLandingScreen />
          </MemoryRouter>
        </TooltipProvider>
      </CapabilitiesProvider>
    </QueryClientProvider>,
  );
}

/** Select an agent; drills into "More" when the row is folded under it. */
function selectAgent(agentId: string): void {
  fireEvent.pointerDown(screen.getByTestId("new-chat-landing-agent-select"), { button: 0 });
  if (screen.queryByTestId(`new-chat-landing-agent-${agentId}`) == null) {
    fireEvent.click(screen.getByTestId("new-chat-landing-harness-more"));
  }
  fireEvent.click(screen.getByTestId(`new-chat-landing-agent-${agentId}`));
}

/** Call between setupMocks() and renderLanding(): the screen opens on the GLM agent. */
function openOnGlm(): void {
  localStorage.setItem(LAST_AGENT_KEY, "a3");
}

function openAgentConfig(agentId: string): void {
  if (agentId === "a3") return;
  selectAgent(agentId);
  fireEvent.click(screen.getByTestId("new-chat-landing-config-gear"));
}

function openTrigger(trigger: HTMLElement): void {
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
}

function closeMenu(): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

/** Option texts of every Model select in the open config modal. */
function modelOptionTexts(): string[] {
  const names: string[] = [];
  for (const trigger of screen.getAllByTestId("new-chat-landing-config-model")) {
    openTrigger(trigger);
    names.push(...screen.getAllByRole("option").map((option) => option.textContent ?? ""));
    closeMenu();
  }
  return names;
}

/** The option texts of the one Model select, as a plain list. */
function optionNames(): string[] {
  openTrigger(screen.getByTestId("new-chat-landing-config-model"));
  const names = screen.getAllByRole("option").map((option) => option.textContent ?? "");
  closeMenu();
  return names;
}

async function submitAndReadBody(prompt = "ship it"): Promise<Record<string, unknown>> {
  fireEvent.change(screen.getByTestId("new-chat-landing-input"), { target: { value: prompt } });
  fireEvent.click(screen.getByTestId("new-chat-landing-submit"));
  await waitFor(() =>
    expect(
      authenticatedFetchMock.mock.calls.some(([url]) => url === "/v1/sessions"),
    ).toBe(true),
  );
  const call = authenticatedFetchMock.mock.calls.find(([url]) => url === "/v1/sessions")!;
  return JSON.parse((call[1] as RequestInit).body as string) as Record<string, unknown>;
}

function saveConfig(): void {
  fireEvent.click(screen.getByTestId("new-chat-landing-config-save"));
}

beforeEach(() => {
  catalogEnv.catalog = cloneCatalog(MODEL_CATALOG);
  setupMocks();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("NewChatLandingScreen model picker (catalog contract)", () => {
  it("1. Claude rows read Opus 5.6 and Sonnet 5.6 from the catalog", () => {
    renderLanding();
    openAgentConfig("a1");
    const names = optionNames();
    expect(names).toEqual(expect.arrayContaining(["Opus 5.6", "Sonnet 5.6"]));
    // The bare display name the host sends ("Opus") is no longer the row.
    expect(names).not.toContain("Opus");
    expect(names).not.toContain("Sonnet");
  });

  it("1. Claude rows read Opus 5.6 and Sonnet 5.6 from the live host list when the catalog is missing", () => {
    catalogEnv.catalog = null;
    renderLanding();
    openAgentConfig("a1");
    const names = optionNames();
    expect(names).toEqual(expect.arrayContaining(["Opus 5.6", "Sonnet 5.6"]));
    expect(names).not.toContain("Opus");
  });

  it("1. a new Claude model shows with no code change: claude-opus-6-1 reads Opus 6.1", () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    const opus = catalog.providers.claude.models.find((m) => m.id === "opus")!;
    opus.model = "claude-opus-6-1";
    catalogEnv.catalog = catalog;
    renderLanding();
    openAgentConfig("a1");
    const names = optionNames();
    expect(names).toContain("Opus 6.1");
    expect(names).not.toContain("Opus 5.6");
  });

  it("2. GLM rows come from the catalog: GLM 5.4 and a pretend passing model show, a failed one does not", () => {
    openOnGlm();
    renderLanding();
    fireEvent.click(screen.getByTestId("new-chat-landing-config-gear"));
    const names = modelOptionTexts();
    expect(names).toEqual(
      expect.arrayContaining(["GLM 5.4", "GLM 5.3", "GLM 5.3 Flash", "GLM 5 Turbo", "GLM 7 Nova"]),
    );
    expect(names.filter((name) => /glm-99-fake|GLM 99/i.test(name))).toEqual([]);
    // The old typed rows ("5.3", "5.3 Flash") are gone.
    expect(names).not.toContain("5.3");
    expect(names).not.toContain("5.3 Flash");
  });

  it("3. a not_tested row is shown with not tested yet", () => {
    renderLanding();
    openAgentConfig("a2");
    openTrigger(screen.getByTestId("new-chat-landing-config-model"));
    const row = screen.getAllByRole("option").find((option) => option.textContent?.includes("gpt-6.3-astra"));
    expect(row, "the not_tested Codex model gpt-6.3-astra is offered").toBeDefined();
    expect(row?.textContent).toContain("not tested yet");
    closeMenu();
  });

  it("4. with no saved pick the create request sends the catalog default, not the host's", async () => {
    // The live lists mark a different default on every provider.
    setupMocks({
      claude: withDefault(LIVE_CLAUDE_HOST_LIST, "opus"),
      codex: withDefault(LIVE_CODEX_HOST_LIST, "gpt-6.3-astra"),
    });
    renderLanding();

    selectAgent("a1");
    expect((await submitAndReadBody()).model_override).toBe("claude-sonnet-5-6");
    cleanup();

    setupMocks({
      claude: withDefault(LIVE_CLAUDE_HOST_LIST, "opus"),
      codex: withDefault(LIVE_CODEX_HOST_LIST, "gpt-6.3-astra"),
    });
    renderLanding();
    selectAgent("a2");
    expect((await submitAndReadBody()).model_override).toBe("gpt-6-astra");
    cleanup();

    setupMocks({
      claude: withDefault(LIVE_CLAUDE_HOST_LIST, "opus"),
      codex: withDefault(LIVE_CODEX_HOST_LIST, "gpt-6.3-astra"),
    });
    openOnGlm();
    renderLanding();
    expect((await submitAndReadBody()).model_override).toBe("glm-5.3");
  });

  it("4. the default follows the catalog, not a value typed in the page", async () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.default_model = "claude-opus-5-6";
    catalog.providers.codex.default_model = "gpt-6-sol";
    catalog.providers.glm.default_model = "glm-7-nova";
    catalogEnv.catalog = catalog;
    renderLanding();

    selectAgent("a1");
    expect((await submitAndReadBody()).model_override).toBe("claude-opus-5-6");
    cleanup();

    setupMocks();
    renderLanding();
    selectAgent("a2");
    expect((await submitAndReadBody()).model_override).toBe("gpt-6-sol");
    cleanup();

    setupMocks();
    openOnGlm();
    renderLanding();
    expect((await submitAndReadBody()).model_override).toBe("glm-7-nova");
  });

  it("5. a saved pick that is gone: the dialog names it and the model it will use, and the request sends that model", async () => {
    // A pick remembered from before: no list offers it any more.
    localStorage.setItem(
      HARNESS_OPTIONS_KEY,
      JSON.stringify({ "claude-native": { mode: "default", model: "claude-opus-4-8", effort: "" } }),
    );
    renderLanding();
    openAgentConfig("a1");
    expect(document.body.textContent).toContain("claude-opus-4-8");
    expect(document.body.textContent).toMatch(/claude-sonnet-5-6|Sonnet 5\.6/);
    saveConfig();

    const body = await submitAndReadBody();
    expect(body.model_override).toBe("claude-sonnet-5-6");
  });

  it("6. catalog missing: Claude and Codex fall back to the live host list and GLM to the stored last good list", async () => {
    catalogEnv.catalog = null;
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(MODEL_CATALOG));
    renderLanding();

    openAgentConfig("a1");
    expect(optionNames()).toEqual(expect.arrayContaining(["Opus 5.6", "Sonnet 5.6"]));
    expect(screen.queryByText("Models unavailable")).toBeNull();
    saveConfig();

    openAgentConfig("a2");
    expect(optionNames()).toEqual(expect.arrayContaining(["gpt-6-astra", "gpt-6.3-astra"]));
    expect(screen.queryByText("Models unavailable")).toBeNull();
    saveConfig();

    catalogEnv.catalog = JSON.parse(localStorage.getItem(CATALOG_STORAGE_KEY) ?? "null");
    cleanup();
    resetLandingDraft();
    // Reopen on the GLM agent. What the hook hands back for the HTML answer is
    // the stored copy (see hooks/useModelCatalog.test.tsx): the picker must
    // list it.
    localStorage.setItem(LAST_AGENT_KEY, "a3");
    renderLanding();
    fireEvent.click(screen.getByTestId("new-chat-landing-config-gear"));
    expect(modelOptionTexts()).toEqual(expect.arrayContaining(["GLM 5.4", "GLM 5.3"]));
    saveConfig();

    const body = await submitAndReadBody();
    expect(body.agent_id).toBe("a3");
    expect(body.model_override).toBe("glm-5.3");
  });
});
