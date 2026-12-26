"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Eye, EyeOff, Loader2, ShieldAlert } from "lucide-react";
import AuthBrand from "@/components/AuthBrand";
import { createClient } from "@/lib/supabase/client";
import { LINK_EXPIRED, passwordProblem } from "@/lib/password-reset";

// Setting the new password.
//
// Reached only through the link in the email: the callback route turns
// the recovery token into a session before sending the browser here, so
// what this screen checks is whether that session exists. No session
// means the link was old, already used, or opened in a different browser
// from the one that asked — and all three end with "ask for another",
// which is a thing somebody can do, rather than an error code.

export default function ResetPasswordPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    // Started from a resolved promise so that a synchronous throw lands
    // in the catch below. createClient throws outright on a deployment
    // with no Supabase keys, and an exception raised in the body of an
    // effect turns this screen into React's error boundary — "this page
    // couldn't load" — where it should say the link is no good and offer
    // another.
    Promise.resolve()
      .then(() => createClient().auth.getUser())
      .then(({ data }) => {
        if (cancelled) return;
        setAllowed(Boolean(data.user));
        setChecking(false);
      })
      .catch(() => {
        if (cancelled) return;
        setAllowed(false);
        setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = passwordProblem(password, confirm);
    if (problem) {
      setError(problem);
      return;
    }

    setError(null);
    setSaving(true);

    try {
      const { error: updateError } = await createClient().auth.updateUser({ password });
      if (updateError) {
        setError(updateError.message);
        setSaving(false);
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The password could not be changed.");
      setSaving(false);
      return;
    }

    // The recovery link signed them in, so there is nowhere to send them
    // but in.
    router.push("/overview");
    router.refresh();
  };

  return (
    <div className="min-h-screen bg-[var(--app-bg)] flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 grid-pattern opacity-30" />
      <div
        className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[400px] rounded-full soft-glow"
        style={{ ["--glow" as string]: "color-mix(in oklab, var(--accent) 6%, transparent)" }}
      />

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative w-full max-w-md"
      >
        <div className="flex justify-center mb-8">
          <AuthBrand />
        </div>

        <div className="glass-card p-8">
          {checking ? (
            <div className="flex items-center justify-center gap-2.5 py-6 text-sm text-white/50">
              <Loader2 className="w-4 h-4 animate-spin" />
              Checking your link…
            </div>
          ) : !allowed ? (
            <div className="text-center py-2">
              <div className="w-12 h-12 rounded-full bg-[#FACC15]/15 border border-[#FACC15]/30 flex items-center justify-center mx-auto mb-4">
                <ShieldAlert className="w-6 h-6 text-[#FACC15]" />
              </div>
              <h1 className="text-xl font-bold mb-2">That link no longer works</h1>
              <p className="text-white/55 text-sm leading-relaxed">{LINK_EXPIRED}</p>
              <Link href="/auth/forgot" className="btn-primary w-full justify-center mt-6">
                Send me a new link
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h1 className="text-2xl font-bold mb-2">Set a new password</h1>
                <p className="text-white/50 text-sm">
                  Choose something you have not used here before.
                </p>
              </div>

              <form className="space-y-4" onSubmit={submit}>
                <div>
                  <label className="block text-xs font-medium text-white/70 mb-1.5" htmlFor="password">
                    New password
                  </label>
                  <div className="relative">
                    <input
                      id="password"
                      type={show ? "text" : "password"}
                      required
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="At least 8 characters"
                      className="w-full bg-white/5 border border-white/12 rounded-xl px-4 py-3 pr-10 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShow(!show)}
                      aria-label={show ? "Hide the password" : "Show the password"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 text-white/40 hover:text-white/70"
                    >
                      {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-white/70 mb-1.5" htmlFor="confirm">
                    Type it again
                  </label>
                  <input
                    id="confirm"
                    type={show ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-white/5 border border-white/12 rounded-xl px-4 py-3 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all"
                  />
                </div>

                {error && (
                  <p className="text-sm text-red-400" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary w-full justify-center disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save and sign in"}
                  {!saving && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
