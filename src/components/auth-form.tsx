"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

function redirectUrl(data: unknown): string | null {
  if (data && typeof data === "object" && "url" in data && typeof data.url === "string" && "redirect" in data && data.redirect) {
    return data.url;
  }
  return null;
}

export function AuthForm({ connecting }: { connecting: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const result =
      mode === "sign-up"
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") || email.split("@")[0]) })
        : await authClient.signIn.email({ email, password });
    if (result.error) {
      setPending(false);
      setError(result.error.message ?? "Something went wrong");
      return;
    }
    const next = redirectUrl(result.data);
    if (next) {
      window.location.href = next;
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="w-full max-w-sm space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{mode === "sign-in" ? "Sign in to Kharcha" : "Create a Kharcha account"}</h1>
        <p className="text-sm text-neutral-500">
          {connecting ? "An app wants to connect to your Kharcha ledger. Sign in to continue." : "Your groups and expenses are private to your account."}
        </p>
      </div>
      <form onSubmit={onSubmit} className="space-y-3">
        {mode === "sign-up" && <input name="name" placeholder="Name" className="w-full rounded-md border border-neutral-300 px-3 py-2" />}
        <input name="email" type="email" required placeholder="Email" className="w-full rounded-md border border-neutral-300 px-3 py-2" />
        <input
          name="password"
          type="password"
          required
          minLength={8}
          placeholder="Password (8+ characters)"
          className="w-full rounded-md border border-neutral-300 px-3 py-2"
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={pending} className="w-full rounded-md bg-neutral-900 px-3 py-2 text-white hover:bg-neutral-700 disabled:opacity-50">
          {pending ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Sign up"}
        </button>
      </form>
      <button onClick={() => setMode(mode === "sign-in" ? "sign-up" : "sign-in")} className="text-sm text-neutral-600 underline">
        {mode === "sign-in" ? "No account? Sign up" : "Have an account? Sign in"}
      </button>
    </div>
  );
}
