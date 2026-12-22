// Scheduled-task model picker against the served model catalog (infra#806).
// The real CreateScheduledTaskDialog is rendered with no host pinned; the
// catalog hook is stubbed (its fetch behaviour is tested in
// hooks/useModelCatalog.test.tsx).

import type * as NativeCodingAgentsModule from "@/lib/nativeCodingAgents";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateScheduledTaskDialog } from "./CreateScheduledTaskDialog";
import * as agentsHook from "@/hooks/useAvailableAgents";
import * as hostsHook from "@/hooks/useHosts";
import * as scheduledHooks from "@/hooks/useScheduledTasks";
import type { AvailableAgent } from "@/hooks/useAvailableAgents";

vi.mock("@/hooks/useAvailableAgents", () => ({ useAvailableAgents: vi.fn() }));
// useHostModelOptions is consumed by the ModelEffortFields sub-form (model
// dropdown source). Returning no data makes it fall back to the static Claude
// alias list, which is what a no-host-pinned scheduled task uses anyway.
vi.mock("@/hooks/useHosts", () => ({
  useHosts: vi.fn(),
  useHostModelOptions: vi.fn(() => ({ data: undefined })),
}));
vi.mock("@/hooks/useScheduledTasks", () => ({
  useCreateScheduledTask: vi.fn(),
  useUpdateScheduledTask: vi.fn(),
}));
vi.mock("@/lib/agentLabels", () => ({ useBrainHarnessLabels: () => ({}) }));
vi.mock("@/shell/WorkspacePicker", () => ({
  WorkspacePicker: ({ onNavigate }: { onNavigate?: (p: string) => void }) => (
    <button type="button" onClick={() => onNavigate?.("/home/me/repo")}>
      pick-workspace
    </button>
  ),
}));

// Stub the heavy shared picker: expose buttons that drive the exact callbacks
// the dialog wires (select an entry, set model/effort knobs, toggle open state)
// so we can test the dialog's selection→payload mapping + dismiss-guard without
// the real Radix menu / QueryClient. Two entries mirror the two mapping cases:
// a bare harness (claude-native-ui) and a plain agent (polly).
vi.mock("@/shell/NewChatDialog", () => ({
  AgentHarnessPicker: ({
    onSelectAgent,
    onOpenChange,
    effectiveAgentId,
    agentLabel,
    host,
    dropdownModal,
  }: {
    onSelectAgent: (a: AvailableAgent) => void;
    onOpenChange?: (open: boolean) => void;
    effectiveAgentId: string | null;
    agentLabel: string;
    host?: { host_id: string } | null;
    dropdownModal?: boolean;
  }) => (
    <div
      data-testid="agent-picker-stub"
      data-effective={effectiveAgentId ?? ""}
      // Surface the host the dialog feeds the picker for badge computation, so
      // a test can assert it's populated even when no host is pinned.
      data-badge-host={host?.host_id ?? ""}
      data-dropdown-modal={dropdownModal === false ? "false" : "true"}
    >
      <span>{agentLabel}</span>
      <button
        type="button"
        data-testid="pick-harness-claude"
        onClick={() =>
          onSelectAgent({
            id: "ag_claude_native",
            name: "claude-native-ui",
            display_name: "Claude Code",
            description: null,
            harness: "claude-native",
            skills: [],
          })
        }
      >
        pick claude harness
      </button>
      <button
        type="button"
        data-testid="pick-agent-polly"
        onClick={() =>
          onSelectAgent({
            id: "ag_1",
            name: "polly",
            display_name: "Polly",
            description: null,
            harness: "claude-sdk",
            skills: [],
          })
        }
      >
        pick polly
      </button>
      <button type="button" data-testid="picker-open" onClick={() => onOpenChange?.(true)}>
        open
      </button>
      <button type="button" data-testid="picker-close" onClick={() => onOpenChange?.(false)}>
        close
      </button>
    </div>
  ),
}));

// nativeAgentHasCapability(claude-native, "permissionMode") must be true so the
// model/effort knobs map onto the payload; polly (claude-sdk) has no knobs.
vi.mock("@/lib/nativeCodingAgents", async (orig) => {
  const actual = await orig<typeof NativeCodingAgentsModule>();
  return {
    ...actual,
    isNativeCodingAgent: (a: AvailableAgent) => a?.name === "claude-native-ui",
    nativeAgentHasCapability: (a: AvailableAgent | undefined | null, cap: string) =>
      a?.name === "claude-native-ui" && cap === "permissionMode",
  };
});

