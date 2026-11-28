"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  Loader2,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/lib/authStore";
import { createClient as createBrowserSupabaseClient } from "@/lib/supabase/browser";

interface LoginCardProps {
  onBrowseAsGuest?: () => void;
}

function LoginCard({ onBrowseAsGuest }: LoginCardProps) {
  const syncFromServerSession = useAuthStore((s) => s.syncFromServerSession);

  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot" | "reset">(
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("auth") === "recovery"
      ? "reset"
      : "login",
  );
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [appSubmitting, setAppSubmitting] = useState(false);

  const handleApplicationAuth = async (event: React.FormEvent) => {
    event.preventDefault();
    setAppSubmitting(true);
    const supabase = createBrowserSupabaseClient();
    try {
      if (authMode === "reset") {
        if (appPassword !== confirmPassword) throw new Error("Passwords do not match");
        const { error } = await supabase.auth.updateUser({ password: appPassword });
        if (error) throw error;
        toast.success("Password updated");
        setAuthMode("login");
        window.history.replaceState({}, "", "/");
        return;
      }
      if (authMode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/api/auth/callback?next=reset-password`,
        });
        if (error) throw error;
        toast.success("Password reset email sent");
        return;
      }
      if (authMode === "register") {
        if (appPassword !== confirmPassword) throw new Error("Passwords do not match");
        const { error } = await supabase.auth.signUp({
          email,
          password: appPassword,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: `${window.location.origin}/api/auth/callback`,
          },
        });
        if (error) throw error;
        toast.success("Check your email to verify your account");
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({ email, password: appPassword });
      if (error) throw error;
      await syncFromServerSession();
      if (!useAuthStore.getState().isAuthenticated) throw new Error("Application session could not be verified");
      toast.success("Signed in");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setAppSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    const supabase = createBrowserSupabaseClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/api/auth/callback` },
    });
    if (error) toast.error(error.message);
  };

  return (
    <div className="relative w-full max-w-md rounded-2xl border border-[var(--panel-border)] bg-[rgba(13,17,23,0.86)] p-6 shadow-[0_0_60px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:p-8">
      {/* Subtle top border glow */}
      <div className="pointer-events-none absolute inset-x-6 -top-px h-px bg-gradient-to-r from-transparent via-[var(--bull)] to-transparent opacity-60" />

      {/* Brand */}
      <div className="mb-6 flex flex-col items-center text-center">
        <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-gradient-to-br from-[var(--bull)] to-[#0e7a4d] text-[#0a0e17] shadow-[0_0_22px_rgba(22,199,132,0.55)]">
          <Activity className="size-7" strokeWidth={2.5} />
        </div>
        <h1 className="text-xl font-bold tracking-wider text-foreground">
          Z TERMINAL
        </h1>
        <p className="mt-1 text-xs font-medium tracking-wide text-muted-foreground">
          Professional Trading Terminal
        </p>
      </div>

      {/* Heading */}
      <div className="mb-5">
        <h2 className="text-lg font-semibold text-foreground">
          Sign in to your account
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Authenticate with Z Trading Terminal, then connect a broker
        </p>
      </div>

      <form onSubmit={handleApplicationAuth} className="mb-5 space-y-3">
        {authMode === "register" && (
          <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name" autoComplete="name" required />
        )}
        <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" type="email" autoComplete="email" required={authMode !== "reset"} />
        {authMode !== "forgot" && (
          <Input value={appPassword} onChange={(e) => setAppPassword(e.target.value)} placeholder="Password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} required minLength={8} />
        )}
        {(authMode === "register" || authMode === "reset") && (
          <Input value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm password" type="password" autoComplete="new-password" required minLength={8} />
        )}
        <Button type="submit" disabled={appSubmitting} className="w-full">
          {appSubmitting ? <Loader2 className="size-4 animate-spin" /> : authMode === "register" ? "Create account" : authMode === "forgot" ? "Send reset email" : authMode === "reset" ? "Update password" : "Sign in"}
        </Button>
        <Button type="button" variant="outline" onClick={handleGoogle} className="w-full">Continue with Google</Button>
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <button type="button" onClick={() => setAuthMode(authMode === "register" ? "login" : "register")}>
            {authMode === "register" ? "Have an account? Sign in" : "Create account"}
          </button>
          <button type="button" onClick={() => setAuthMode("forgot")}>Forgot password</button>
        </div>
      </form>

      {/* Browse as guest link */}
      {onBrowseAsGuest && (
        <button
          type="button"
          onClick={onBrowseAsGuest}
          className="mt-4 w-full text-center text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          Browse as guest (view-only market dashboard)
        </button>
      )}

      {/* Footer */}
      <p className="mt-6 text-center text-[11px] leading-relaxed text-muted-foreground">
        By signing in, you agree to the Terms of Service and Privacy Policy.
        <br />
        Deriv OAuth tokens are stored in a server-side HttpOnly session cookie
        — never in localStorage. Trades are synced to Supabase when configured.
      </p>
    </div>
  );
}

interface LoginViewProps {
  onBrowseAsGuest?: () => void;
}

export function LoginView({ onBrowseAsGuest }: LoginViewProps) {
  return (
    <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-12">
      {/* Animated background: grid + radial glows */}
      <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
      <div
        className="pointer-events-none absolute -top-1/4 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(22,199,132,0.18),transparent_60%)] blur-2xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-1/4 right-1/4 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.14),transparent_60%)] blur-2xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-1/3 left-1/4 h-[360px] w-[360px] rounded-full bg-[radial-gradient(circle,rgba(234,57,67,0.10),transparent_60%)] blur-2xl"
        aria-hidden="true"
      />

      <div className="relative z-10 flex w-full max-w-md flex-col items-center">
        <LoginCard onBrowseAsGuest={onBrowseAsGuest} />
        <div className="mt-6 flex items-center gap-2 text-[11px] text-muted-foreground">
          <TrendingUp className="size-3.5 text-[var(--bull)]" />
          <span>Encrypted session • No funds at risk in paper mode</span>
        </div>
      </div>
    </div>
  );
}
