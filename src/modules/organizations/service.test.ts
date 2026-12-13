import { describe, expect, it } from "vitest";
import { createOrg } from "../../../tests/helpers";
import { ForbiddenError } from "@/platform/errors";
import { getCurrentOrganization } from "./service";

describe("getCurrentOrganization", () => {
  it("returns only the caller's own organization (tenant isolation)", async () => {
    const a = await createOrg("Alpha");
    const b = await createOrg("Beta");

    const orgA = await getCurrentOrganization(a.auth);
    const orgB = await getCurrentOrganization(b.auth);

    expect(orgA.id).toBe(a.auth.organizationId);
    expect(orgB.id).toBe(b.auth.organizationId);
    expect(orgA.id).not.toBe(orgB.id);
    expect(orgA.name).toContain("Alpha");
  });

  it("allows every role to read its organization", async () => {
    const a = await createOrg("Alpha");
    for (const role of ["admin", "dispatcher", "technician"] as const) {
      await expect(getCurrentOrganization({ ...a.auth, role })).resolves.toBeTruthy();
    }
  });

  it("is forbidden for an unknown role", async () => {
    const a = await createOrg("Alpha");
    // @ts-expect-error simulating corrupted context
    await expect(getCurrentOrganization({ ...a.auth, role: "guest" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});
