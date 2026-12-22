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
import { useChatStore } from "@/store/chatStore";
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

function renderLanding(overrides: Partial<ServerInfo> = {}) {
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
    ...overrides,
  };
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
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
    expect(authenticatedFetchMock.mock.calls.some(([url]) => url === "/v1/sessions")).toBe(true),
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
    const row = screen
      .getAllByRole("option")
      .find((option) => option.textContent?.includes("gpt-6.3-astra"));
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
      JSON.stringify({
        "claude-native": { mode: "default", model: "claude-opus-4-8", effort: "" },
      }),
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

/** Open the config dialog of the GLM agent (the screen must have opened on it). */
function openGlmConfig(): void {
  fireEvent.click(screen.getByTestId("new-chat-landing-config-gear"));
}

function catalogRow(provider: string, id: string) {
  return catalogEnv.catalog!.providers[provider].models.find((m) => m.id === id)!;
}

describe("GLM default no longer offered (contract amendment 3)", () => {
  const cases = [
    { how: "failed", change: () => void (catalogRow("glm", "glm-5.3").status = "failed") },
    {
      how: "gone",
      change: () => {
        const glm = catalogEnv.catalog!.providers.glm;
        glm.models = glm.models.filter((m) => m.id !== "glm-5.3");
      },
    },
  ];
  for (const { how, change } of cases) {
    it(`A3-2. ${how}: the field shows the replacement, the message names both, the request sends it`, async () => {
      change();
      openOnGlm();
      renderLanding();
      openGlmConfig();
      expect(screen.getByTestId("new-chat-landing-config-model")).toHaveTextContent("GLM 5.4");
      expect(document.body.textContent).toMatch(
        /glm-5\.3 is no longer offered\. This session will use (GLM 5\.4|glm-5\.4)\./,
      );
      saveConfig();
      expect((await submitAndReadBody()).model_override).toBe("glm-5.4");
    });
  }

  it("A3-2 control: a usable GLM default shows no message", () => {
    openOnGlm();
    renderLanding();
    openGlmConfig();
    expect(screen.getByTestId("new-chat-landing-config-model")).toHaveTextContent("GLM 5.3");
    expect(document.body.textContent).not.toContain("no longer offered");
  });
});

describe("ChatGPT default failed (contract amendment 3)", () => {
  /** Read the button and the message of the Codex config, then the request. */
  async function readCodex(): Promise<{ button: string; page: string; sent: string }> {
    renderLanding();
    openAgentConfig("a2");
    const button = screen.getByTestId("new-chat-landing-config-model").textContent ?? "";
    const page = document.body.textContent ?? "";
    saveConfig();
    const sent = (await submitAndReadBody()).model_override as string;
    return { button, page, sent };
  }

  it("A3-3. the button, the message and the request name the same ok model", async () => {
    setupMocks({ codex: withDefault(LIVE_CODEX_HOST_LIST, "gpt-6-sol") });
    catalogRow("codex", "gpt-6-astra").status = "failed";
    const { button, page, sent } = await readCodex();
    // gpt-6.3-astra is first in the list but only not_tested.
    expect(catalogRow("codex", sent).status).toBe("ok");
    expect(page).toContain(`gpt-6-astra is no longer offered. This session will use ${sent}.`);
    expect(button).toContain(sent);
  });

  it("A3-3. with no ok row a not_tested one is named in all three places, never a failed one", async () => {
    setupMocks({ codex: withDefault(LIVE_CODEX_HOST_LIST, "gpt-6-sol") });
    for (const row of catalogEnv.catalog!.providers.codex.models) row.status = "not_tested";
    catalogRow("codex", "gpt-6-astra").status = "failed";
    catalogRow("codex", "gpt-6-sol").status = "failed";
    const { button, page, sent } = await readCodex();
    expect(catalogRow("codex", sent).status).toBe("not_tested");
    expect(page).toContain(`gpt-6-astra is no longer offered. This session will use ${sent}.`);
    expect(button).toContain(sent);
  });
});

/** The option texts of the open dialog's Model select; [] for an empty box. */
function glmOptionNames(): string[] {
  openTrigger(screen.getByTestId("new-chat-landing-config-model"));
  const names = screen.queryAllByRole("option").map((option) => option.textContent ?? "");
  closeMenu();
  return names;
}

