/** A review is tied to one spec snapshot and one target revision. Only the server creates ticket bodies. */
export interface BuildCheck {
  key: string;
  text: string;
  action: "preserve" | "create" | "change" | "covered" | "question" | "defer";
  evidence: string;
  existing?: string;
  owner?: string;
}

export interface BuildTicket {
  key: string;
  title: string;
  body: string;
  dependsOn: string[];
  blockers: string[];
  decisionIds: string[];
  ref: string;
  filed?: string;
}

export interface BuildReview {
  id: string;
  worksheetId: string;
  snapshotId: string;
  branchId: string;
  target: string;
  /** Git revision the reviewer inspected, before any submission. */
  commit: string;
  /** Absent on reviews prepared before automatic snapshot publication. */
  publication?: { stable?: boolean; dir: string; title: string; commit?: string };
  createdAt: string;
  checks: BuildCheck[];
  removed: { key: string; text: string }[];
  tickets: BuildTicket[];
}

/** Prerequisites first. Shared by proposal validation, the selection UI and the actual write. */
export function filingOrder(tickets: BuildTicket[], selected: string[]): BuildTicket[] {
  const byKey = new Map(tickets.map((t) => [t.key, t]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const result: BuildTicket[] = [];
  function visit(key: string) {
    if (done.has(key)) return;
    const ticket = byKey.get(key);
    if (!ticket) throw new Error(`Unknown ticket ${key}.`);
    if (visiting.has(key)) throw new Error(`Dependency cycle at ${key}.`);
    visiting.add(key);
    ticket.dependsOn.forEach(visit);
    visiting.delete(key);
    done.add(key);
    result.push(ticket);
  }
  selected.forEach(visit);
  return result;
}

export type EvidenceState = "unknown" | "planned" | "active" | "landed" | "recheck";

export interface VerifyReceipt {
  id: string;
  commit_sha: string;
  tree_sha: string;
  passed: boolean;
  clean: boolean;
  created_at: string;
  commands: { cmd: string; exit_code: number | null; duration_ms: number }[];
}

export interface TrackedBuild {
  id: string;
  slug: string;
  status: string;
  stage: string;
  summary: string;
  blocked_reason: string | null;
  head_sha: string | null;
  verify_status: string;
  verify_sha: string | null;
  merge_approved_sha: string | null;
  pr_url: string | null;
  created_at: string;
  receipt?: VerifyReceipt;
  landed?: string;
  warning?: string;
}

export interface TrackedTicket {
  id: string;
  title: string;
  snapshot: number;
  specCommit?: string;
  status: string;
  dependencies: string[];
  blockedBy: string[];
  builds: TrackedBuild[];
  state: EvidenceState;
  reason?: string;
  keys: string[];
}

export interface BuildProgress {
  target: string;
  commit: string;
  snapshot: number;
  checkedAt: string;
  tickets: TrackedTicket[];
  criteria: {
    key: string; text: string; kind: "criterion" | "decision"; version: string;
    state: EvidenceState; ticket?: string; reason?: string;
  }[];
}
