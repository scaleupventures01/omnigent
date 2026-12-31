import type * as UseWorkspaceChangedFilesModule from "@/hooks/useWorkspaceChangedFiles";
import type * as UseSessionModule from "@/hooks/useSession";
import type * as UseHostsModule from "@/hooks/useHosts";
import type * as RunnerHealthProviderModule from "@/hooks/RunnerHealthProvider";
import type * as AgentLabelsModule from "@/lib/agentLabels";

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useChatStore } from "@/store/chatStore";

// Composer reads workspace files via a TanStack query hook (for "@"-file
// mentions); these status-line tests don't exercise it, so stub the hook to
// avoid wrapping every render in a QueryClientProvider.
vi.mock("@/hooks/useWorkspaceChangedFiles", async (importOriginal) => {
  const actual = await importOriginal<typeof UseWorkspaceChangedFilesModule>();
  return {
    ...actual,
    useWorkspaceAllFiles: () => ({ data: undefined }),
    useWorkspaceDirectory: () => ({ data: undefined }),
  };
});

// HostBadge now lives in the status-line tray (left of the worktree branch).
// It reads the session's host binding via these hooks; stub them so the badge
// renders deterministically without a QueryClient / RunnerHealth provider. The
// default is "not host-bound", so the badge self-hides and the existing branch/
// ring/harness assertions are unchanged; host-aware tests override per case.
const { useSessionMock, useHostsMock, useSessionHostOnlineMock } = vi.hoisted(() => ({
  useSessionMock: vi.fn(),
  useHostsMock: vi.fn(),
  useSessionHostOnlineMock: vi.fn(),
}));
vi.mock("@/hooks/useSession", async (importOriginal) => ({
  ...(await importOriginal<typeof UseSessionModule>()),
  useSession: (id: string | null | undefined) => useSessionMock(id),
}));
vi.mock("@/hooks/useHosts", async (importOriginal) => ({
  ...(await importOriginal<typeof UseHostsModule>()),
  useHosts: (opts: unknown) => useHostsMock(opts),
}));
vi.mock("@/hooks/RunnerHealthProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof RunnerHealthProviderModule>()),
  useSessionHostOnline: (id: string | undefined) => useSessionHostOnlineMock(id),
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

import { BRAIN_HARNESS_LABELS } from "@/lib/agentLabels";
import { rateLimitLeftDays } from "@/lib/statuslineMetrics";
import { Composer, composerHarnessLabel, formatModelEffortStatusLabel } from "./ChatPage";

// Pins the visibility rules for the status-line tray under the composer:
// it shows the worktree branch (truncated so the tray never wraps), current
// model/effort, and the context ring. It must not render at all when none
// has data — no dead shelf attached to the composer. Session cost was moved
// OUT of this tray into the header agent-info popover, so a priced cost must
// NOT resurrect the tray or appear here.

/** Minimal ComposerProps for an interactive (writable, idle) composer. */
function composerProps(overrides: Partial<Parameters<typeof Composer>[0]> = {}) {
  return {
    status: "idle" as const,
    isWorking: false,
    disabled: false,
    onSend: vi.fn(),
    onStop: vi.fn(),
    agents: undefined,
    selectedAgentId: null,
    permissionLevel: null,
    readOnlyReason: null,
    replyQuotes: [],
    onRemoveQuote: vi.fn(),
    onClearAllQuotes: vi.fn(),
    effortLevels: ["low", "medium", "high"] as const,
    showEffort: true,
    showModels: false,
    modelPickerKind: null,
    codexModelOptions: [],
    showCodexPlanMode: false,
    ...overrides,
  };
}

function renderComposer(overrides: Partial<Parameters<typeof Composer>[0]> = {}) {
  return render(
    <TooltipProvider>
      <Composer {...composerProps(overrides)} />
    </TooltipProvider>,
  );
}

/** The status-line tray — absent when no branch / ring has data. */
function statusLine(): Element | null {
  return document.querySelector('[data-testid="composer-status-line"]');
}

/** Bind the active session to an online host named `name` so HostBadge shows. */
function bindHost(name: string) {
  useSessionMock.mockReturnValue({
    session: { hostId: "host_a1b2" },
    isLoading: false,
    error: null,
  });
  useHostsMock.mockReturnValue({
    data: [
      { host_id: "host_a1b2", name, owner: "alice", status: "online", sandbox_provider: null },
    ],
  });
  useSessionHostOnlineMock.mockReturnValue(true);
}

describe("Composer status line (branch + context ring)", () => {
  beforeEach(() => {
    // Default: no host bound, so HostBadge renders nothing.
    useSessionMock.mockReset().mockReturnValue({
      session: { hostId: null },
      isLoading: false,
      error: null,
    });
    useHostsMock.mockReset().mockReturnValue({ data: [] });
    useSessionHostOnlineMock.mockReset().mockReturnValue(undefined);
    useChatStore.setState({
      conversationId: "conv_test",
      skills: [],
      contextWindow: null,
      tokensUsed: null,
      sessionCostUsd: null,
      gitBranch: null,
      llmModel: null,
      selectedModel: null,
      selectedEffort: null,
      codexModelOptions: [],
      codexPlanMode: false,
      nativeVendorOwnsModel: false,
      sessionHarness: null,
      subAgentName: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("never renders the session cost in the status line", () => {
    // Cost moved to the agent-info popover. A priced cost here would mean
    // the move regressed and the cost is being shown in two places.
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 25_000, sessionCostUsd: 1.23 });
    renderComposer();
    expect(screen.queryByText(/session cost/i)).toBeNull();
    expect(screen.queryByText("$1.23")).toBeNull();
  });

  it("omits the tray when neither branch nor ring is visible", () => {
    // No branch, no context info — and a priced cost must not resurrect
    // the tray now that cost lives elsewhere.
    useChatStore.setState({ sessionCostUsd: 0.5 });
    renderComposer();
    expect(statusLine()).toBeNull();
  });

  it("shows the context ring with the correct used percentage", () => {
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 25_000 });
    renderComposer();
    expect(statusLine()).not.toBeNull();
    // 25k of 100k → 25% used; a wrong value means the ring wired the
    // wrong store fields through its props.
    expect(screen.getByLabelText("25% of context used")).toBeInTheDocument();
  });

  it("no longer renders the harness label in the status tray (moved to the config gear)", () => {
    // The harness identity moved from the tray into the config gear's hover
    // tooltip, so it must never resurface in the status line — for a native
    // vendor session or an SDK/bundle session.
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 25_000, sessionHarness: "pi" });
    renderComposer({
      modelPickerKind: "codex",
      agents: [{ id: "a1", name: "polly" }],
      selectedAgentId: "a1",
    });

    expect(screen.queryByTestId("composer-harness")).toBeNull();
  });

  it("no longer renders model/effort in the status tray (moved to the composer label)", () => {
    // The swap moved the model/effort label out of the tray and into the
    // composer's read-only label, so it must never resurface here — even for a
    // vendor-owned native session where the model used to be (wrongly) shown.
    useChatStore.setState({
      llmModel: "claude-sonnet-4-6",
      selectedEffort: "medium",
      nativeVendorOwnsModel: true,
      contextWindow: 100_000,
      tokensUsed: 25_000,
    });
    renderComposer();

    expect(screen.queryByTestId("composer-model-effort")).toBeNull();
  });

  it("draws the ring arc as what's used, not what's left", () => {
    // 25k of 100k → the visible arc must encode the 25% USED, so the
    // ring starts empty and fills as context is consumed. If the arc
    // encoded the 75% remaining instead, a fresh session would show a
    // full ring — the confusing state this guards against.
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 25_000 });
    renderComposer();
    const ring = screen.getByLabelText("25% of context used");
    // The track is the first circle; the second is the used arc.
    const arc = ring.querySelectorAll("circle")[1];
    const circumference = 2 * Math.PI * 5.5;
    const dash = arc.getAttribute("stroke-dasharray") ?? "";
    const drawn = Number.parseFloat(dash.split(" ")[0]);
    expect(drawn).toBeCloseTo(0.25 * circumference, 3);
    // Belt and suspenders: it must NOT be the 75%-remaining arc.
    expect(drawn).not.toBeCloseTo(0.75 * circumference, 3);
  });

  it("renders no arc circle at 0% used", () => {
    // A zero-length dash with round linecaps still paints the caps — a
    // phantom dot at 12 o'clock suggesting usage on a fresh session.
    // Only the track circle may render.
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 0 });
    renderComposer();
    const ring = screen.getByLabelText("0% of context used");
    expect(ring.querySelectorAll("circle")).toHaveLength(1);
  });

  it("hides the ring on a zero context window instead of rendering NaN", () => {
    // The SSE usage path rejects context_window <= 0 but the session
    // snapshot path passes it through; 0/0 would render "NaN%".
    useChatStore.setState({ contextWindow: 0, tokensUsed: 0 });
    renderComposer();
    expect(statusLine()).toBeNull();
    expect(screen.queryByLabelText(/context used/)).toBeNull();
  });

  it("shows the worktree branch on the left and truncates it", () => {
    useChatStore.setState({
      gitBranch: "feature/a-very-long-worktree-branch-name-that-would-wrap",
    });
    renderComposer();
    const branch = screen.getByTestId("composer-git-branch");
    expect(branch).toHaveTextContent("feature/a-very-long-worktree-branch-name-that-would-wrap");
    // `truncate` (overflow-hidden + ellipsis + nowrap) is the guard that
    // keeps a long branch from wrapping the tray onto a second line.
    expect(branch).toHaveClass("truncate");
  });

  it("renders the tray with a branch even when the ring is absent", () => {
    // The branch alone is enough to surface the tray — the visibility
    // guard must not key off the ring only.
    useChatStore.setState({ gitBranch: "main" });
    renderComposer();
    expect(statusLine()).not.toBeNull();
    expect(screen.getByTestId("composer-git-branch")).toHaveTextContent("main");
  });

  it("shows no branch when the session uses no worktree", () => {
    useChatStore.setState({ contextWindow: 100_000, tokensUsed: 25_000, gitBranch: null });
    renderComposer();
    expect(statusLine()).not.toBeNull();
    expect(screen.queryByTestId("composer-git-branch")).toBeNull();
  });

  it("shows a persistent Plan mode badge when Codex Plan mode is active", () => {
    useChatStore.setState({ codexPlanMode: true });
    renderComposer();

    expect(statusLine()).not.toBeNull();
    expect(screen.getByTestId("composer-plan-mode")).toHaveTextContent("Plan mode");
  });

  it("places Plan mode to the left of the context ring", () => {
    useChatStore.setState({ codexPlanMode: true, contextWindow: 100_000, tokensUsed: 25_000 });
    renderComposer({ modelPickerKind: "codex" });

    const plan = screen.getByTestId("composer-plan-mode");
    const ring = screen.getByLabelText("25% of context used");
    expect(plan.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("renders the tray for a host-bound session with no branch or ring", () => {
    // Regression: removing the harness label from the tray must not take the
    // host badge + context footer with it. A host-bound session (e.g. a codex
    // session with no worktree branch, before the ring populates) still shows
    // the tray so the host indicator is visible.
    bindHost("mac-laptop");
    useChatStore.setState({ gitBranch: null, contextWindow: null, tokensUsed: null });
    renderComposer();

    expect(statusLine()).not.toBeNull();
    expect(screen.getByTestId("host-badge")).toHaveTextContent("mac-laptop");
  });

  it("shows the host badge to the left of the worktree branch", () => {
    // The host indicator moved out of the chat header into this tray; it
    // sits immediately left of the worktree branch.
    bindHost("mac-laptop");
    useChatStore.setState({ gitBranch: "geist" });
    renderComposer();

    const host = screen.getByTestId("host-badge");
    const branch = screen.getByTestId("composer-git-branch");
    expect(host).toHaveTextContent("mac-laptop");
    expect(host.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("turns the host badge into a clickable reconnect prompt for an offline host", () => {
    // An offline host surfaces the reconnect affordance in the host badge (in
    // place of the old banner below the composer) while keeping the host name:
    // the tray shows even with no branch/ring, and clicking opens the help.
    bindHost("mac-laptop");
    useSessionHostOnlineMock.mockReturnValue(false);
    useChatStore.setState({ gitBranch: null, contextWindow: null, tokensUsed: null });
    const onShowReconnectHelp = vi.fn();
    renderComposer({ onShowReconnectHelp });

    expect(statusLine()).not.toBeNull();
    const badge = screen.getByTestId("host-badge");
    expect(badge.tagName).toBe("BUTTON");
    expect(badge).toHaveTextContent("mac-laptop");
    badge.click();
    expect(onShowReconnectHelp).toHaveBeenCalledTimes(1);
  });

  it("keeps the tray hidden for a session with no host and nothing else to show", () => {
    // onShowReconnectHelp is now passed for every session, so it must not
    // resurrect an empty tray on a session with no host badge to hang it on.
    useChatStore.setState({ gitBranch: null, contextWindow: null, tokensUsed: null });
    renderComposer({ onShowReconnectHelp: vi.fn() });

    expect(statusLine()).toBeNull();
  });

  it("hides the host badge on a sub-agent session", () => {
    // A child session repurposes the header's left slot for the back
    // affordance, so the host badge stays hidden there as it did before. Sub-
    // agents are never host-bound (host_id is null), so they can't be
    // host_offline anyway — a stranded child is local_stranded, handled by the
    // banner elsewhere.
    bindHost("mac-laptop");
    useChatStore.setState({ gitBranch: "geist" });
    renderComposer({ subAgentLabel: "check-eligibility" });

    expect(screen.queryByTestId("host-badge")).toBeNull();
    expect(screen.getByTestId("composer-git-branch")).toBeInTheDocument();
  });
});

describe("Composer provider usage status", () => {
  const businessMetrics = {
    capturedAtMs: Date.now(),
    cash: { display: "$8K" },
    goal: { percent: 75, current: 7_500, target: 10_000 },
    net: { direction: "flat" },
    pipeline: { percent: 11, current: 29_000, target: 275_000 },
  };

  const completeProviderLimits = () => ({
    capturedAtMs: Date.now(),
    providers: {
      claude: {
        fiveHour: { usedPercent: 12, resetsAt: 1_800_000_000 },
        weekly: { usedPercent: 34, resetsAt: 1_800_086_400 },
      },
      chatgpt: {
        fiveHour: null,
        weekly: { usedPercent: 78, resetsAt: 1_800_086_400 },
      },
      glm: {
        fiveHour: { usedPercent: 90, resetsAt: 1_800_000_000 },
        weekly: { usedPercent: 23, resetsAt: 1_800_086_400 },
      },
    },
  });

  let providerLimits: ReturnType<typeof completeProviderLimits>;

  beforeEach(() => {
    providerLimits = completeProviderLimits();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.endsWith("/__metrics/ratelimits") ? providerLimits : businessMetrics;
        return {
          ok: true,
          json: async () => body,
        } as Response;
      }),
    );
    useChatStore.setState({
      conversationId: "conv_test",
      skills: [],
      contextWindow: null,
      tokensUsed: null,
      sessionCostUsd: null,
      gitBranch: null,
      llmModel: null,
      selectedModel: null,
      selectedEffort: null,
      codexModelOptions: [],
      codexPlanMode: false,
      nativeVendorOwnsModel: false,
      sessionHarness: null,
      subAgentName: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows headed Claude, ChatGPT, and GLM usage sections in order with their own windows", async () => {
    renderComposer();

    const metrics = await screen.findByTestId("omni-metrics");
    const claude = within(metrics).getByTestId("provider-usage-claude");
    const chatgpt = within(metrics).getByTestId("provider-usage-chatgpt");
    const glm = within(metrics).getByTestId("provider-usage-glm");

    expect(within(claude).getByText("Claude")).toBeVisible();
    expect(within(chatgpt).getByText("ChatGPT")).toBeVisible();
    expect(within(glm).getByText("GLM")).toBeVisible();
    expect(claude.compareDocumentPosition(chatgpt) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(chatgpt.compareDocumentPosition(glm) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    expect(claude).toHaveTextContent(/5h\s+12%/);
    expect(claude).toHaveTextContent(/wk\s+34%/);
    expect(chatgpt).not.toHaveTextContent(/5h/);
    expect(chatgpt).toHaveTextContent(/wk\s+78%/);
    expect(glm).toHaveTextContent(/5h\s+90%/);
    expect(glm).toHaveTextContent(/wk\s+23%/);

    expect(metrics).toHaveTextContent(/Cash\s+\$8K/);
    // Goal, NT and Pipeline were removed from the bar (Calvin 2026-11-09).
    expect(metrics).not.toHaveTextContent(/Goal/);
    expect(metrics).not.toHaveTextContent(/\bNT\b/);
    expect(metrics).not.toHaveTextContent(/Pipeline/);
  });

  it("November behaviour stays: Cash and provider usage, no Goal, NT or Pipeline", async () => {
    // The business feed still carries goal, net and pipeline (see
    // businessMetrics above). The bar shows Cash beside the provider usage and
    // none of the three removed tiles, not even their own numbers.
    renderComposer();

    const metrics = await screen.findByTestId("omni-metrics");
    expect(metrics).toHaveTextContent(/Cash\s+\$8K/);
    for (const id of ["provider-usage-claude", "provider-usage-chatgpt", "provider-usage-glm"]) {
      expect(within(metrics).getByTestId(id)).toBeVisible();
    }
    expect(metrics).not.toHaveTextContent(/Goal/);
    expect(metrics).not.toHaveTextContent(/\bNT\b/);
    expect(metrics).not.toHaveTextContent(/Pipeline/);
    expect(metrics).not.toHaveTextContent(/75%/);
    expect(metrics).not.toHaveTextContent(/7,?500/);
    expect(metrics).not.toHaveTextContent(/10,?000/);
    expect(metrics).not.toHaveTextContent(/11%/);
    expect(metrics).not.toHaveTextContent(/flat/i);
  });

  it("shows n/a for a missing GLM weekly window without hiding Claude or ChatGPT", async () => {
    providerLimits.providers.glm.weekly = null as never;
    renderComposer();

    const metrics = await screen.findByTestId("omni-metrics");
    const claude = within(metrics).getByTestId("provider-usage-claude");
    const chatgpt = within(metrics).getByTestId("provider-usage-chatgpt");
    const glm = within(metrics).getByTestId("provider-usage-glm");

    expect(claude).toHaveTextContent(/5h\s+12%.*wk\s+34%/);
    expect(chatgpt).not.toHaveTextContent(/5h/);
    expect(chatgpt).toHaveTextContent(/wk\s+78%/);
    expect(glm).toHaveTextContent(/5h\s+90%.*wk\s+n\/a/);
  });

  // Providers stopped reporting a 5h window (Calvin 2026-11-09): hide it, never "5h n/a".
  it("hides the 5h part for every provider that reports no 5h window", async () => {
    providerLimits.providers.claude.fiveHour = null as never;
    providerLimits.providers.glm.fiveHour = null as never;
    renderComposer();

    const metrics = await screen.findByTestId("omni-metrics");
    expect(metrics).not.toHaveTextContent(/5h/);
    expect(within(metrics).getByTestId("provider-usage-claude")).toHaveTextContent(/wk\s+34%/);
    expect(within(metrics).getByTestId("provider-usage-glm")).toHaveTextContent(/wk\s+23%/);
  });
});

describe("Mac mini free disk in the status line", () => {
  const GB = 1_000_000_000;
  let feed: Record<string, unknown>;

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/__metrics/ratelimits")
          ? ({ ok: false } as Response)
          : ({ ok: true, json: async () => feed } as Response),
      ),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    [0.22, "0.2 GB", "text-red-400"],
    [4.99, "4.9 GB", "text-red-400"],
    [5, "5.0 GB", "text-yellow-400"],
    [29.99, "29 GB", "text-yellow-400"],
    [30, "30 GB", "text-green-400"],
  ])("shows %s GB free as %s with %s", async (free, text, color) => {
    feed = { updated: Date.now() / 1000, disk: { freeBytes: free * GB } };
    renderComposer();
    const disk = await screen.findByTestId("mini-disk-free");
    expect(disk).toHaveTextContent(`Mini disk ${text} free`);
    expect(disk).toHaveClass(color);
  });

  it("shows SSD free space independently next to the Mini disk reading", async () => {
    feed = { updated: 1, disk: { freeBytes: 60 * GB }, ssd: { freeBytes: 12 * GB } };
    renderComposer();
    const ssd = await screen.findByTestId("ssd-disk-free");
    expect(ssd).toHaveTextContent("SSD 12 GB free");
    expect(ssd).toHaveClass("text-yellow-400");
    expect(ssd).toHaveAttribute("data-live");
    expect(screen.getByTestId("mini-disk-free")).toHaveTextContent("Mini disk 60 GB free");
  });

  it("keeps the Mini disk reading when the SSD is unavailable", async () => {
    feed = { updated: Date.now() / 1000, disk: { freeBytes: 60 * GB } };
    renderComposer();
    await screen.findByTestId("mini-disk-free");
    expect(screen.queryByTestId("ssd-disk-free")).toBeNull();
  });

  // A full disk also stops the cash refresh from writing, so the warning must
  // not be greyed out along with the stale business numbers.
  it("keeps its warning color when the business numbers are stale", async () => {
    feed = { updated: 1, cash: { value: 8000 }, disk: { freeBytes: GB } };
    renderComposer();
    const disk = await screen.findByTestId("mini-disk-free");
    expect(disk).toHaveClass("text-red-400");
    expect(disk).toHaveAttribute("data-live");
    expect(screen.getByTestId("omni-metrics").className).toContain("[&_*:not([data-live])]");
  });

  it("is hidden when the server reports no reading", async () => {
    feed = { updated: Date.now() / 1000, cash: { value: 8000 } };
    renderComposer();
    await screen.findByTestId("omni-metrics");
    expect(screen.queryByTestId("mini-disk-free")).toBeNull();
  });
});

describe("Linux server free disk in the status line", () => {
  const GB = 1_000_000_000;
  let feed: Record<string, unknown> | null;
  const linux = (free: unknown, ageSeconds = 30) => ({
    freeBytes: free,
    checkedAt: new Date(Date.now() - ageSeconds * 1000).toISOString(),
  });

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/__metrics/ratelimits") || feed == null
          ? ({ ok: false } as Response)
          : ({ ok: true, json: async () => feed } as Response),
      ),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    [0, "0.0 GB", "text-red-400"],
    [39, "39 GB", "text-red-400"],
    [39.99, "39 GB", "text-red-400"],
    [40, "40 GB", "text-green-400"],
    [41, "41 GB", "text-green-400"],
  ])("shows %s GB free as %s with %s", async (free, text, color) => {
    feed = { updated: 1, disk: { freeBytes: 60 * GB }, linux: linux(free * GB) };
    renderComposer();
    const item = await screen.findByTestId("linux-disk-free");
    expect(item).toHaveTextContent(`Linux ${text} free`);
    expect(item).toHaveClass(color);
    expect(item).toHaveAttribute("data-live");
    expect(
      screen.getByTestId("mini-disk-free").compareDocumentPosition(item) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([
    ["is absent", () => undefined],
    ["was measured over 5 minutes ago", () => linux(41 * GB, 301)],
    ["has no time", () => ({ freeBytes: 41 * GB })],
    ["has an unreadable time", () => ({ freeBytes: 41 * GB, checkedAt: "soon" })],
    ["is not a number", () => linux("41")],
    ["is negative", () => linux(-1)],
  ])("is hidden when the reading %s", async (_name, reading) => {
    feed = { updated: 1, disk: { freeBytes: 60 * GB }, linux: reading() };
    renderComposer();
    await screen.findByTestId("mini-disk-free");
    expect(screen.queryByTestId("linux-disk-free")).toBeNull();
  });

  // The page keeps its last feed when the service stops answering.
  it("disappears when the feed stops and the reading passes 5 minutes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    feed = { updated: 1, disk: { freeBytes: 60 * GB }, linux: linux(41 * GB) };
    renderComposer();
    await screen.findByTestId("linux-disk-free");
    feed = null;
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(screen.queryByTestId("linux-disk-free")).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByTestId("linux-disk-free")).toBeNull();
    expect(screen.queryByTestId("mini-disk-free")).not.toBeNull();
  });
});

