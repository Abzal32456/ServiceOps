import Link from "next/link";
import { EntityForm } from "@/components/forms/entity-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ru } from "@/i18n/ru";
import { DemoBanner } from "@/components/demo/demo-banner";
import { Button } from "@/components/ui/button";
import { DEMO_ACCOUNTS, demoText } from "@/i18n/demo";
import { getDemoLogin, isSignupEnabled } from "@/platform/env";
import { safeNextPath } from "@/platform/redirect";

// Reads the environment on every request (demo mode is a deployment setting, not a build-time one).
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Where to go after signing in (e.g. the page behind a scanned QR code). Only in-app paths are accepted.
  const params = await searchParams;
  const rawNext = params["next"];
  const next = safeNextPath(rawNext);
  const demo = getDemoLogin();
  const demoParam = params["demo"];
  const selected = demo ? DEMO_ACCOUNTS.find((account) => account.role === demoParam) : undefined;
  return (
    <>
      {demo ? (
        <div className="fixed inset-x-0 top-0">
          <DemoBanner />
        </div>
      ) : null}
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{ru.auth.loginTitle}</CardTitle>
          <CardDescription>{ru.auth.loginSubtitle}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {demo ? (
            // A plain GET form, no client code: the page is rendered again with the account's email and the public password as
            // the values of the login form's fields (so none of this exists in the scripts of a deployment without demo mode).
            // It signs nobody in: the person presses "Войти" in the real form, with its throttle and its session.
            <form
              action="/login"
              method="get"
              className="flex flex-col gap-2 rounded-lg border border-dashed p-3"
              data-demo-login
            >
              <p className="text-sm font-medium">{demoText.quickTitle}</p>
              {typeof rawNext === "string" ? <input type="hidden" name="next" value={next} /> : null}
              {DEMO_ACCOUNTS.map((account) => (
                <Button
                  key={account.role}
                  type="submit"
                  name="demo"
                  value={account.role}
                  variant={account.role === selected?.role ? "default" : "outline"}
                >
                  {demoText[account.role]}
                </Button>
              ))}
              <p className="text-muted-foreground text-xs" role="status">
                {selected ? demoText.filled : demoText.quickHint}
              </p>
            </form>
          ) : null}
          <EntityForm
            redirectTo={next}
            endpoint="/api/auth/login"
            submitLabel={ru.auth.loginSubmit}
            fields={[
              {
                name: "email",
                label: ru.auth.email,
                type: "email",
                autoComplete: "email",
                defaultValue: selected?.email,
              },
              {
                name: "password",
                label: ru.auth.password,
                type: "password",
                autoComplete: "current-password",
                defaultValue: selected && demo ? demo.password : undefined,
              },
            ]}
          />
          {isSignupEnabled() ? (
            <p className="text-muted-foreground text-sm">
              {ru.auth.noAccount}{" "}
              <Link href="/signup" className="text-foreground underline underline-offset-4">
                {ru.auth.signupTitle}
              </Link>
            </p>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
