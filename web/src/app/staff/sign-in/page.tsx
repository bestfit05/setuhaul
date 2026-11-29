"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createAuthClient } from "better-auth/react";
import { AlertTriangle, Truck } from "lucide-react";

const authClient = createAuthClient();

export default function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error } = await authClient.signIn.email({
      email: String(f.get("email")),
      password: String(f.get("password")),
    });
    setBusy(false);
    if (error)
      setError(
        error.message === "Invalid email or password"
          ? "That email and password don't match. Check them and try again."
          : (error.message ?? "Sign-in failed"),
      );
    else {
      router.push("/dashboard");
      router.refresh();
    }
  }

  const input =
    "mt-1 w-full rounded-lg border-0 px-3 py-2.5 text-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-500";
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-indigo-50/40 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <Truck aria-hidden className="h-5 w-5" />
          </span>
          <div>
            <p className="font-semibold leading-tight text-slate-900">SetuHaul</p>
            <p className="text-xs leading-tight text-slate-500">Dock operations</p>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Staff access</h1>
          <p className="mt-1 text-sm text-slate-500">For planners, coordinators and admins. Drivers use WhatsApp.</p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <label className="block text-sm font-medium text-slate-700">
              Work email
              <input
                name="email"
                type="email"
                required
                autoComplete="username"
                placeholder="you@company.com"
                className={input}
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Password
              <input name="password" type="password" required autoComplete="current-password" className={input} />
            </label>
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
                {error}
              </p>
            )}
            <button
              disabled={busy}
              className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:opacity-70"
            >
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-slate-500">Accounts are created by your administrator.</p>
        <p className="mt-3 text-center text-sm">
          <Link href="/dashboard" className="font-medium text-indigo-700 hover:underline">
            Back to the demo
          </Link>
        </p>
      </div>
    </main>
  );
}
