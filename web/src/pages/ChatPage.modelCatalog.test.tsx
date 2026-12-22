// In-chat model picker and its composer label against the served model catalog
// (infra#806). The real Composer is rendered bare; the catalog hook is stubbed
// (its fetch behaviour is tested in hooks/useModelCatalog.test.tsx).

import type * as UseWorkspaceChangedFilesModule from "@/hooks/useWorkspaceChangedFiles";
import type * as UseSessionModule from "@/hooks/useSession";
import type * as UseHostsModule from "@/hooks/useHosts";
import type * as RunnerHealthProviderModule from "@/hooks/RunnerHealthProvider";
import type * as AgentLabelsModule from "@/lib/agentLabels";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Composer, formatStatusModelLabel } from "./ChatPage";
import type { NativeModelOption } from "@/lib/types";
import {
  cloneCatalog,
  LIVE_CLAUDE_HOST_LIST,
  LIVE_CODEX_HOST_LIST,
  LIVE_GLM_HOST_LIST,
  MODEL_CATALOG,
  type ModelCatalogFixture,
} from "@/lib/__fixtures__/modelCatalog";

vi.mock("@/hooks/useWorkspaceChangedFiles", async (importOriginal) => {
  const actual = await importOriginal<typeof UseWorkspaceChangedFilesModule>();
  return {
    ...actual,
    useWorkspaceAllFiles: () => ({ data: undefined }),
    useWorkspaceDirectory: () => ({ data: undefined }),
  };
});
vi.mock("@/hooks/useSession", async (importOriginal) => ({
  ...(await importOriginal<typeof UseSessionModule>()),
  useSession: () => ({ session: { hostId: null }, isLoading: false, error: null }),
}));
vi.mock("@/hooks/useHosts", async (importOriginal) => ({
  ...(await importOriginal<typeof UseHostsModule>()),
  useHosts: () => ({ data: [] }),
}));
vi.mock("@/hooks/RunnerHealthProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof RunnerHealthProviderModule>()),
  useSessionHostOnline: () => undefined,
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
}));

const catalogEnv = vi.hoisted(() => ({ catalog: null as ModelCatalogFixture | null }));
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({ catalog: catalogEnv.catalog, isLoading: false }),
}));

const LIVE = LIVE_CLAUDE_HOST_LIST as unknown as NativeModelOption[];

/** Render the real composer for a Claude Code session. */
function renderClaude(codexModelOptions: readonly NativeModelOption[] = LIVE) {
  return render(
    <TooltipProvider>
      <Composer
        status="idle"
        isWorking={false}
        disabled={false}
        onSend={vi.fn()}
        onStop={vi.fn()}
        selectedAgentId={null}
        permissionLevel={null}
        readOnlyReason={null}
        replyQuotes={[]}
        onRemoveQuote={vi.fn()}
        onClearAllQuotes={vi.fn()}
        agents={undefined}
        effortLevels={["low", "medium", "high"]}
        showEffort={false}
        showModels
        modelPickerKind="claude"
        codexModelOptions={codexModelOptions}
        showCodexPlanMode={false}
      />
    </TooltipProvider>,
  );
}

function label(): HTMLElement {
  return screen.getByTestId("composer-model-effort-label");
}

/** Option texts of the in-chat config modal's Model select. */
function pickerOptionNames(): string[] {
  fireEvent.click(screen.getByTestId("composer-config-gear"));
  const trigger = screen.getByTestId("composer-config-model");
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  const names = screen.getAllByRole("option").map((option) => option.textContent ?? "");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  return names;
}

beforeEach(() => {
  catalogEnv.catalog = cloneCatalog(MODEL_CATALOG);
  useChatStore.setState({
    conversationId: "conv_test",
    skills: [],
    selectedModel: null,
    selectedEffort: null,
    llmModel: null,
    sessionModelOverride: null,
    codexModelOptions: LIVE,
    nativeVendorOwnsModel: false,
    sessionHarness: null,
    subAgentName: null,
  });
});

afterEach(() => cleanup());

