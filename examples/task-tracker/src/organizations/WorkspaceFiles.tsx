import { useState } from "react";
import {
  saveWorkspaceFile,
  downloadWorkspaceFile,
  deleteWorkspaceFile,
} from "wasp/client/operations";

type Entry = { id: string; name: string; bytes: number; revision: number };
export function WorkspaceFiles({
  orgId,
  files,
  refresh,
}: {
  orgId: string;
  files: Entry[];
  refresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await task();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "File request failed");
    } finally {
      try {
        await refresh();
      } finally {
        setBusy(false);
      }
    }
  }
  function select(file?: File, entry?: Entry) {
    if (!file) return;
    if (file.size > 49152) {
      setMessage("Choose a file under 49,153 bytes.");
      return;
    }
    void run(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await saveWorkspaceFile({
        orgId,
        name: file.name,
        content: btoa(
          Array.from(bytes, (b) => String.fromCharCode(b)).join(""),
        ),
        replaces: entry && { id: entry.id, revision: entry.revision },
      });
    });
  }
  async function download(entry: Entry) {
    const { content, name } = await downloadWorkspaceFile({
      orgId,
      id: entry.id,
    });
    const blob = new Blob(
      [Uint8Array.from(atob(content), (c) => c.charCodeAt(0))],
      { type: "application/octet-stream" },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section>
      <h2>Shared files</h2>
      <p>
        {files.length}/100 files ·{" "}
        {Math.ceil(files.reduce((n, f) => n + f.bytes, 0) / 1024)}/1024 KiB used
      </p>
      <fieldset disabled={busy}>
        <label>
          Add a file (48 KiB maximum){" "}
          <input
            type="file"
            onChange={(e) => {
              select(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {files.map((f) => (
          <article key={f.id}>
            <strong>{f.name}</strong> · revision {f.revision} · {f.bytes} bytes
            <button onClick={() => run(() => download(f))}>Download</button>
            <label>
              Replace{" "}
              <input
                type="file"
                aria-label={"Replace " + f.name}
                onChange={(e) => {
                  select(e.target.files?.[0], f);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              onClick={() =>
                confirm("Delete " + f.name + "?") &&
                run(async () => {
                  await deleteWorkspaceFile({
                    orgId,
                    id: f.id,
                    revision: f.revision,
                  });
                })
              }
            >
              Delete
            </button>
          </article>
        ))}
      </fieldset>
      <p role="status">{message}</p>
    </section>
  );
}