const AGENTS: AvailableAgent[] = [
  {
    id: "ag_1",
    name: "polly",
    display_name: "Polly",
    description: null,
    harness: "claude-sdk",
    skills: [],
  },
  {
    id: "ag_claude_native",
    name: "claude-native-ui",
    display_name: "Claude Code",
    description: null,
    harness: "claude-native",
    skills: [],
  },
];

import {
  cloneCatalog,
  MODEL_CATALOG,
  type ModelCatalogFixture,
} from "@/lib/__fixtures__/modelCatalog";

const catalogEnv = vi.hoisted(() => ({ catalog: null as ModelCatalogFixture | null }));
vi.mock("@/hooks/useModelCatalog", () => ({
  useModelCatalog: () => ({ catalog: catalogEnv.catalog, isLoading: false }),
}));

const mutateAsync = vi.fn();
const updateMutateAsync = vi.fn();

beforeEach(() => {
  catalogEnv.catalog = cloneCatalog(MODEL_CATALOG);
  mutateAsync.mockReset().mockResolvedValue({ id: "st_new" });
  updateMutateAsync.mockReset().mockResolvedValue({ id: "st_1" });
  vi.mocked(agentsHook.useAvailableAgents).mockReturnValue({
    data: AGENTS,
  } as unknown as ReturnType<typeof agentsHook.useAvailableAgents>);
  vi.mocked(hostsHook.useHosts).mockReturnValue({
    data: [{ host_id: "host_1", name: "laptop", owner: "me", status: "online" }],
  } as unknown as ReturnType<typeof hostsHook.useHosts>);
  vi.mocked(scheduledHooks.useCreateScheduledTask).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof scheduledHooks.useCreateScheduledTask>);
  vi.mocked(scheduledHooks.useUpdateScheduledTask).mockReturnValue({
    mutateAsync: updateMutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof scheduledHooks.useUpdateScheduledTask>);
});

afterEach(() => cleanup());

function renderDialog() {
  return render(<CreateScheduledTaskDialog open onOpenChange={vi.fn()} />);
}

/** Option texts of the task's Model select (no host pinned). */
function modelOptionNames(): string[] {
  const trigger = screen.getByTestId("task-model-trigger");
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  const names = screen.getAllByRole("option").map((option) => option.textContent ?? "");
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  return names;
}

describe("scheduled task model picker (catalog contract)", () => {
  it("7. with no host pinned the rows come from the catalog and Sonnet 4.6 is gone", () => {
    renderDialog();
    // The host list hook answers nothing (no host pinned), so only the
    // catalog can supply these rows.
    const names = modelOptionNames();
    expect(names).toEqual(
      expect.arrayContaining(["Opus 5.6", "Sonnet 5.6", "Fable 5.2", "Haiku 5.5"]),
    );
    expect(names).not.toContain("Sonnet 4.6");
    expect(names).not.toContain("Sonnet 5");
    expect(names).not.toContain("Opus");
    expect(names).not.toContain("sonnet_5");
  });

  it("7. a new Claude model appears with no code change: claude-opus-6-1 reads Opus 6.1", () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    catalog.providers.claude.models.find((m) => m.id === "opus")!.model = "claude-opus-6-1";
    catalogEnv.catalog = catalog;
    renderDialog();
    const names = modelOptionNames();
    expect(names).toContain("Opus 6.1");
    expect(names).not.toContain("Opus 5.6");
  });

  it("7. a failed model is not offered and a not tested one says so", () => {
    const catalog = cloneCatalog(MODEL_CATALOG);
    const claude = catalog.providers.claude;
    claude.models.push({
      id: "claude-99-fake",
      model: "claude-99-fake",
      name: null,
      status: "failed",
      reason: "Unknown Model",
      tested_at: null,
      first_seen: null,
    });
    claude.models.push({
      id: "haiku-9",
      model: "claude-haiku-9",
      name: null,
      status: "not_tested",
      reason: "usage limit",
      tested_at: null,
      first_seen: null,
    });
    catalogEnv.catalog = catalog;
    renderDialog();
    const names = modelOptionNames();
    expect(names.some((name) => name.includes("99"))).toBe(false);
    const notTested = names.find((name) => name.includes("Haiku 9"));
    expect(notTested, "the not_tested model claude-haiku-9 is offered").toBeDefined();
    expect(notTested).toContain("not tested yet");
  });
});