describe("GLM with no catalog and nothing stored (contract amendment 3)", () => {
  it("A3-5. with no GLM live list the box offers the default, with no version and no pinned model", async () => {
    // The host's codex list holds only ChatGPT models.
    catalogEnv.catalog = null;
    openOnGlm();
    renderLanding();
    openGlmConfig();
    const names = glmOptionNames();
    expect(names.length, "the GLM model box is not empty").toBeGreaterThan(0);
    expect(names.join(" | ")).toMatch(/default/i);
    expect(names.join(" | ")).not.toMatch(/\d|gpt/i);
    saveConfig();
    const body = await submitAndReadBody();
    expect(body.agent_id).toBe("a3");
    expect(body.model_override).toBeUndefined();
  });
});

describe("a saved bare alias `opus` (contract amendment 3)", () => {
  /** A catalog whose Opus row is keyed by the full id, not the alias. */
  function fullIdCatalog(): void {
    catalogRow("claude", "opus").id = "claude-opus-5-6";
  }

  function saveOpus(): void {
    localStorage.setItem(
      HARNESS_OPTIONS_KEY,
      JSON.stringify({ "claude-native": { mode: "default", model: "opus", effort: "" } }),
    );
  }

  function expectKept(): void {
    openAgentConfig("a1");
    expect(document.body.textContent).not.toContain("no longer offered");
    expect(screen.getByTestId("new-chat-landing-config-model")).toHaveTextContent("Opus 5.6");
  }

  async function expectOpusSent(): Promise<void> {
    saveConfig();
    expect(["opus", "claude-opus-5-6"]).toContain((await submitAndReadBody()).model_override);
  }

  it("A3-7. live list loaded: kept, no message, the request selects Opus", async () => {
    fullIdCatalog();
    saveOpus();
    renderLanding();
    expectKept();
    await expectOpusSent();
  });

  it("A3-7. live list not loaded yet: kept, no message, the request selects Opus", async () => {
    fullIdCatalog();
    saveOpus();
    useHostModelOptionsMock.mockImplementation(
      () =>
        ({ data: undefined, isLoading: true, isError: false }) as unknown as ReturnType<
          typeof useHostModelOptions
        >,
    );
    renderLanding();
    expectKept();
    await expectOpusSent();
  });

  it("A3-7. no machine chosen: kept, no message, the field reads Opus", () => {
    fullIdCatalog();
    saveOpus();
    useHostsMock.mockReturnValue({ data: [] } as unknown as ReturnType<typeof useHosts>);
    useHostModelOptionsMock.mockImplementation(
      () =>
        ({ data: undefined, isLoading: false, isError: false }) as unknown as ReturnType<
          typeof useHostModelOptions
        >,
    );
    renderLanding();
    expectKept();
  });
});