describe("rateLimitLeftDays", () => {
  it("counts days at a day or more and switches to hours under a day", () => {
    expect(rateLimitLeftDays(2 * 86400 + 5)).toBe("2d");
    expect(rateLimitLeftDays(86400)).toBe("1d");
    expect(rateLimitLeftDays(86399)).toBe("23h");
    expect(rateLimitLeftDays(0)).toBe("now");
  });
});

describe("composerHarnessLabel", () => {
  it("reads native wrappers as the bare vendor name", () => {
    expect(composerHarnessLabel("claude", null, "claude-native")).toBe("Claude");
    expect(composerHarnessLabel("codex", null, "codex-native")).toBe("Codex");
  });

  it("reads SDK agents as '<Agent> (<Harness>)'", () => {
    expect(composerHarnessLabel(null, "polly", "pi")).toBe("Polly (Pi)");
  });

  // A Claude Code sub-agent's sub_agent_name is the Task tool's
  // `subagent_type` ("general-purpose"), and the child reuses the parent's
  // claude-native agent row — so without the wrapper the label reads
  // "General-purpose" instead of naming the product running it.
  it("reads a native sub-agent child as its vendor, not the vendor-side agent type", () => {
    expect(
      composerHarnessLabel(
        null,
        "general-purpose",
        "claude-native",
        BRAIN_HARNESS_LABELS,
        "claude-code-native-ui-subagent",
      ),
    ).toBe("Claude Code");
    expect(
      composerHarnessLabel(
        null,
        "reviewer",
        null,
        BRAIN_HARNESS_LABELS,
        "codex-native-ui-subagent",
      ),
    ).toBe("Codex");
  });

  it("falls back to the agent name alone when the harness is unmapped", () => {
    expect(composerHarnessLabel(null, "polly", "some-unknown-harness")).toBe("Polly");
    expect(composerHarnessLabel(null, "polly", null)).toBe("Polly");
  });

  it("returns null when nothing is known", () => {
    expect(composerHarnessLabel(null, null, null)).toBeNull();
  });
});