/** Submit a new Claude Code task with the model left on Default. */
async function createOnDefault(): Promise<Record<string, unknown>> {
  renderDialog();
  fireEvent.click(screen.getByTestId("pick-harness-claude"));
  fireEvent.change(screen.getByTestId("task-name-input"), { target: { value: "N" } });
  fireEvent.change(screen.getByTestId("task-prompt-input"), { target: { value: "P" } });
  fireEvent.click(screen.getByTestId("create-scheduled-task-submit"));
  await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  return mutateAsync.mock.calls[0][0] as Record<string, unknown>;
}

describe("scheduled task left on Default (contract amendment 3)", () => {
  it("A3-4. a new task sends the recorded default", async () => {
    expect((await createOnDefault()).modelOverride).toBe("claude-sonnet-5-6");
  });

  it("A3-4. the value follows the catalog, not one typed in the page", async () => {
    catalogEnv.catalog!.providers.claude.default_model = "claude-opus-5-6";
    expect((await createOnDefault()).modelOverride).toBe("claude-opus-5-6");
  });

  it("A3-4 control: with no catalog no model is sent", async () => {
    catalogEnv.catalog = null;
    expect(await createOnDefault()).not.toHaveProperty("modelOverride");
  });

  it("A3-4 control: saving an existing task that has no model does not add one", async () => {
    render(
      <CreateScheduledTaskDialog
        open
        onOpenChange={vi.fn()}
        editingTask={{
          id: "st_1",
          name: "Morning brief",
          prompt: "Summarize",
          rrule: "FREQ=DAILY;BYHOUR=8;BYMINUTE=30",
          ownerUserId: null,
          agentId: "ag_claude_native",
          timezone: "UTC",
          createdAt: 1,
          updatedAt: 2,
          modelOverride: null,
          reasoningEffort: null,
          workspace: null,
          hostId: null,
          state: "active",
          lastRunAt: null,
          lastRunStatus: null,
          lastRunConversationId: null,
          nextRunAt: null,
        }}
      />,
    );
    fireEvent.click(screen.getByTestId("create-scheduled-task-submit"));
    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync.mock.calls[0][0].input.modelOverride ?? null).toBeNull();
  });
});

describe("scheduled task whose recorded default failed (contract amendment 3)", () => {
  function claudeRow(id: string) {
    return catalogEnv.catalog!.providers.claude.models.find((m) => m.id === id)!;
  }

  /** Submit on Default; return the model sent and the page text before submit. */
  async function createAndRead(): Promise<{ sent: unknown; page: string }> {
    renderDialog();
    fireEvent.click(screen.getByTestId("pick-harness-claude"));
    fireEvent.change(screen.getByTestId("task-name-input"), { target: { value: "N" } });
    fireEvent.change(screen.getByTestId("task-prompt-input"), { target: { value: "P" } });
    const page = document.body.textContent ?? "";
    fireEvent.click(screen.getByTestId("create-scheduled-task-submit"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    return { sent: (mutateAsync.mock.calls[0][0] as Record<string, unknown>).modelOverride, page };
  }

  it("A3-4. sends the first ok model and says so, passing over a not_tested one", async () => {
    claudeRow("sonnet").status = "failed";
    // Listed before Opus, but only not_tested.
    claudeRow("claude-fable-5-2[1m]").status = "not_tested";
    const { sent, page } = await createAndRead();
    expect(sent).toBe("claude-opus-5-6");
    expect(page).toContain(
      "claude-sonnet-5-6 is no longer offered. This session will use Opus 5.6.",
    );
  });

  it("A3-4. with no ok model sends a not_tested one, never a failed one", async () => {
    for (const row of catalogEnv.catalog!.providers.claude.models) row.status = "not_tested";
    claudeRow("sonnet").status = "failed";
    claudeRow("claude-fable-5-2[1m]").status = "failed";
    const { sent, page } = await createAndRead();
    expect(sent).toBe("claude-opus-5-6");
    expect(page).toContain(
      "claude-sonnet-5-6 is no longer offered. This session will use Opus 5.6.",
    );
  });

  it("A3-4. a usable recorded default is sent with no message", async () => {
    const { sent, page } = await createAndRead();
    expect(sent).toBe("claude-sonnet-5-6");
    expect(page).not.toContain("no longer offered");
  });
});
