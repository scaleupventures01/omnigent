// In-chat model picker and its composer label against the served model catalog
// (infra#806). The real Composer is rendered bare; the catalog hook is stubbed
// (its fetch behaviour is tested in hooks/useModelCatalog.test.tsx).

import type * as UseWorkspaceChangedFilesModule from "@/hooks/useWorkspaceChangedFiles";
import type * as UseSessionModule from "@/hooks/useSession";
import type * as UseHostsModule from "@/hooks/useHosts";
import type * as RunnerHealthProviderModule from "@/hooks/RunnerHealthProvider";
import type * as AgentLabelsModule from "@/lib/agentLabels";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/store/chatStore";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Composer, formatStatusModelLabel } from "./ChatPage";
import type { NativeModelOption } from "@/lib/types";
import {
  cloneCatalog,
  LIVE_CLAUDE_HOST_LIST,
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
    expect(names).toEqual(expect.arrayContaining(["Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"]));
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
