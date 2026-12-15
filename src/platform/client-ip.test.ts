import { describe, expect, it } from "vitest";
import { clientIp } from "./client-ip";

const headers = (value?: string) => new Headers(value === undefined ? {} : { "x-forwarded-for": value });

describe("clientIp", () => {
  it("ignores every header unless the proxy is trusted", () => {
    expect(clientIp(headers("203.0.113.7"), false)).toBeNull();
  });

  it("takes the last entry, the one the trusted proxy appended, never one the client wrote", () => {
    expect(clientIp(headers("203.0.113.7"), true)).toBe("203.0.113.7");
    expect(clientIp(headers("1.2.3.4, 203.0.113.7"), true)).toBe("203.0.113.7"); // 1.2.3.4 is forged
    expect(clientIp(headers("  1.2.3.4 ,  10.0.0.1 , 203.0.113.7 "), true)).toBe("203.0.113.7");
    expect(clientIp(headers("2001:DB8::1"), true)).toBe("2001:db8::1");
  });

  it("is null when there is no usable address", () => {
    expect(clientIp(headers(), true)).toBeNull();
    expect(clientIp(headers(""), true)).toBeNull();
    expect(clientIp(headers("not an address"), true)).toBeNull();
    expect(clientIp(headers("1.2.3.4, <script>"), true)).toBeNull();
  });

  it("reads another header as one single address (Fly-Client-IP) and ignores X-Forwarded-For then", () => {
    const h = new Headers({ "fly-client-ip": "203.0.113.9", "x-forwarded-for": "1.1.1.1, 66.241.124.5" });
    expect(clientIp(h, true, "fly-client-ip")).toBe("203.0.113.9");
    expect(clientIp(h, true)).toBe("66.241.124.5");
    expect(clientIp(h, false, "fly-client-ip")).toBeNull();
    expect(clientIp(new Headers({ "fly-client-ip": "1.2.3.4, 5.6.7.8" }), true, "fly-client-ip")).toBeNull();
    expect(clientIp(new Headers(), true, "fly-client-ip")).toBeNull();
  });
});
