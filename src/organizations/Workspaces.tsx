import { WorkspaceFiles } from "./WorkspaceFiles";
import { pendingInvitationKey } from "./InvitationPage";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { useAuth } from "wasp/client/auth";
import {
  useQuery,
  listWorkspaces,
  workspaceDetails,
  changeWorkspace,
} from "wasp/client/operations";
import "./workspaces.css";

type Command = Parameters<typeof changeWorkspace>[0];
type Run = (command: Command) => Promise<void>;
function Entry({
  label,
  submit,
  initial = "",
}: {
  label: string;
  submit: (s: string) => Promise<void>;
  initial?: string;
}) {
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        await submit(String(new FormData(f).get("value")));
      }}
    >
      <input
        name="value"
        aria-label={label}
        placeholder={label}
        required
        maxLength={100}
        defaultValue={initial}
      />
      <button>{label}</button>
    </form>
  );
}
export function Workspaces() {
  const [params, setParams] = useSearchParams();
  const workspaces = useQuery(listWorkspaces);
  const [message, show] = useState("");
  const [busy, setBusy] = useState(false);
  const orgId =
    workspaces.data?.find(
      (o) => o.slug === params.get("org") || o.id === params.get("org"),
    )?.id || (!params.has("org") ? workspaces.data?.[0]?.id : undefined);
  const token =
    new URLSearchParams(location.hash.slice(1)).get("invite") ||
    sessionStorage.getItem(pendingInvitationKey);
  const run: Run = async (c) => {
    setBusy(true);
    show("");
    try {
      const destination = await changeWorkspace(c);
      const refreshed = await workspaces.refetch();
      if (c.op === "accept") {
        sessionStorage.removeItem(pendingInvitationKey);
        history.replaceState(null, "", location.pathname + location.search);
      }
      if (destination?.workspaceId) {
        const workspace = refreshed.data?.find(
          (o) => o.id === destination.workspaceId,
        );
        setParams({ org: workspace?.slug || destination.workspaceId });
      }
      show("Saved");
    } catch (e) {
      show(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="workspace">
      <h1>Workspaces</h1>
      <p role="status">{message || workspaces.error?.message}</p>
      <fieldset disabled={busy}>
        {token && (
          <button onClick={() => run({ op: "accept", token })}>
            Accept invitation
          </button>
        )}
        <Entry
          label="Create workspace"
          submit={(name) => run({ op: "create", name })}
        />
        {workspaces.data?.length ? (
          <label>
            Current workspace{" "}
            <select
              value={workspaces.data.find((o) => o.id === orgId)?.slug ?? ""}
              onChange={(e) => setParams({ org: e.target.value })}
            >
              {!orgId && (
                <option value="" disabled>
                  Choose workspace
                </option>
              )}
              {workspaces.data.map((o) => (
                <option value={o.slug} key={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {params.has("org") && !orgId && !workspaces.isLoading && (
          <p>Workspace unavailable.</p>
        )}
        {orgId && <Details key={orgId} orgId={orgId} run={run} />}
      </fieldset>
    </main>
  );
}
function Details({ orgId, run }: { orgId: string; run: Run }) {
  const { data, error, refetch } = useQuery(workspaceDetails, { orgId });
  const { data: user } = useAuth();
  const [inviteRole, setRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  if (!data) return <p>{error?.message || "Loading workspace…"}</p>;
  const myRole = data.members.find((m) => m.userId === user?.id)?.role;
  const owner = myRole === "OWNER",
    manager = owner || myRole === "ADMIN";
  const act: Run = async (c) => {
    await run(c);
    await refetch();
  };
  return (
    <>
      <h2>Projects</h2>
      <Entry
        label="Add project"
        submit={(name) => act({ op: "addProject", orgId, name })}
      />
      {data.projects.map((p) => (
        <article key={p.id}>
          <Entry
            initial={p.name}
            label="Rename project"
            submit={(name) => act({ op: "editProject", orgId, id: p.id, name })}
          />
          <button onClick={() => act({ op: "deleteProject", orgId, id: p.id })}>
            Delete project
          </button>
        </article>
      ))}
      <WorkspaceFiles orgId={orgId} files={data.files} refresh={refetch} />
      <h2>Members</h2>
      {data.members.map((m) => (
        <article key={m.userId}>
          {m.user.email} · {m.role.toLowerCase()}
          {owner && m.role !== "OWNER" && (
            <>
              <button
                onClick={() =>
                  act({
                    op: "role",
                    id: m.userId,
                    orgId,
                    role: m.role === "ADMIN" ? "MEMBER" : "ADMIN",
                  })
                }
              >
                Change role
              </button>
              <button
                onClick={() =>
                  confirm("Transfer ownership to this member?") &&
                  act({ op: "transfer", orgId, id: m.userId })
                }
              >
                Transfer ownership
              </button>
            </>
          )}
          {m.role !== "OWNER" &&
            (owner ||
              m.userId === user?.id ||
              (manager && m.role === "MEMBER")) && (
              <button
                onClick={() => act({ op: "remove", id: m.userId, orgId })}
              >
                {m.userId === user?.id ? "Leave workspace" : "Remove member"}
              </button>
            )}
        </article>
      ))}
      {manager && (
        <>
          <h2>Invitations</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act({
                op: "invite",
                orgId,
                email: String(new FormData(e.currentTarget).get("email")),
                role: inviteRole,
              });
            }}
          >
            <input
              name="email"
              type="email"
              aria-label="Recipient email"
              placeholder="Recipient email"
              required
            />
            <select
              aria-label="Invitation role"
              value={inviteRole}
              onChange={(e) => setRole(e.target.value as typeof inviteRole)}
            >
              <option value="MEMBER">Member</option>
              {owner && <option value="ADMIN">Admin</option>}
            </select>
            <button>Send invitation</button>
          </form>
          {data.invites.map((i) => (
            <article key={i.id}>
              {i.email} ·{" "}
              {new Date(i.expires) < new Date() ? "expired" : i.status}
              {(owner || i.role === "MEMBER") && (
                <>
                  <button
                    onClick={() =>
                      act({
                        op: "invite",
                        orgId,
                        email: i.email,
                        role: i.role === "ADMIN" ? "ADMIN" : "MEMBER",
                      })
                    }
                  >
                    Resend
                  </button>
                  <button
                    onClick={() => act({ op: "revoke", orgId, id: i.id })}
                  >
                    Revoke
                  </button>
                </>
              )}
            </article>
          ))}
          <h2>Settings</h2>
          <Entry
            label="Rename workspace"
            initial={data.name}
            submit={(name) => act({ op: "rename", orgId, name })}
          />
          {owner && (
            <button
              onClick={() =>
                confirm("Archive this workspace?") &&
                act({ op: "archive", orgId })
              }
            >
              Archive workspace
            </button>
          )}
          <h2>Recent activity</h2>
          {data.events.map((e) => (
            <p key={e.id}>
              {e.action} · {new Date(e.at).toLocaleString()}
            </p>
          ))}
        </>
      )}
    </>
  );
}
