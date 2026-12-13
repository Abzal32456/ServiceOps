import Link from "next/link";
import { EntityForm } from "@/components/forms/entity-form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ru } from "@/i18n/ru";

export default function LoginPage() {
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{ru.auth.loginTitle}</CardTitle>
        <CardDescription>{ru.auth.loginSubtitle}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <EntityForm
          redirectTo="/dashboard"
          endpoint="/api/auth/login"
          submitLabel={ru.auth.loginSubmit}
          fields={[
            { name: "email", label: ru.auth.email, type: "email", autoComplete: "email" },
            { name: "password", label: ru.auth.password, type: "password", autoComplete: "current-password" },
          ]}
        />
        <p className="text-muted-foreground text-sm">
          {ru.auth.noAccount}{" "}
          <Link href="/signup" className="text-foreground underline underline-offset-4">
            {ru.auth.signupTitle}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
