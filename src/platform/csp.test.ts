import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "./csp";

const directive = (csp: string, name: string) => csp.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";

describe("buildCsp", () => {
  const production = buildCsp("abc123", false);

  it("lets only our own scripts and the request's nonce run, with no inline or eval in production", () => {
    const scripts = directive(production, "script-src");
    expect(scripts).toContain("'self'");
    expect(scripts).toContain("'nonce-abc123'");
    expect(scripts).not.toContain("unsafe-inline");
    expect(scripts).not.toContain("unsafe-eval");
    expect(scripts).not.toMatch(/https?:|\*/);
  });

  it("forbids framing, plugins, a changed base URL and foreign form targets", () => {
    expect(production).toContain("frame-ancestors 'none'");
    expect(production).toContain("object-src 'none'");
    expect(production).toContain("base-uri 'self'");
    expect(production).toContain("form-action 'self'");
    expect(directive(production, "default-src")).toBe("default-src 'self'");
  });

  it("allows what the app really uses: blob previews of photos and its own API", () => {
    expect(directive(production, "img-src")).toContain("blob:");
    expect(directive(production, "connect-src")).toBe("connect-src 'self'");
  });

  it("development adds eval and websockets (hot reload) and nothing else changes", () => {
    const dev = buildCsp("abc123", true);
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(dev, "connect-src")).toContain("ws:");
    expect(dev.replace(" 'unsafe-eval'", "").replace(" ws: wss:", "")).toBe(production);
  });
});

describe("newNonce", () => {
  it("is different every time and long enough", () => {
    const a = newNonce();
    expect(a).not.toBe(newNonce());
    expect(a.length).toBeGreaterThanOrEqual(22);
    expect(a).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });
});
