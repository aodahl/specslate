import { useId, useRef } from "react";
import { ChangeKind, type GenerationStep, type Round, type Worksheet } from "../../shared/model.ts";

// Follow the version on this branch, including copies made by fast-forward merges.
export function artifactRound(ws: Worksheet, roundId: string, key: string) {
  let round = ws.rounds.find(r => r.id === roundId);
  while (round) {
    const { snapshotId } = round;
    const snapshot = ws.snapshots.find(s => s.id === snapshotId);
    const copied = round.fastForward;
    if (!copied && (snapshot ? snapshot.changes[key] !== ChangeKind.Unchanged : round.steps?.some(s => s.keys.includes(key)))) return round;
    const parent = copied ? round.mergeSnapshotId : round.baseSnapshotId;
    if (!parent) return;
    round = ws.rounds.find(r => r.snapshotId === parent);
  }
}

export function ArtifactGeneration({ ws, roundId, item }: { ws: Worksheet; roundId: string; item: string }) {
  const round = artifactRound(ws, roundId, item);
  return round ? <Generation round={round} item={item} /> : null;
}

function provider(step: GenerationStep) {
  return step.provider === "pi" ? "Pi" : step.provider === "claude" ? "Claude" : "OpenAI";
}

function description(step: GenerationStep) {
  const slash = step.model.indexOf("/");
  const pi = step.provider === "pi";
  const name = pi ? `Pi · ${step.model.slice(3, slash)}` : provider(step);
  const model = pi ? step.model.slice(slash + 1) : step.model;
  return `${name} · ${model} · ${step.effort === "xhigh" ? "extra high" : step.effort} reasoning`;
}

function usd(value: number, precise = false) {
  const digits = precise ? 6 : 2;
  if (value > 0 && value < 10 ** -digits) return precise ? "<$0.000001" : "<$0.01";
  return "$" + value.toFixed(digits).replace(/(\.\d\d\d*?)0+$/, "$1");
}

export function Generation({ round, item }: { round: Round; item?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const steps = round.steps?.filter(s => !item || s.keys.includes(item)) ?? [];
  if (round.manual || (round.fastForward && !item)) {
    return <span className="generation">{round.manual ? "Manual edit" : "Fast-forward merge"}</span>;
  }
  if (!steps.length && (item || round.costUsd === undefined)) return null;
  const names = new Set(steps.map(provider));
  const label = names.size > 1 ? "Mixed" : steps[0] ? provider(steps[0]) : "Claude";
  const partial = steps.some(s => s.costUsd === undefined);
  const share = (s: GenerationStep) => s.costUsd === undefined ? undefined : s.costUsd / (item ? s.keys.length : 1);
  const costs = steps.map(share).filter(value => value !== undefined);
  const total = !item ? round.costUsd : costs.length ? costs.reduce((sum, cost) => sum + cost) : undefined;
  const amount = (value?: number, precise = false) => value === undefined ? "Cost unavailable" : usd(value, precise);
  const show = (el: HTMLElement) => {
    const tip = ref.current!;
    tip.showPopover();
    const rect = el.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(rect.left, innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = (rect.bottom + tip.offsetHeight + 8 < innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - tip.offsetHeight - 4)) + "px";
  };
  const hide = () => ref.current?.hidePopover();
  return <span className="generation nodrag nopan" tabIndex={0} aria-describedby={id}
    onMouseEnter={e => show(e.currentTarget)} onMouseLeave={hide}
    onFocus={e => show(e.currentTarget)} onBlur={hide}
    onKeyDown={e => { if (e.key === "Escape") { hide(); e.stopPropagation(); } }}
    onClick={e => { e.stopPropagation(); show(e.currentTarget); }}>
    {label}{total !== undefined && ` · ${item ? "≈" : ""}${usd(total)}${partial ? "+" : ""}`}
    <span ref={ref} id={id} popover="manual" role="tooltip" className="generation-detail">
      <strong>{item ? "Artifact estimate" : round.snapshotId ? "Snapshot" : "Round"} · {amount(total, true)}{partial && total !== undefined && " (partial)"}</strong>
      {steps.map((s, i) => <span key={i}>{description(s)} · {amount(share(s), true)}</span>)}
      {item && <small>Round {round.number}. Each step’s cost is split equally across the artifacts it wrote.</small>}
      {!item && <small>Includes discussion and all writes in this round.</small>}
      {names.has("Pi") && <small>Pi estimates USD from its configured model prices.</small>}
    </span>
  </span>;
}
