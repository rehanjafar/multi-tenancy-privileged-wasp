import { useState } from "react";
import {
  LoginForm,
  SignupForm,
  VerifyEmailForm,
  ResetPasswordForm,
} from "wasp/client/auth";
import {
  useQuery,
  listWorkspaces,
  listTasks,
  addTask,
  setDone,
} from "wasp/client/operations";
import {
  Link,
  Outlet,
  useSearchParams,
  useLocation,
  Navigate,
} from "react-router";
export function Login() {
  return (
    <main>
      <h1>Sign in</h1>
      <LoginForm />
      <Link to="/signup">Create account</Link>
    </main>
  );
}
export function Signup() {
  return (
    <main>
      <h1>Create account</h1>
      <SignupForm />
      <Link to="/login">Sign in</Link>
    </main>
  );
}
export function Verify() {
  return (
    <main>
      <VerifyEmailForm />
      <Link to="/login">Sign in</Link>
    </main>
  );
}
export function Reset() {
  return (
    <main>
      <ResetPasswordForm />
      <Link to="/login">Sign in</Link>
    </main>
  );
}

export function Frame() {
  const location = useLocation();
  return (
    <>
      <nav aria-label="Main navigation">
        <Link to={"/" + location.search}>Task board</Link> ·{" "}
        <Link to={"/workspaces" + location.search}>Workspaces</Link>
      </nav>
      <Outlet />
    </>
  );
}
export function Tasks() {
  const { data, error } = useQuery(listWorkspaces);
  const [params, setParams] = useSearchParams();
  if (sessionStorage.getItem("workspace.invitation"))
    return <Navigate to="/workspaces" replace />;
  if (error) return <p role="alert">{error.message}</p>;
  if (!data) return <p>Loading workspaces…</p>;
  if (!data.length)
    return (
      <p>
        <Link to="/workspaces">Create or join a workspace</Link> to start
        tracking tasks.
      </p>
    );
  const current = params.has("org")
    ? data.find(
        (o) => o.slug === params.get("org") || o.id === params.get("org"),
      )
    : data[0];
  return (
    <main>
      <h1>Fieldnotes task board</h1>
      <label>
        Workspace{" "}
        <select
          value={current?.slug ?? ""}
          onChange={(e) => setParams({ org: e.target.value })}
        >
          {!current && (
            <option value="" disabled>
              Choose workspace
            </option>
          )}
          {data.map((o) => (
            <option key={o.id} value={o.slug}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {current ? (
        <Board key={current.id} orgId={current.id} />
      ) : (
        <p>Workspace unavailable.</p>
      )}
    </main>
  );
}
function Board({ orgId }: { orgId: string }) {
  const { data, error } = useQuery(listTasks, { orgId });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function change(f: () => Promise<unknown>) {
    setBusy(true);
    try {
      await f();
      setMessage("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Task update failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const title = String(new FormData(form).get("title"));
          void change(async () => {
            await addTask({ orgId, title });
            form.reset();
          });
        }}
      >
        <input name="title" required maxLength={160} aria-label="Task title" />
        <button>Add task</button>
      </form>
      {data?.map((t) => (
        <p key={t.id}>
          <label>
            <input
              type="checkbox"
              checked={t.done}
              onChange={(e) => {
                const done = e.target.checked;
                void change(() => setDone({ orgId, id: t.id, done }));
              }}
            />
            {t.title}
          </label>
        </p>
      ))}
      <p role="status">{message || error?.message}</p>
    </fieldset>
  );
}
