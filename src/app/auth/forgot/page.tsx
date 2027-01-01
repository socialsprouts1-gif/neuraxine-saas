"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Loader2, MailCheck } from "lucide-react";
import AuthBrand from "@/components/AuthBrand";
import { createClient } from "@/lib/supabase/client";
import { describeResetFailure, sentMessage } from "@/lib/password-reset";

// Asking for a new password.
//
// The link goes to the same callback route every other email link uses,
// which already knows how to turn a recovery token into a session — with
// ?next= pointing at the screen that sets the password.

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const supabase = createClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset`,
      });

      if (resetError) {
        setError(describeResetFailure(resetError.message));
        setLoading(false);
        return;
      }
      setSent(sentMessage(email));
    } catch (err) {
      setError(describeResetFailure(err instanceof Error ? err.message : ""));
    }
    setLoading(false);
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
          {sent ? (
            <div className="text-center py-2">
              <div className="w-12 h-12 rounded-full bg-accent/15 border border-accent/30 flex items-center justify-center mx-auto mb-4">
                <MailCheck className="w-6 h-6 text-accent-ink" />
              </div>
              <h1 className="text-xl font-bold mb-2">Check your email</h1>
              <p className="text-white/55 text-sm leading-relaxed">{sent}</p>
              <Link
                href="/auth/login"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink hover:underline mt-6"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to sign in
              </Link>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h1 className="text-2xl font-bold mb-2">Forgot your password?</h1>
                <p className="text-white/50 text-sm leading-relaxed">
                  Give us the email address on the account and we will send a link to set a new
                  one.
                </p>
              </div>

              <form className="space-y-4" onSubmit={submit}>
                <div>
                  <label className="block text-xs font-medium text-white/70 mb-1.5" htmlFor="email">
                    Email address
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@company.com"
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
                  disabled={loading || !email.trim()}
                  className="btn-primary w-full justify-center disabled:opacity-60"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Send the link"}
                  {!loading && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>

              <p className="text-center text-sm text-white/50 mt-6">
                Remembered it?{" "}
                <Link href="/auth/login" className="text-accent-ink font-medium hover:underline">
                  Sign in
                </Link>
              </p>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
