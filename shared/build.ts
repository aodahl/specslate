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