describe("in-chat picker and label (catalog contract)", () => {
  it("8. the label shows the versioned Claude name of the session model", () => {
    useChatStore.setState({ llmModel: "claude-opus-5-6" });
    renderClaude();
    expect(label()).toHaveTextContent("Opus 5.6");
    expect(label()).not.toHaveTextContent(/^Opus$/);
  });

  it("8. the label shows Sonnet 5.6 for the session's default Sonnet", () => {
    useChatStore.setState({ llmModel: "claude-sonnet-5-6" });
    renderClaude();
    expect(label()).toHaveTextContent("Sonnet 5.6");
  });

  it("8. the label shows Sonnet 5.6 for a session override written as the alias", () => {
    useChatStore.setState({ sessionModelOverride: "sonnet", llmModel: "haiku" });
    renderClaude();
    expect(label()).toHaveTextContent("Sonnet 5.6");
    expect(label()).not.toHaveTextContent("Haiku");
  });

  it("8. the picker rows read the versioned Claude names", () => {
    renderClaude();
    const names = pickerOptionNames();
    expect(names).toEqual(
      expect.arrayContaining(["Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"]),
    );
    expect(names).not.toContain("Opus");
    expect(names).not.toContain("Sonnet");
  });

  it("8. a catalog model the session snapshot does not list yet is still offered", () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.models.find((m) => m.id === "opus")!.model = "claude-opus-6-1";
    catalogEnv.catalog = catalog;
    renderClaude();
    expect(pickerOptionNames()).toContain("Opus 6.1");
  });

  it("8. formatStatusModelLabel reads the version from the live model field", () => {
    expect(formatStatusModelLabel("claude-sonnet-5-6", LIVE)).toBe("Sonnet 5.6");
    expect(formatStatusModelLabel("claude-haiku-5-5", LIVE)).toBe("Haiku 5.5");
    expect(formatStatusModelLabel("sonnet", LIVE)).toBe("Sonnet 5.6");
    expect(formatStatusModelLabel("opus", LIVE)).toBe("Opus 5.6");
  });
});

const CODEX_LIVE = LIVE_CODEX_HOST_LIST as unknown as NativeModelOption[];
const GLM_LIVE = LIVE_GLM_HOST_LIST as unknown as NativeModelOption[];

/**
 * Render the real composer for a ChatGPT or GLM session: both are codex-native
 * sessions with the codex picker, told apart by the bound agent and its list.
 */
function renderCodexKind(agentName: string, live: NativeModelOption[], sessionModel: string) {
  useChatStore.setState({
    llmModel: sessionModel,
    codexModelOptions: live,
    boundAgentName: agentName,
    sessionHarness: "codex-native",
  });
  return render(
    <TooltipProvider>
      <Composer
        status="idle"
        isWorking={false}
        disabled={false}
        onSend={vi.fn()}
        onStop={vi.fn()}
        selectedAgentId={null}
        permissionLevel={null}
        readOnlyReason={null}
        replyQuotes={[]}
        onRemoveQuote={vi.fn()}
        onClearAllQuotes={vi.fn()}
        agents={undefined}
        effortLevels={["low", "high"]}
        showEffort={false}
        showModels
        modelPickerKind="codex"
        codexModelOptions={live}
        showCodexPlanMode={false}
      />
    </TooltipProvider>,
  );
}

/** An option as `model-id` whatever its label form, plus whether it carries the note. */
function normalized(names: string[]): { id: string; untested: boolean }[] {
  return names.map((name) => ({
    id: name
      .replace(/\(?not tested yet\)?/i, "")
      .trim()
      .toLowerCase()
      .replaceAll(" ", "-"),
    untested: /not tested yet/i.test(name),
  }));
}

/** The catalog with one provider row's status changed. */
function withStatus(provider: "codex" | "glm", id: string, status: "failed" | "not_tested") {
  const catalog = catalogEnv.catalog ?? cloneCatalog(MODEL_CATALOG);
  catalog.providers[provider].models.find((m) => m.id === id)!.status = status;
  catalogEnv.catalog = catalog;
}

/** Pick an option in the in-chat modal, save, and return what `setModel` got. */
async function pickAndSave(option: RegExp): Promise<unknown> {
  const setModel = vi.fn(async () => {});
  const original = useChatStore.getState().setModel;
  useChatStore.setState({ setModel });
  try {
    fireEvent.click(screen.getByTestId("composer-config-gear"));
    const trigger = screen.getByTestId("composer-config-model");
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: option }));
    fireEvent.click(screen.getByTestId("composer-config-save"));
    await waitFor(() => expect(setModel).toHaveBeenCalled());
    return (setModel.mock.calls[0] as unknown[])[0];
  } finally {
    useChatStore.setState({ setModel: original });
  }
}

