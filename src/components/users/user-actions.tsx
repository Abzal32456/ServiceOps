"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TemporaryPassword } from "@/components/users/temporary-password";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage, ru } from "@/i18n/ru";
import { postJson, type ApiError } from "@/lib/api";

type Role = "admin" | "dispatcher" | "technician";

function describe(error: ApiError): string {
  // A refusal because of started work lists the work order numbers.
  const numbers = error.fields?.["workOrders"];
  return numbers?.length ? `${errorMessage(error.code)}: ${numbers.join(", ")}` : errorMessage(error.code);
}

/**
 * What an admin can do with another account: change the role, switch it off or on, reset the password (the new
 * temporary password is shown once, here). Not rendered at all in the demo.
 */
export function UserActions({
  userId,
  email,
  role,
  isActive,
  isSelf,
}: {
  userId: string;
  email: string;
  role: Role;
  isActive: boolean;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [newRole, setNewRole] = useState<Role>(role);

  async function run(name: string, endpoint: string, body?: unknown, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    setPending(name);
    setError(null);
    const result = await postJson<{ temporaryPassword?: string }>(`/api/users/${userId}/${endpoint}`, body);
    setPending(null);
    if (!result.ok) {
      setError(describe(result.error));
      return;
    }
    setPassword(result.data.temporaryPassword ?? null);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="role" className="text-sm font-medium">
          {ru.users.roleAction}
        </label>
        <div className="flex gap-2">
          <NativeSelect id="role" value={newRole} onChange={(event) => setNewRole(event.target.value as Role)}>
            {(["technician", "dispatcher", "admin"] as const).map((value) => (
              <option key={value} value={value}>
                {ru.roles[value]}
              </option>
            ))}
          </NativeSelect>
          <Button
            type="button"
            variant="outline"
            disabled={pending !== null || newRole === role}
            onClick={() => run("role", "role", { role: newRole })}
          >
            {pending === "role" ? ru.auth.submitting : ru.users.roleSubmit}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {isActive ? (
          isSelf ? null : (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending !== null}
              onClick={() => run("deactivate", "deactivate", undefined, ru.users.deactivateConfirm)}
            >
              {ru.users.deactivate}
            </Button>
          )
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending !== null}
            onClick={() => run("reactivate", "reactivate")}
          >
            {ru.users.reactivate}
          </Button>
        )}
        {isSelf ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending !== null}
            onClick={() => run("reset", "reset-password", undefined, ru.users.resetConfirm)}
          >
            {ru.users.resetPassword}
          </Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      {password ? <TemporaryPassword email={email} password={password} /> : null}
    </div>
  );
}
