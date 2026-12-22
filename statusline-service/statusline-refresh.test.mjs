import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPayload } from "./statusline-refresh.mjs";

const CASH = { value: 1000.5, freshness: "fresh" };
const GOAL = { value: {
  config: { activeRung: { targetMonthlyRevenue: 3000 }, pipelineGoal: { target: 40000 } },
  lag: { recurringRevenueRunRate: 2000 },
} };
const STAGES = { value: [
  { stage: "LEAD", count: 30, value: 6000 },
  { stage: "PROPOSAL_SENT", count: 20, value: 5000 },
  { stage: "REPLIED_INTERESTED", count: 10, value: 4000 },
] };

test("the payload carries exactly the fields the Omnigent status line reads", () => {
  const p = buildPayload({ cash: CASH, goal: GOAL, stages: STAGES }, 1790180000);
  assert.deepEqual(p.cash, { value: 1000.5 });
  assert.deepEqual(p.goal, { runrate: 2000, target: 3000 });
  assert.equal(p.pipeline.target, 40000);
  assert.deepEqual(p.pipeline.stages.map((s) => s.stage), ["LEAD", "PROPOSAL_SENT", "REPLIED_INTERESTED"]);
  assert.equal(p.updated, 1790180000);
});

test("a failed leg is omitted, never written as zero", () => {
  const p = buildPayload({ cash: null, goal: GOAL, stages: STAGES }, 1);
  assert.equal(p.cash, undefined);
  assert.deepEqual(p.failed, ["cash"]);
});

test("every leg failing is an error, so the last good file is never replaced", () => {
  assert.throws(() => buildPayload({ cash: null, goal: null, stages: null }, 1), /no metrics/);
});
