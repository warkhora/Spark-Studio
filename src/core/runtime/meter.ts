/* ============================================================
   Live telemetry meter.
   The engine mutates this plain object on every stream event (cheap);
   the HUD samples snapshot() on a worker tick (throttle-immune), so
   rendering never sits on the hot streaming path.
   Tokens/sec = output tokens of the CURRENT generation window divided
   by performance.now() time since its first token.
   ============================================================ */

import { approxTokens, cacheSavings, costOf, type Price } from "../pricing";
import { emptyUsage, type Usage } from "../types";
import { now } from "./clock";

export interface MeterSnapshot {
  active: boolean;
  phase: "idle" | "waiting" | "streaming" | "tools";
  input: number;
  output: number;
  cached: number;
  tps: number | null;
  cost: number | null;
  /** USD saved by prompt-cache hits this run (null = unpriced) */
  savings: number | null;
  priced: boolean;
  free: boolean;
  elapsedMs: number;
  steps: number;
  label: string;
}

export class LiveMeter {
  private runStart = 0;
  private runEnd = 0;
  private done = emptyUsage(); // usage from finished steps
  private step = emptyUsage(); // reported usage of the current step
  private stepChars = 0; // streamed chars this step (estimate until usage arrives)
  private stepFirst = 0;
  private stepReportedOut = false;
  private lastTps: number | null = null;
  private steps = 0;
  /** sub-agent usage, priced with its own model */
  private sub = emptyUsage();
  private subCost: number | null = 0;
  phase: MeterSnapshot["phase"] = "idle";
  label = "";
  price: Price | null = null;

  startRun(price: Price | null) {
    this.runStart = now();
    this.runEnd = 0;
    this.done = emptyUsage();
    this.step = emptyUsage();
    this.stepChars = 0;
    this.stepFirst = 0;
    this.lastTps = null;
    this.steps = 0;
    this.sub = emptyUsage();
    this.subCost = 0;
    this.price = price;
    this.phase = "waiting";
    this.label = "Thinking…";
  }

  startStep() {
    this.step = emptyUsage();
    this.stepChars = 0;
    this.stepFirst = 0;
    this.stepReportedOut = false;
    this.phase = "waiting";
    this.steps++;
  }

  firstToken() {
    if (!this.stepFirst) this.stepFirst = now();
    this.phase = "streaming";
  }

  chars(n: number) {
    if (!this.stepFirst) this.firstToken();
    this.stepChars += n;
  }

  usage(u: Usage) {
    this.step = { ...u };
    if (u.output > 0) this.stepReportedOut = true;
  }

  /** fold in a sub-agent call (separately priced) */
  extra(u: Usage, cost: number | null) {
    this.sub = {
      input: this.sub.input + u.input,
      output: this.sub.output + u.output,
      cacheRead: this.sub.cacheRead + u.cacheRead,
      cacheWrite: this.sub.cacheWrite + u.cacheWrite,
    };
    this.subCost = this.subCost == null || cost == null ? null : this.subCost + cost;
  }

  private stepOutput(): number {
    return this.stepReportedOut ? this.step.output : Math.max(this.step.output, approxTokens(this.stepChars));
  }

  endStep(): Usage {
    const out = this.stepOutput();
    const final: Usage = { ...this.step, output: out };
    const genMs = this.stepFirst ? now() - this.stepFirst : 0;
    if (genMs > 250 && out > 0) this.lastTps = out / (genMs / 1000);
    this.done = {
      input: this.done.input + final.input,
      output: this.done.output + final.output,
      cacheRead: this.done.cacheRead + final.cacheRead,
      cacheWrite: this.done.cacheWrite + final.cacheWrite,
      reportedCost:
        this.done.reportedCost != null || final.reportedCost != null ? (this.done.reportedCost ?? 0) + (final.reportedCost ?? 0) : undefined,
    };
    this.step = emptyUsage();
    this.stepChars = 0;
    this.stepFirst = 0;
    this.phase = "tools";
    return final;
  }

  endRun(): { usage: Usage; activeMs: number } {
    this.runEnd = now();
    this.phase = "idle";
    return { usage: { ...this.done }, activeMs: this.runEnd - this.runStart };
  }

  totals(): Usage {
    const out = this.stepOutput();
    const rc = this.done.reportedCost != null || this.step.reportedCost != null ? (this.done.reportedCost ?? 0) + (this.step.reportedCost ?? 0) : undefined;
    return {
      input: this.done.input + this.step.input,
      output: this.done.output + out,
      cacheRead: this.done.cacheRead + this.step.cacheRead,
      cacheWrite: this.done.cacheWrite + this.step.cacheWrite,
      reportedCost: rc,
    };
  }

  snapshot(): MeterSnapshot {
    const main = this.totals();
    const t: Usage = {
      input: main.input + this.sub.input,
      output: main.output + this.sub.output,
      cacheRead: main.cacheRead + this.sub.cacheRead,
      cacheWrite: main.cacheWrite + this.sub.cacheWrite,
    };
    const mainCost = costOf(this.price, main);
    let tps = this.lastTps;
    if (this.phase === "streaming" && this.stepFirst) {
      const ms = now() - this.stepFirst;
      if (ms > 250) tps = this.stepOutput() / (ms / 1000);
    }
    const active = this.phase !== "idle";
    const free = !!this.price && this.price.in === 0 && this.price.out === 0;
    return {
      active,
      phase: this.phase,
      input: t.input,
      output: t.output,
      cached: t.cacheRead,
      tps,
      cost: mainCost == null || this.subCost == null ? null : mainCost + this.subCost,
      savings: cacheSavings(this.price, main),
      priced: (this.price != null || main.reportedCost != null) && this.subCost != null,
      free,
      elapsedMs: this.runStart ? (active ? now() : this.runEnd || now()) - this.runStart : 0,
      steps: this.steps,
      label: this.label,
    };
  }
}

export const meter = new LiveMeter();
