import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ConsentForm, type ScopeChoice } from "@/components/consent-form";
import { auth, getUser } from "@/lib/auth";
import { SCOPES } from "@/lib/env";

const SCOPE_LABELS: Record<string, string> = {
  openid: "Know that it is you",
  profile: "See your name",
  email: "See your email address",
  offline_access: "Stay connected without asking you to sign in again",
  [SCOPES.read]: "Read your groups, expenses and balances",
  [SCOPES.write]: "Add groups, expenses and payments, and delete expenses after you confirm",
};

const REQUIRED = new Set(["openid", SCOPES.read]);

function toSearchParams(params: Record<string, string | string[] | undefined>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else if (value !== undefined) query.append(key, value);
  }
  return query;
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-sm space-y-2">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-neutral-600">{body}</p>
      </div>
    </main>
  );
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = toSearchParams(await searchParams);
  const signedNames = new Set(["sig", "ba_param", ...query.getAll("ba_param")]);
  const signed = new URLSearchParams([...query].filter(([key]) => signedNames.has(key)));
  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(signed.toString(), secret))) {
    return <Message title="This link has expired" body="Go back to the app you were connecting and start again." />;
  }
  const user = await getUser();
  if (!user) redirect(`/sign-in?${query.toString()}`);
  const clientId = signed.get("client_id") ?? "";
  const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: await headers() }).catch(() => null);
  if (!client) return <Message title="Unknown app" body="This app is not registered with Kharcha." />;
  const redirectUri = signed.get("redirect_uri") ?? "";
  let redirectHost = "unknown";
  try {
    redirectHost = new URL(redirectUri).host;
  } catch {
    redirectHost = "unknown";
  }
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(redirectHost);
  const requested = (signed.get("scope") ?? "").split(" ").filter(Boolean);
  const choices: ScopeChoice[] = requested.map((scope) => ({
    scope,
    label: SCOPE_LABELS[scope] ?? scope,
    required: REQUIRED.has(scope),
  }));
  const name = client.client_name ?? "An app";
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-md space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Connect {name} to Kharcha?</h1>
          <p className="text-sm text-neutral-600">
            Signed in as {user.email}. After you allow, you will be sent to <strong>{redirectHost}</strong>.
          </p>
          {loopback && (
            <p className="text-sm text-amber-700">
              This app runs on your own computer. Only continue if you started this connection yourself.
            </p>
          )}
          <p className="text-xs text-neutral-500">The app name is supplied by the app itself and has not been verified.</p>
        </div>
        <ConsentForm scopes={choices} />
      </div>
    </main>
  );
}
