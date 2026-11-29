"use client";

import { Lock, Mail, User } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/app-shell";
import { AuroraBackdrop, NeuralMesh } from "@/components/motion";
import { Button } from "@/components/ui";
import { authRequest, hasToken } from "@/lib/api";

const field = "w-full rounded-lg border border-white/15 bg-white/5 py-2.5 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-400/30";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const rawNext = params.get("next") || "/dashboard";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/dashboard"; // never redirect off-site
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  useEffect(() => {
    if (hasToken()) router.replace(next);
  }, [router, next]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await authRequest(mode, { email, password, name });
      router.replace(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="bg-hero noise relative isolate grid min-h-screen place-items-center overflow-hidden px-5 py-10 text-white">
      <AuroraBackdrop />
      <NeuralMesh className="opacity-40" />
      <div className="relative z-10 w-full max-w-md">
        <Logo className="mb-8 justify-center text-white [&_span.text-subtle]:text-white/50" />
        <div className="glass rounded-2xl p-7 shadow-[0_30px_80px_-30px_rgba(99,102,241,0.7)]">
          <h1 className="text-2xl font-semibold tracking-tight">{signup ? "Create your account" : "Welcome back"}</h1>
          <p className="mt-1 text-sm text-indigo-100/70">{signup ? "A free account is required to run interviews and keep your reports." : "Sign in to continue your interview practice."}</p>
          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {signup && (
              <label className="relative block">
                <span className="sr-only">Name</span>
                <User className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-white/50" aria-hidden />
                <input className={field} placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
              </label>
            )}
            <label className="relative block">
              <span className="sr-only">Email</span>
              <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-white/50" aria-hidden />
              <input className={field} type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
            </label>
            <label className="relative block">
              <span className="sr-only">Password</span>
              <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-white/50" aria-hidden />
              <input className={field} type="password" placeholder={signup ? "Password (min 8 characters)" : "Password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={signup ? "new-password" : "current-password"} required minLength={signup ? 8 : 1} />
            </label>
            {error && <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/15 px-3 py-2 text-[13px] text-red-100">{error}</div>}
            <Button type="submit" variant="primary" size="lg" loading={busy} className="glow-btn w-full bg-gradient-to-r from-indigo-500 to-violet-500">{signup ? "Create account" : "Sign in"}</Button>
          </form>
          <p className="mt-5 text-center text-[13px] text-indigo-100/70">
            {signup ? "Already have an account? " : "New here? "}
            <Link href={`${signup ? "/login" : "/signup"}?next=${encodeURIComponent(next)}`} className="font-medium text-white underline underline-offset-4">{signup ? "Sign in" : "Create an account"}</Link>
          </p>
        </div>
        <p className="mt-4 text-center text-xs text-indigo-200/50">Passwords are hashed with scrypt. Your interviews are private to your account.</p>
      </div>
    </div>
  );
}
