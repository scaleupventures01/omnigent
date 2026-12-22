// Model + reasoning-effort sub-form for the scheduled-task dialog.
//
// A deliberately lightweight, scheduled-dialog-local picker rather than the
// interactive NewChatDialog's 26-prop HarnessConfigModal (which is bound to
// smart-routing / cost-control / per-turn dynamic model loading, all
// disproportionate for a saved scheduled task). It reuses the SHARED source of
// truth for the effort list: CLAUDE_NATIVE_EFFORTS plus the MODEL_SELECT_DEFAULT /
// EFFORT_SELECT_NONE sentinels from HarnessConfigControls. Its model rows are
// the served model catalog's, the same list every other picker reads.
//
// The parent gates rendering on the selected agent's capability
// (nativeAgentHasCapability(agent, "permissionMode") — the Claude-native flag
// that also carries the model/effort surface), exactly like interactive. Both
// controls default to "unselected" ("" = agent default), which the parent omits
// from the create/update body so the fire path uses the agent's configured
// model + effort.

import { Label } from "@/components/scheduled/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CLAUDE_NATIVE_EFFORTS,
  EFFORT_SELECT_NONE,
  MODEL_SELECT_DEFAULT,
} from "@/components/HarnessConfigControls";
import { findPickerRow, pickerOptions, savedModel, type PickerRow } from "@/lib/modelCatalog";

export function ModelEffortFields({
  model,
  effort,
  rows,
  defaultLabel,
  notice,
  onModelChange,
  onEffortChange,
  onSelectOpenChange,
}: {
  /** Selected model id/alias, or "" = agent default (nothing overridden). */
  model: string;
  /** Selected reasoning effort, or "" = agent default. */
  effort: string;
  /** The model rows: the served catalog's, then a pinned host's own. */
  rows: readonly PickerRow[];
  /** What the unselected row reads. */
  defaultLabel: string;
  /** Said when the recorded default is no longer offered; null otherwise. */
  notice: string | null;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
  /** Forwarded to each Select's onOpenChange so the parent Dialog can keep an
   * open dropdown from dismissing the whole modal. */
  onSelectOpenChange?: (open: boolean) => void;
}) {
  // A saved task keeps the model it was saved with, listed or not.
  const modelOptions = pickerOptions(rows, model);
  const modelValue = findPickerRow(rows, model)?.id ?? savedModel(model) ?? "";

  return (
    <div className="grid gap-3 sm:grid-cols-2 sm:gap-6" data-testid="task-model-effort-row">
      <div className="flex w-full min-w-0 flex-col gap-1.5" data-testid="task-model-control">
        <Label htmlFor="task-model">Model</Label>
        <Select
          value={modelValue === "" ? MODEL_SELECT_DEFAULT : modelValue}
          onValueChange={(v) => onModelChange(v === MODEL_SELECT_DEFAULT ? "" : v)}
          onOpenChange={onSelectOpenChange}
        >
          <SelectTrigger id="task-model" data-testid="task-model-trigger" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            position="popper"
            align="start"
            className="w-(--radix-select-trigger-width)"
          >
            <SelectItem value={MODEL_SELECT_DEFAULT}>{defaultLabel}</SelectItem>
            {modelOptions.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {notice && (
          <p
            role="status"
            data-testid="task-model-notice"
            className="text-sm text-muted-foreground"
          >
            {notice}
          </p>
        )}
      </div>

      <div className="flex w-full min-w-0 flex-col gap-1.5" data-testid="task-effort-control">
        <Label htmlFor="task-effort">Effort</Label>
        <Select
          value={effort === "" ? EFFORT_SELECT_NONE : effort}
          onValueChange={(v) => onEffortChange(v === EFFORT_SELECT_NONE ? "" : v)}
          onOpenChange={onSelectOpenChange}
        >
          <SelectTrigger id="task-effort" data-testid="task-effort-trigger" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            position="popper"
            align="start"
            className="w-(--radix-select-trigger-width)"
          >
            <SelectItem value={EFFORT_SELECT_NONE}>Default</SelectItem>
            {CLAUDE_NATIVE_EFFORTS.map((e) => (
              <SelectItem key={e.value} value={e.value}>
                {e.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
