import { redirect } from "next/navigation";
import { getAuthContext } from "@/platform/session-cookie";

export default async function HomePage() {
  redirect((await getAuthContext()) ? "/dashboard" : "/login");
}
