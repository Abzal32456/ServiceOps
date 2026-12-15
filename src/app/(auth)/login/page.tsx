import Link from "next/link";
import { EntityForm } from "@/components/forms/entity-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ru } from "@/i18n/ru";
import { isSignupEnabled } from "@/platform/env";
import { safeNextPath } from "@/platform/redirect";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Where to go after signing in (e.g. the page behind a scanned QR code). Only in-app paths are accepted.
  const next = safeNextPath((await searchParams)["next"]);
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{ru.auth.loginTitle}</CardTitle>
        <CardDescription>{ru.auth.loginSubtitle}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <EntityForm
          redirectTo={next}
          endpoint="/api/auth/login"
          submitLabel={ru.auth.loginSubmit}
          fields={[
            { name: "email", label: ru.auth.email, type: "email", autoComplete: "email" },
            { name: "password", label: ru.auth.password, type: "password", autoComplete: "current-password" },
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
  );
}
