import Link from "next/link";
import { notFound } from "next/navigation";
import { EntityForm } from "@/components/forms/entity-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ru } from "@/i18n/ru";
import { isSignupEnabled } from "@/platform/env";

// Read at request time: the switch is an environment variable, not something to bake into the build.
export const dynamic = "force-dynamic";

export default function SignupPage() {
  if (!isSignupEnabled()) notFound();
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{ru.auth.signupTitle}</CardTitle>
        <CardDescription>{ru.auth.signupSubtitle}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <EntityForm
          redirectTo="/dashboard"
          endpoint="/api/auth/signup"
          submitLabel={ru.auth.signupSubmit}
          fields={[
            { name: "organizationName", label: ru.auth.organizationName, autoComplete: "organization" },
            { name: "name", label: ru.auth.name, autoComplete: "name" },
            { name: "email", label: ru.auth.email, type: "email", autoComplete: "email" },
            {
              name: "password",
              label: ru.auth.password,
              type: "password",
              autoComplete: "new-password",
              hint: ru.auth.passwordHint,
            },
          ]}
        />
        <p className="text-muted-foreground text-sm">
          {ru.auth.haveAccount}{" "}
          <Link href="/login" className="text-foreground underline underline-offset-4">
            {ru.auth.loginTitle}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
