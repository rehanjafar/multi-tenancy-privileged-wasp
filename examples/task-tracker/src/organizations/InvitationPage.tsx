import { useEffect } from "react";
import { Link, useNavigate } from "react-router";
import { useAuth } from "wasp/client/auth";

export const pendingInvitationKey = "workspace.invitation";

export function InvitationPage() {
  const { data: user, isLoading } = useAuth();
  const navigate = useNavigate();
  const token = new URLSearchParams(location.hash.slice(1)).get("invite");
  const valid = /^[a-f0-9]{64}$/.test(token ?? "");
  useEffect(() => {
    if (valid && token) {
      sessionStorage.setItem(pendingInvitationKey, token);
      if (user) navigate("/workspaces", { replace: true });
    }
  }, [valid, token, user, navigate]);
  return (
    <main className="workspace">
      <h1>Workspace invitation</h1>
      {!valid ? (
        <p>This link is incomplete. Ask the sender for a new invitation.</p>
      ) : (
        !isLoading &&
        !user && (
          <>
            <p>Use the email address that received this invitation.</p>
            <Link to="/login">Sign in</Link> ·{" "}
            <Link to="/signup">Create an account</Link>
          </>
        )
      )}
    </main>
  );
}
