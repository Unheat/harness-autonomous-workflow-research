/**
 * Lane state machine. One lane moves from blocked to merge_queued or merged;
 * a retry cap turns repeated revision requests into an awaiting_human
 * escalation with a concrete question, 2-3 options and a recommendation.
 */

import { deepFreeze } from "./contracts.js";
import {
  requireArrayOfStrings,
  requireInt,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";

export const LANE_STATES = [
  "blocked",
  "ready",
  "running",
  "gated",
  "awaiting_human",
  "merge_queued",
  "merged",
  "cancelled",
] as const;
export type LaneState = (typeof LANE_STATES)[number];

export const DEFAULT_RETRY_CAP = 2;

export interface LaneEscalation {
  readonly question: string;
  readonly options: readonly string[];
  readonly recommendation: string;
  readonly answer?: string;
}

export interface LaneSnapshot {
  readonly laneId: string;
  readonly state: LaneState;
  readonly retries: number;
  readonly maxRetries: number;
  readonly escalation?: LaneEscalation;
}

function parseEscalation(input: unknown): LaneEscalation {
  const raw = requireRecord(input, "escalation");
  const question = requireNonEmptyString(raw.question, "escalation.question");
  const options = requireArrayOfStrings(raw.options, "escalation.options", { minItems: 2 });
  if (options.length > 3) {
    throw new ValidationError("INVALID_STATE", "escalation.options must have 2 or 3 items");
  }
  const recommendation = requireNonEmptyString(raw.recommendation, "escalation.recommendation");
  return deepFreeze({ question, options, recommendation });
}

function retryCapEscalation(laneId: string, maxRetries: number): LaneEscalation {
  return parseEscalation({
    question: `Lane ${laneId} reached the retry cap (${maxRetries}). Continue, change scope, or stop?`,
    options: ["Retry with a narrowed brief", "Change the lane scope", "Cancel the lane"],
    recommendation: "Retry with a narrowed brief",
  });
}

export class LaneStateMachine {
  readonly laneId: string;
  readonly maxRetries: number;
  #state: LaneState = "blocked";
  #retries = 0;
  #escalation?: LaneEscalation;

  constructor(laneId: string, options: { maxRetries?: number } = {}) {
    this.laneId = requireNonEmptyString(laneId, "laneId");
    this.maxRetries =
      options.maxRetries === undefined
        ? DEFAULT_RETRY_CAP
        : requireInt(options.maxRetries, "maxRetries", { min: 0 });
  }

  get state(): LaneState {
    return this.#state;
  }

  get snapshot(): LaneSnapshot {
    const base = {
      laneId: this.laneId,
      state: this.#state,
      retries: this.#retries,
      maxRetries: this.maxRetries,
    };
    return deepFreeze(this.#escalation ? { ...base, escalation: this.#escalation } : base);
  }

  #move(next: LaneState, allowedFrom: readonly LaneState[]): LaneSnapshot {
    if (!allowedFrom.includes(this.#state)) {
      throw new ValidationError(
        "INVALID_STATE",
        `lane ${this.laneId}: cannot move from ${this.#state} to ${next}`,
      );
    }
    this.#state = next;
    return this.snapshot;
  }

  markReady(): LaneSnapshot {
    return this.#move("ready", ["blocked"]);
  }

  dispatch(): LaneSnapshot {
    return this.#move("running", ["ready"]);
  }

  accept(): LaneSnapshot {
    return this.#move("gated", ["running"]);
  }

  queueMerge(): LaneSnapshot {
    return this.#move("merge_queued", ["gated"]);
  }

  recordMerge(): LaneSnapshot {
    return this.#move("merged", ["merge_queued"]);
  }

  /** A revision request retries the lane, or escalates when the retry cap is reached. */
  revise(escalation?: unknown): LaneSnapshot {
    if (this.#state !== "running") {
      throw new ValidationError(
        "INVALID_STATE",
        `lane ${this.laneId}: cannot revise from ${this.#state}`,
      );
    }
    if (this.#retries >= this.maxRetries) {
      return this.escalate(escalation ?? retryCapEscalation(this.laneId, this.maxRetries));
    }
    this.#retries += 1;
    this.#state = "ready";
    return this.snapshot;
  }

  escalate(input: unknown): LaneSnapshot {
    if (!["blocked", "ready", "running", "gated"].includes(this.#state)) {
      throw new ValidationError(
        "INVALID_STATE",
        `lane ${this.laneId}: cannot escalate from ${this.#state}`,
      );
    }
    this.#escalation = parseEscalation(input);
    this.#state = "awaiting_human";
    return this.snapshot;
  }

  /** Record the human answer and resume the lane from the ready state. */
  answerEscalation(answer: string): LaneSnapshot {
    if (this.#state !== "awaiting_human" || !this.#escalation) {
      throw new ValidationError(
        "INVALID_STATE",
        `lane ${this.laneId}: no escalation to answer from ${this.#state}`,
      );
    }
    const text = requireNonEmptyString(answer, "answer");
    this.#escalation = deepFreeze({ ...this.#escalation, answer: text });
    this.#state = "ready";
    return this.snapshot;
  }

  cancel(): LaneSnapshot {
    if (this.#state === "merged" || this.#state === "cancelled") {
      throw new ValidationError(
        "INVALID_STATE",
        `lane ${this.laneId}: cannot cancel from ${this.#state}`,
      );
    }
    this.#state = "cancelled";
    return this.snapshot;
  }
}
