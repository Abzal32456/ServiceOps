// Smoke test of a RUNNING deployment through its public HTTP interface: the whole core loop.
//   node scripts/smoke.mjs https://your-app.example.com
// Needs the demo accounts (pnpm db:seed:demo) and their shared password:
//   SMOKE_PASSWORD (required)   SMOKE_DISPATCHER (default dispatcher@sever-klimat.test)   SMOKE_TECHNICIAN (default technician@sever-klimat.test)
// Creates one customer, location and work order named "Smoke test <time>" in the demo organization. Prints one line per step
// and exits 1 at the first failure. No dependencies: Node's fetch only.

const base = (process.argv[2] ?? "").replace(/\/+$/, "");
const password = process.env.SMOKE_PASSWORD;
if (!base || !password) {
  console.error("Usage: SMOKE_PASSWORD=... node scripts/smoke.mjs <base url>");
  process.exit(1);
}
const dispatcherEmail = process.env.SMOKE_DISPATCHER ?? "dispatcher@sever-klimat.test";
const technicianEmail = process.env.SMOKE_TECHNICIAN ?? "technician@sever-klimat.test";
const origin = new URL(base).origin;

// A 1 x 1 JPEG: enough for the server's check of the file's first bytes and for a browser to draw.
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

function step(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) process.exit(1);
}

async function login(email) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json().catch(() => ({}));
  const setCookies = response.headers.getSetCookie?.() ?? [];
  const cookie = setCookies.map((c) => c.split(";")[0]).join("; ");
  step(`login ${email}`, response.status === 200 && cookie !== "", `status ${response.status}`);
  const attributes = (setCookies[0] ?? "").toLowerCase();
  const secureOk = !base.startsWith("https://") || attributes.includes("; secure");
  step(
    "the session cookie is HttpOnly, SameSite=Lax and (on https) Secure",
    attributes.includes("httponly") && attributes.includes("samesite=lax") && secureOk,
  );
  return { cookie, userId: body.user.id };
}

const call = async (session, method, path, body) => {
  const headers = { cookie: session.cookie, origin };
  if (body !== undefined && !(body instanceof FormData)) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // an HTML page
  }
  return { status: response.status, json, text, headers: response.headers };
};

const health = await fetch(`${base}/api/health`);
step("health", health.status === 200, `status ${health.status}`);
const home = await fetch(`${base}/login`);
const csp = home.headers.get("content-security-policy") ?? "";
step(
  "pages carry a CSP without unsafe-inline scripts",
  csp.includes("frame-ancestors 'none'") && !/script-src[^;]*unsafe-inline/.test(csp),
);
const signup = await fetch(`${base}/signup`);
step("self-service sign-up is closed", signup.status === 404, `status ${signup.status}`);

const technician = await login(technicianEmail);
const dispatcher = await login(dispatcherEmail);
const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");

const customer = await call(dispatcher, "POST", "/api/customers", { name: `Smoke test ${stamp}` });
step("create customer", customer.status === 201, `status ${customer.status}`);
const location = await call(dispatcher, "POST", "/api/locations", {
  customerId: customer.json.id,
  name: "Smoke location",
  address: "Smoke street 1",
});
step("create location", location.status === 201, `status ${location.status}`);
const order = await call(dispatcher, "POST", "/api/work-orders", {
  locationId: location.json.id,
  title: `Smoke test ${stamp}`,
});
step("create work order", order.status === 201, `status ${order.status}`);
const orderId = order.json.id;
const assigned = await call(dispatcher, "POST", `/api/work-orders/${orderId}/assign`, {
  assigneeId: technician.userId,
});
step("assign technician", assigned.status === 200, `status ${assigned.status}`);
const started = await call(technician, "POST", `/api/work-orders/${orderId}/start`, {});
step("technician starts", started.status === 200, `status ${started.status}`);

const form = new FormData();
form.append("file", new Blob([JPEG], { type: "image/jpeg" }), "photo.jpg");
const photo = await call(technician, "POST", `/api/work-orders/${orderId}/photos`, form);
step("upload a photo", photo.status === 201, `status ${photo.status}`);
const fake = new FormData();
fake.append("file", new Blob(["plain text"], { type: "image/jpeg" }), "fake.jpg");
step(
  "a text file called .jpg is refused",
  (await call(technician, "POST", `/api/work-orders/${orderId}/photos`, fake)).status === 415,
);
const own = await call(technician, "GET", `/api/work-orders/${orderId}/photos/${photo.json.id}`);
step("technician reads the photo", own.status === 200 && own.headers.get("x-content-type-options") === "nosniff");

const done = await call(technician, "POST", `/api/work-orders/${orderId}/complete`, {
  summary: "Smoke test: work done",
});
step("technician completes", done.status === 200, `status ${done.status}`);

const page = await call(dispatcher, "GET", `/work-orders/${orderId}`);
const token = /\/r\/([A-Za-z0-9_-]{43})/.exec(page.text)?.[1];
step("the dispatcher sees the report link", page.status === 200 && Boolean(token));
const report = await fetch(`${base}/r/${token}`);
const reportHtml = await report.text();
step("the public report opens without signing in", report.status === 200 && reportHtml.includes(`Smoke test ${stamp}`));
const publicPhoto = await fetch(`${base}/r/${token}/photos/${photo.json.id}`);
step(
  "the public report serves the photo",
  publicPhoto.status === 200 && publicPhoto.headers.get("content-type") === "image/jpeg",
);
const bogus = await fetch(`${base}/r/${"A".repeat(43)}/photos/${photo.json.id}`);
step("a wrong link gets a bare 404", bogus.status === 404);

console.log("\nAll steps passed.");
