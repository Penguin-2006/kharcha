import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { getUser } from "@/lib/auth";

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const connecting = typeof params.sig === "string";
  if (!connecting && (await getUser())) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <AuthForm connecting={connecting} />
    </main>
  );
}
