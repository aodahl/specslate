import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { validMcp, type ClaudeMcp } from "../../shared/mcp.ts";

type ConnectionProps = { disabled: boolean } & (
  | { provider: "claude"; value: ClaudeMcp; save: (value: ClaudeMcp) => void | Promise<unknown> }
  | { provider: "openai"; value: boolean; save: (value: boolean) => void | Promise<unknown> }
);

export function Connections(props: ConnectionProps) {
  const { disabled } = props;
  const codex = props.provider === "openai";
  const provider = codex ? "OpenAI" : "Claude";
  const connected = codex ? props.value : props.value !== null;
  const dialog = useRef<HTMLDialogElement>(null);
  const [enabled, setEnabled] = useState(false);
  const [grants, setGrants] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open() {
    setEnabled(connected);
    setGrants(codex ? "" : props.value?.join(", ") ?? "");
    setError("");
    dialog.current?.showModal();
  }

  async function apply(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const next = enabled ? grants.split(",").map(s => s.trim()).filter(Boolean) : null;
    if (!validMcp(next)) return setError("Enter server or server__tool names without the mcp__ prefix.");
    setBusy(true);
    try {
      if (codex) await props.save(enabled);
      else await props.save(next);
      dialog.current?.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="connections">
      <button type="button" className="secondary small" disabled={disabled} onClick={open} aria-haspopup="dialog">
        <span className="mcp-provider">{provider} </span>MCP · {connected ? "On" : "Off"}
      </button>
      {createPortal(
        <dialog className="connections-dialog" ref={dialog} aria-label={provider + " connections"}>
          <form onSubmit={apply}>
            <h2>{provider} connections</h2>
            <label>
              <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
              Use {provider} MCP for this worksheet
            </label>
            <p>Applies to every branch until Specslate restarts. Build reviews stay isolated.</p>
            {enabled && codex && (
              <p>Codex can start all enabled MCP servers in your Codex CLI settings. Their tools can send data outside this folder or make changes without asking.</p>
            )}
            {enabled && !codex && <>
              <p>Claude loads your user settings and can start MCP servers. Trusted tools can send data outside this folder or make changes without asking.</p>
              <label>Additional permissions (optional)
                <input value={grants} placeholder="docs__search, issues__lookup" onChange={e => setGrants(e.target.value)} />
              </label>
              <p>Leave blank to use Claude’s existing permissions. Separate tools with commas. A server name alone approves every tool on it. Calls requiring confirmation are blocked.</p>
            </>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row">
              <button type="button" className="secondary" onClick={() => dialog.current?.close()} disabled={busy}>Cancel</button>
              <button disabled={busy || disabled}>Save</button>
            </div>
          </form>
        </dialog>, document.body,
      )}
    </div>
  );
}