describe("formatModelEffortStatusLabel", () => {
  it("uses Codex display names exactly as returned in model metadata", () => {
    expect(
      formatModelEffortStatusLabel("gpt-5.5", "xhigh", [
        {
          id: "gpt-5.5",
          model: "databricks-gpt-5-5",
          displayName: "codex says GPT-5.5",
          defaultReasoningEffort: "high",
          supportedReasoningEfforts: [
            { reasoningEffort: "low", description: "Low" },
            { reasoningEffort: "medium", description: "Medium" },
            { reasoningEffort: "high", description: "High" },
            { reasoningEffort: "xhigh", description: "Extra high" },
          ],
          isDefault: true,
        },
      ]),
    ).toBe("codex says GPT-5.5 xhigh");
  });

  it("leaves unknown model ids raw", () => {
    expect(formatModelEffortStatusLabel("gpt-5.5", "xhigh")).toBe("gpt-5.5 xHigh");
    expect(formatModelEffortStatusLabel("databricks-gpt-5-5", "xhigh")).toBe(
      "databricks-gpt-5-5 xHigh",
    );
  });

  it("omits missing pieces", () => {
    expect(formatModelEffortStatusLabel("opus", null)).toBe("Opus");
    expect(formatModelEffortStatusLabel(null, "low")).toBe("Low");
    expect(formatModelEffortStatusLabel(null, null)).toBeNull();
  });
});
