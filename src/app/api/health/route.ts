import { NextResponse } from "next/server";
import { db } from "@/platform/db";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok", db: "up" });
  } catch (error) {
    console.error("Health check failed", error);
    return NextResponse.json({ status: "error", db: "down" }, { status: 503 });
  }
}