describe("in-chat ChatGPT picker (contract amendment 3)", () => {
  it("A3-1. ChatGPT: a failed model is not offered", () => {
    withStatus("codex", "gpt-6-sol", "failed");
    renderCodexKind("codex-native-ui", CODEX_LIVE, "gpt-6-astra");
    const ids = normalized(pickerOptionNames()).map((o) => o.id);
    expect(ids).toContain("gpt-6-astra");
    expect(ids).toContain("gpt-6-luna");
    expect(ids).not.toContain("gpt-6-sol");
  });

  it("A3-1. ChatGPT: an untested model says not tested yet, a tested one does not", () => {
    renderCodexKind("codex-native-ui", CODEX_LIVE, "gpt-6-astra");
    const options = normalized(pickerOptionNames());
    expect(options.find((o) => o.id === "gpt-6.3-astra")).toEqual({
      id: "gpt-6.3-astra",
      untested: true,
    });
    expect(options.find((o) => o.id === "gpt-6-astra")?.untested).toBe(false);
  });

  it("A3-1. ChatGPT: the session's current model stays shown even when failed", () => {
    withStatus("codex", "gpt-6-sol", "failed");
    renderCodexKind("codex-native-ui", CODEX_LIVE, "gpt-6-sol");
    expect(normalized(pickerOptionNames()).map((o) => o.id)).toContain("gpt-6-sol");
  });

  it("A3-1. ChatGPT: a pick still sends the row id", async () => {
    renderCodexKind("codex-native-ui", CODEX_LIVE, "gpt-6-astra");
    expect(await pickAndSave(/gpt-6\.2-sol/i)).toBe("gpt-6.2-sol");
  });

  it("A3-1. ChatGPT control: with no catalog the live list shows as today", () => {
    catalogEnv.catalog = null;
    renderCodexKind("codex-native-ui", CODEX_LIVE, "gpt-6-astra");
    expect(pickerOptionNames().filter((name) => name !== "Default")).toEqual(
      LIVE_CODEX_HOST_LIST.map((m) => m.displayName),
    );
  });
});

describe("in-chat GLM picker (contract amendment 3)", () => {
  it("A3-1. GLM: a failed model is not offered", () => {
    withStatus("glm", "glm-5.3-flash", "failed");
    renderCodexKind("glm", GLM_LIVE, "glm-5.3");
    const ids = normalized(pickerOptionNames()).map((o) => o.id);
    expect(ids).toContain("glm-5.3");
    expect(ids).toContain("glm-5.4");
    expect(ids).not.toContain("glm-5.3-flash");
  });

  it("A3-1. GLM: an untested model says not tested yet, a tested one does not", () => {
    withStatus("glm", "glm-5.4", "not_tested");
    renderCodexKind("glm", GLM_LIVE, "glm-5.3");
    const options = normalized(pickerOptionNames());
    expect(options.find((o) => o.id === "glm-5.4")).toEqual({ id: "glm-5.4", untested: true });
    expect(options.find((o) => o.id === "glm-5.3")?.untested).toBe(false);
  });

  it("A3-1. GLM: the session's current model stays shown even when failed", () => {
    withStatus("glm", "glm-5.3", "failed");
    renderCodexKind("glm", GLM_LIVE, "glm-5.3");
    expect(normalized(pickerOptionNames()).map((o) => o.id)).toContain("glm-5.3");
  });

  it("A3-1. GLM: a pick still sends the row id", async () => {
    renderCodexKind("glm", GLM_LIVE, "glm-5.3");
    expect(await pickAndSave(/glm[- ]5\.4/i)).toBe("glm-5.4");
  });

  it("A3-1. GLM control: with no catalog the live list shows as today", () => {
    catalogEnv.catalog = null;
    renderCodexKind("glm", GLM_LIVE, "glm-5.3");
    expect(pickerOptionNames().filter((name) => name !== "Default")).toEqual(
      LIVE_GLM_HOST_LIST.map((m) => m.displayName),
    );
  });
});

describe("in-chat Claude picker, failed current model (contract amendment 3)", () => {
  beforeEach(() => {
    const claude = catalogEnv.catalog!.providers.claude;
    claude.models.find((m) => m.id === "haiku")!.status = "failed";
  });

  it("A3-1. Claude: a failed model the session is not on is hidden", () => {
    useChatStore.setState({ llmModel: "claude-sonnet-5-6" });
    renderClaude();
    expect(pickerOptionNames()).not.toContain("Haiku 5.5");
  });

  it("A3-1. Claude: the failed model the session was launched on stays shown", () => {
    useChatStore.setState({ llmModel: "claude-haiku-5-5" });
    renderClaude();
    expect(pickerOptionNames()).toContain("Haiku 5.5");
  });

  it("A3-1. Claude: the failed model the session is overridden to stays shown", () => {
    useChatStore.setState({ sessionModelOverride: "haiku", llmModel: "claude-sonnet-5-6" });
    renderClaude();
    expect(pickerOptionNames()).toContain("Haiku 5.5");
  });
});
