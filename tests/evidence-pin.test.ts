import { describe, expect, it } from "bun:test";
import {
  createEvidence,
  EvidenceLedger,
  isEvidencePinStale,
  isEvidenceStale,
  verifyEvidenceIntegrity,
  type EvidenceRecord,
} from "../packages/adaptive-workflow/src/evidence.js";

const inputs = [
  { label: "command", content: "bun test tests/runner.test.ts" },
  { label: "exitCode", content: "0" },
];
const pins = { head: "1".repeat(40), base: "2".repeat(40) };

function pinnedEvidence(id = "ev-1") {
  return createEvidence({
    id,
    kind: "test-output",
    stageId: "lane-report",
    summary: "tests passed",
    inputs,
    pins,
  });
}

describe("evidence head/base pins", () => {
  it("pins head and base into the record and its hash", () => {
    const record = pinnedEvidence();
    expect(record.pins).toEqual(pins);
    expect(Object.isFrozen(record.pins)).toBe(true);
    expect(verifyEvidenceIntegrity(record)).toBe(true);
    const unpinned = createEvidence({
      id: "ev-1",
      kind: "test-output",
      stageId: "lane-report",
      summary: "tests passed",
      inputs,
    });
    expect(unpinned.pins).toBeUndefined();
    expect(unpinned.recordHash).not.toBe(record.recordHash);
    expect(verifyEvidenceIntegrity(unpinned)).toBe(true);
  });

  it("exposes no stale pins while inputs are still fresh", () => {
    const record = pinnedEvidence();
    expect(isEvidenceStale(record, inputs).stale).toBe(false);
    expect(isEvidencePinStale(record, pins)).toEqual({ stale: false, changed: [], pinned: true });
  });

  it("marks evidence stale when head or base changes", () => {
    const record = pinnedEvidence();
    expect(isEvidencePinStale(record, { ...pins, head: "3".repeat(40) })).toEqual({
      stale: true,
      changed: ["head"],
      pinned: true,
    });
    expect(isEvidencePinStale(record, { ...pins, base: "4".repeat(40) })).toEqual({
      stale: true,
      changed: ["base"],
      pinned: true,
    });
    expect(isEvidencePinStale(record, { head: "3".repeat(40), base: "4".repeat(40) })).toEqual({
      stale: true,
      changed: ["head", "base"],
      pinned: true,
    });
  });

  it("treats unpinned records as stale when head/base pins are checked", () => {
    const unpinned = createEvidence({ id: "ev-2", kind: "diff", stageId: "s", summary: "x", inputs });
    expect(isEvidencePinStale(unpinned, pins)).toEqual({ stale: true, changed: [], pinned: false });
  });

  it("detects tampering of pins and validates pin input", () => {
    const record = pinnedEvidence();
    const forged = { ...record, pins: { ...pins, head: "f".repeat(40) } } as EvidenceRecord;
    expect(verifyEvidenceIntegrity(forged)).toBe(false);
    const added = { ...createEvidence({ id: "ev-3", kind: "diff", stageId: "s", summary: "x", inputs }), pins } as EvidenceRecord;
    expect(verifyEvidenceIntegrity(added)).toBe(false);
    expect(() => createEvidence({ id: "ev-4", kind: "diff", stageId: "s", summary: "x", inputs, pins: { head: "a" } })).toThrow(/pins.base/);
    expect(() => createEvidence({ id: "ev-4", kind: "diff", stageId: "s", summary: "x", inputs, pins: { head: "", base: "b" } })).toThrow(/pins.head/);
    expect(() => pinnedEvidence().pins && isEvidencePinStale(pinnedEvidence(), "nope")).toThrow(/currentPins/);
  });

  it("classifies stale pins through the ledger and keeps the old input-only call", () => {
    const ledger = new EvidenceLedger();
    ledger.add(pinnedEvidence("ev-1"));
    ledger.add(createEvidence({ id: "ev-2", kind: "diff", stageId: "s", summary: "x", inputs }));
    expect(ledger.validateFresh(["ev-1", "ev-2"], inputs)).toEqual({
      fresh: ["ev-1", "ev-2"],
      stale: [],
      tampered: [],
      unknown: [],
    });
    expect(ledger.validateFresh(["ev-1", "ev-2"], inputs, { ...pins, head: "9".repeat(40) })).toEqual({
      fresh: [],
      stale: ["ev-1", "ev-2"],
      tampered: [],
      unknown: [],
    });
    expect(ledger.validateFresh(["ev-1", "ev-2"], inputs, pins)).toEqual({
      fresh: ["ev-1"],
      stale: ["ev-2"],
      tampered: [],
      unknown: [],
    });
    const forged = { ...pinnedEvidence("ev-3"), summary: "changed" } as EvidenceRecord;
    ledger.add(forged);
    expect(ledger.validateFresh(["ev-3"], inputs, pins).tampered).toEqual(["ev-3"]);
  });
});
