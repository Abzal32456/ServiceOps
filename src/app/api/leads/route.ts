import { NextResponse } from "next/server";
import { createLead } from "@/modules/leads";
import { clientIp } from "@/platform/client-ip";
import { clientIpHeader, isProxyTrusted } from "@/platform/env";
import { ValidationError } from "@/platform/errors";
import { apiRoute } from "@/platform/http";

// The public pilot request form: no session, no cookies. The Origin check of apiRoute keeps other sites from posting
// for visitors; the honeypot, the per-address limit and the cap on rows are in the service.
const MAX_BODY_CHARS = 16_384;

export const POST = apiRoute(async (request) => {
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) throw new ValidationError({ _body: ["too_long"] });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new ValidationError({ _body: ["invalid_json"] });
  }
  // A bot that filled the honeypot gets exactly this answer too; nothing is stored for it.
  await createLead(body, { clientIp: clientIp(request.headers, isProxyTrusted(), clientIpHeader()) });
  return NextResponse.json({ ok: true }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
