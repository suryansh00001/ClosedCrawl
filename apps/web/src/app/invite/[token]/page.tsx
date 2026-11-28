"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";

interface InviteMeta {
  workspaceName: string;
  role: string;
  email: string | null;
}

export default function InviteAcceptPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [invite, setInvite] = useState<InviteMeta | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<InviteMeta>(`/api/invites/${params.token}`)
      .then((res) => {
        setInvite(res);
        if (res.email) setEmail(res.email);
      })
      .catch((err) => setError((err as Error).message));
  }, [params.token]);

  async function acceptLoggedIn() {
    setSubmitting(true);
    setError("");
    try {
      await apiFetch(`/api/invites/${params.token}/accept`, { method: "POST", body: "{}" });
      router.push("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function registerWithInvite(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          inviteToken: params.token,
        }),
      });
      router.push("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/60 p-8">
        <h1 className="text-xl font-bold text-zinc-100">Workspace Invitation</h1>
        {invite ? (
          <p className="mt-1 text-sm text-zinc-400">
            You have been invited to join <span className="font-semibold text-zinc-200">{invite.workspaceName}</span> as{" "}
            <span className="font-mono text-emerald-300">{invite.role}</span>.
          </p>
        ) : (
          <p className="mt-2 text-sm text-zinc-400">{error || "Validating invite..."}</p>
        )}

        {invite && (
          <div className="mt-6 space-y-6">
            <button
              onClick={acceptLoggedIn}
              disabled={submitting}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-800 py-2.5 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
            >
              Already signed in? Accept Invite
            </button>

            <div className="relative flex items-center justify-center">
              <span className="bg-zinc-900 px-3 text-xs text-zinc-500">or create a new account</span>
            </div>

            <form onSubmit={registerWithInvite} className="space-y-3">
              <input
                required
                placeholder="Your Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <input
                type="email"
                required
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              {error && <p className="text-xs text-rose-400">{error}</p>}
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                Join {invite.workspaceName}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
