"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export interface ScopeChoice {
  scope: string;
  label: string;
  required: boolean;
}

export function ConsentForm({ scopes }: { scopes: ScopeChoice[] }) {
  const [selected, setSelected] = useState(() => new Set(scopes.map((item) => item.scope)));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(accept: boolean) {
    setPending(true);
    setError(null);
    const { data, error: failure } = await authClient.oauth2.consent({
      accept,
      scope: accept ? [...selected].join(" ") : undefined,
    });
    if (failure || !data?.url) {
      setPending(false);
      setError(failure?.message ?? "Could not complete the request.");
      return;
    }
    window.location.href = data.url;
  }

  function toggle(scope: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {scopes.map((item) => (
          <li key={item.scope}>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={selected.has(item.scope)}
                disabled={item.required || pending}
                onChange={() => toggle(item.scope)}
              />
              <span>
                {item.label}
                <span className="block text-xs text-neutral-500">{item.scope}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-3">
        <button
          disabled={pending}
          onClick={() => decide(true)}
          className="flex-1 rounded-md bg-neutral-900 px-3 py-2 text-white hover:bg-neutral-700 disabled:opacity-50"
        >
          Allow
        </button>
        <button
          disabled={pending}
          onClick={() => decide(false)}
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 hover:bg-neutral-50 disabled:opacity-50"
        >
          Deny
        </button>
      </div>
    </div>
  );
}