describe("the in-chat remembered model counts for new sessions (contract amendment 5)", () => {
  const IN_CHAT_KEY = "omnigent.picker.model";
  const OPUS = ["opus", "claude-opus-5-6"];

  /** What an earlier in-chat pick leaves behind: the stored key and the store. */
  function pickedInChat(model: string): void {
    localStorage.setItem(IN_CHAT_KEY, model);
    useChatStore.setState({ selectedModel: model });
  }

  /** The form's own saved value; `undefined` leaves the model key absent. */
  function formSaved(harness: string, extra: Record<string, string> = {}): void {
    localStorage.setItem(
      HARNESS_OPTIONS_KEY,
      JSON.stringify({ [harness]: { mode: "default", effort: "", ...extra } }),
    );
  }

  beforeEach(() => useChatStore.setState({ selectedModel: null, conversationId: null }));
  afterEach(() => useChatStore.setState({ selectedModel: null }));

  function field(): HTMLElement {
    return screen.getByTestId("new-chat-landing-config-model");
  }

  /** Open a form, read field and page, close it, and send. */
  async function create(agentId = "a1") {
    openAgentConfig(agentId);
    const shown = field().textContent ?? "";
    const page = document.body.textContent ?? "";
    saveConfig();
    const sent = (await submitAndReadBody()).model_override as string | undefined;
    return { shown, page, sent };
  }

  /** A later new session in the same browser: storage is kept. */
  function reopen(): void {
    cleanup();
    resetLandingDraft();
    authenticatedFetchMock.mockClear();
    renderLanding();
  }

  const forms: [string, Record<string, string> | null][] = [
    ["absent", null],
    ["empty", { model: "" }],
    ['"default"', { model: "default" }],
  ];
  for (const [how, extra] of forms) {
    it(`A5-1. form value ${how}: in-chat opus is shown and sent, no message`, async () => {
      pickedInChat("opus");
      if (extra) formSaved("claude-native", extra);
      renderLanding();
      const { shown, page, sent } = await create();
      expect(shown).toContain("Opus 5.6");
      expect(page).not.toContain("no longer offered");
      expect(OPUS).toContain(sent);
    });
  }

  it("A5-1. an in-chat full Claude id is shown and sent", async () => {
    pickedInChat("claude-opus-5-6");
    renderLanding();
    const { shown, page, sent } = await create();
    expect(shown).toContain("Opus 5.6");
    expect(page).not.toContain("no longer offered");
    expect(OPUS).toContain(sent);
  });

  it("A5-1. Codex form: an in-chat ChatGPT id is shown and sent", async () => {
    pickedInChat("gpt-6-sol");
    renderLanding();
    const { shown, page, sent } = await create("a2");
    expect(shown).toContain("gpt-6-sol");
    expect(page).not.toContain("no longer offered");
    expect(sent).toBe("gpt-6-sol");
  });

  const foreign = [
    { form: "Claude", agent: "a1", inChat: "gpt-6-sol", fallback: "claude-sonnet-5-6" },
    { form: "Codex", agent: "a2", inChat: "opus", fallback: "gpt-6-astra" },
  ];
  for (const { form, agent, inChat, fallback } of foreign) {
    it(`A5-2. ${form} form, another provider's model in chat: recorded default, no message`, async () => {
      pickedInChat(inChat);
      renderLanding();
      const { page, sent } = await create(agent);
      expect(page).not.toContain("no longer offered");
      expect(sent).toBe(fallback);
    });
  }

  it("A5-3. choosing Default wins now and next time, and a later in-chat pick counts again", async () => {
    pickedInChat("opus");
    renderLanding();
    openAgentConfig("a1");
    expect(field()).toHaveTextContent("Opus 5.6");
    openTrigger(field());
    fireEvent.click(screen.getByRole("option", { name: /^Default/ }));
    saveConfig();
    expect((await submitAndReadBody()).model_override).toBe("claude-sonnet-5-6");

    reopen();
    expect(localStorage.getItem(IN_CHAT_KEY)).toBe("opus");
    expect((await create()).sent).toBe("claude-sonnet-5-6");

    // The same model again, so only the act of picking tells the two apart.
    await useChatStore.getState().setModel("opus");
    reopen();
    expect(OPUS).toContain((await create()).sent);
  });

  it("A5-3. saving the settings without touching the model is not choosing Default", async () => {
    pickedInChat("opus");
    renderLanding();
    openAgentConfig("a1");
    saveConfig();
    reopen();
    expect(OPUS).toContain((await create()).sent);
  });

  const retired = [
    { agent: "a1", inChat: "claude-opus-4-8", fallback: "claude-sonnet-5-6", name: "Sonnet 5.6" },
    { agent: "a2", inChat: "gpt-5.2", fallback: "gpt-6-astra", name: "gpt-6-astra" },
  ];
  for (const { agent, inChat, fallback, name } of retired) {
    it(`A5-4. retired in-chat ${inChat}: the usual message and the recorded default`, async () => {
      pickedInChat(inChat);
      renderLanding();
      const { page, sent } = await create(agent);
      expect(page).toContain(`${inChat} is no longer offered. This session will use ${name}.`);
      expect(sent).toBe(fallback);
    });
  }

  it("A5-5. Smart Routing on: no model is sent", async () => {
    pickedInChat("opus");
    formSaved("claude-native", { routing: "on" });
    renderLanding({
      smart_routing_enabled: true,
      smart_routing_sources: { external: false, oss: true },
    });
    selectAgent("a1");
    const body = await submitAndReadBody();
    expect(body.cost_control_mode_override).toBe("on");
    expect(body.model_override).toBeUndefined();
  });

  it("A5-6. the form's own saved pick wins over the in-chat one", async () => {
    pickedInChat("opus");
    formSaved("claude-native", { model: "haiku" });
    renderLanding();
    const { shown, sent } = await create();
    expect(shown).toContain("Haiku 5.5");
    expect(["haiku", "claude-haiku-5-5"]).toContain(sent);
  });

  it("A5-7. in-chat fable is kept with a live list that has no Fable row", async () => {
    setupMocks({ claude: LIVE_CLAUDE_HOST_LIST.filter((m) => m.displayName !== "Fable") });
    pickedInChat("fable");
    renderLanding();
    const { shown, page, sent } = await create();
    expect(shown).toContain("Fable 5.2");
    expect(page).not.toContain("no longer offered");
    expect(sent).toMatch(/^(fable|claude-fable-5-2(\[1m\])?)$/);
  });

  it("A5-7. in-chat sonnet_5 names the Sonnet 5 model", async () => {
    catalogEnv.catalog!.providers.claude.default_model = "claude-opus-5-6";
    pickedInChat("sonnet_5");
    renderLanding();
    const { shown, page, sent } = await create();
    expect(shown).toContain("Sonnet 5.6");
    expect(page).not.toContain("no longer offered");
    expect(["sonnet_5", "sonnet", "claude-sonnet-5-6"]).toContain(sent);
  });

  it("A5-7. in-chat id with a [1m] suffix is kept", async () => {
    pickedInChat("claude-opus-5-6[1m]");
    renderLanding();
    const { shown, page, sent } = await create();
    expect(shown).toContain("Opus 5.6");
    expect(page).not.toContain("no longer offered");
    expect(sent).toMatch(/^(opus|claude-opus-5-6)(\[1m\])?$/);
  });

  it("A5-7. in-chat alias whose own model failed: an older ok one of the tier, never the failed one", async () => {
    const claude = catalogEnv.catalog!.providers.claude;
    const opus = claude.models.find((m) => m.id === "opus")!;
    claude.models.push({ ...opus, id: "claude-opus-5-5", model: "claude-opus-5-5" });
    opus.status = "failed";
    pickedInChat("opus");
    renderLanding();
    const { shown, sent } = await create();
    expect(shown).toContain("Opus 5.5");
    expect(sent).toBe("claude-opus-5-5");
  });

  const opusSources = [
    { from: "the form's value", seed: () => formSaved("claude-native", { model: "opus" }) },
    { from: "the in-chat value", seed: () => pickedInChat("opus") },
  ];
  for (const { from, seed } of opusSources) {
    it(`A6-1. opus whose own model failed, from ${from}: says which model and uses 5.5`, async () => {
      const claude = catalogEnv.catalog!.providers.claude;
      const opus = claude.models.find((m) => m.id === "opus")!;
      claude.models.push({ ...opus, id: "claude-opus-5-5", model: "claude-opus-5-5" });
      opus.status = "failed";
      seed();
      renderLanding();
      openAgentConfig("a1");
      expect(
        screen.getByText("claude-opus-5-6 is no longer offered. This session will use Opus 5.5."),
      ).toBeInTheDocument();
      saveConfig();
      expect((await submitAndReadBody()).model_override).toBe("claude-opus-5-5");
    });
  }

  it("A6-2. a failed saved model while the host list loads: said, and not sent", async () => {
    catalogEnv.catalog!.providers.claude.models.find((m) => m.id === "haiku")!.status = "failed";
    formSaved("claude-native", { model: "haiku" });
    useHostModelOptionsMock.mockImplementation(
      () =>
        ({ data: undefined, isLoading: true, isError: false }) as unknown as ReturnType<
          typeof useHostModelOptions
        >,
    );
    renderLanding();
    const { page, sent } = await create();
    expect(page).toContain("haiku is no longer offered. This session will use Sonnet 5.6.");
    expect(sent).toBe("claude-sonnet-5-6");
  });

  it("A6-3. an in-chat gateway id of another route: recorded default, no message", async () => {
    pickedInChat("anthropic/claude-opus-4-8");
    renderLanding();
    const { page, sent } = await create();
    expect(page).not.toContain("no longer offered");
    expect(sent).toBe("claude-sonnet-5-6");
  });

  it("A6-4. Codex form: choosing Default sticks, and a later in-chat pick clears it", async () => {
    pickedInChat("gpt-6-sol");
    renderLanding();
    openAgentConfig("a2");
    expect(field()).toHaveTextContent("gpt-6-sol");
    openTrigger(field());
    fireEvent.click(screen.getByRole("option", { name: /^Default/ }));
    saveConfig();
    expect((await submitAndReadBody()).model_override).toBe("gpt-6-astra");

    reopen();
    expect(localStorage.getItem(IN_CHAT_KEY)).toBe("gpt-6-sol");
    expect((await create("a2")).sent).toBe("gpt-6-astra");

    await useChatStore.getState().setModel("gpt-6-sol");
    reopen();
    expect((await create("a2")).sent).toBe("gpt-6-sol");
  });
});
