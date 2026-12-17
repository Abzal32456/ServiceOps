import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db";
import { createOrg } from "./helpers";
import { type DevServer, startDevServer } from "./dev-server";

// The import over HTTP on a real server: the raw file as the body, the answers and status codes, the Origin check,
// the size limit, the template download and the ban on writing in the demo.
let server: DevServer | undefined;
afterEach(() => server?.stop());

async function signIn(base: string) {
  const org = await createOrg("Import");
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ email: org.email, password: org.password }),
  });
  expect(response.status).toBe(200);
  return (response.headers.getSetCookie() ?? []).map((c) => c.split(";")[0]).join("; ");
}

const FILE = "Название;Телефон\r\nТОО Север;+7 700 000 00 00\r\nИП Юг;\r\n";
const post = (base: string, cookie: string, path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/imports/${path}`, { method: "POST", headers: { cookie, origin: base, ...headers }, body });

describe("import over HTTP", () => {
  it("checks, then commits; refuses without a session, with a foreign Origin, an oversized file and nonsense", async () => {
    server = await startDevServer(".next-test-import");
    const { base } = server;
    const cookie = await signIn(base);

    expect((await post(base, "", "customers?mode=check", FILE)).status).toBe(401);
    expect((await post(base, cookie, "customers?mode=check", FILE, { origin: "https://evil.example" })).status).toBe(
      403,
    );
    expect((await fetch(`${base}/api/imports/customers/template`)).status).toBe(401);

    const template = await fetch(`${base}/api/imports/customers/template`, { headers: { cookie } });
    expect(template.status).toBe(200);
    expect(template.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(template.headers.get("content-disposition")).toContain('filename="import-customers.csv"');
    const bytes = new Uint8Array(await template.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the BOM Excel needs

    const checked = await post(base, cookie, "customers?mode=check", FILE);
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({ committed: false, rows: 2, created: 2, errorCount: 0 });
    expect(await db.customer.count()).toBe(0);

    const committed = await post(base, cookie, "customers?mode=commit", FILE);
    expect(committed.status).toBe(200);
    expect(await committed.json()).toMatchObject({ committed: true, created: 2 });
    expect(await db.customer.count()).toBe(2);
    expect(await db.auditLog.count({ where: { entityType: "import" } })).toBe(1);

    // The same file again: everything is a duplicate, so there is nothing to commit.
    const again = await post(base, cookie, "customers?mode=commit", FILE);
    expect(again.status).toBe(422);
    expect((await again.json()).error.code).toBe("import_nothing_to_create");

    const big = await post(base, cookie, "customers?mode=check", new Uint8Array(1024 * 1024 + 1));
    expect(big.status).toBe(413);
    expect((await big.json()).error.code).toBe("import_file_too_large");
    expect((await post(base, cookie, "users?mode=check", FILE)).status).toBe(400);
    expect((await post(base, cookie, "customers?mode=maybe", FILE)).status).toBe(400);
    const wrong = await post(base, cookie, "customers?mode=check", "Цвет;Размер\r\nA;b\r\n");
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({
      error: { code: "import_unknown_columns", fields: { columns: ["Цвет", "Размер"] } },
    });
  }, 240_000);

  it("on a DEMO_MODE deployment a check works and a commit is 403 demo_restricted", async () => {
    server = await startDevServer(".next-test-import-demo", { DEMO_MODE: "true", DEMO_PASSWORD: "public-demo-pass-1" });
    const { base } = server;
    const cookie = await signIn(base);
    const checked = await post(base, cookie, "customers?mode=check", FILE);
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({ committed: false, created: 2 });
    const committed = await post(base, cookie, "customers?mode=commit", FILE);
    expect(committed.status).toBe(403);
    expect((await committed.json()).error.code).toBe("demo_restricted");
    expect(await db.customer.count()).toBe(0);
  }, 240_000);
});
