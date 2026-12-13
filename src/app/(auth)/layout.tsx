import { redirect } from "next/navigation";
import { getAuthContext } from "@/platform/session-cookie";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getAuthContext()) redirect("/dashboard");
  return <main className="flex min-h-dvh items-center justify-center p-4">{children}</main>;
}
