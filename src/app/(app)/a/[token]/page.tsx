import { redirect } from "next/navigation";
import { getAssetByQrToken } from "@/modules/assets";
import { orNotFound } from "@/platform/pages";
import { requireAuthPage } from "@/platform/session-cookie";

/**
 * Target of the QR sticker. A signed-out visitor is sent to login first (and returned here), before any
 * lookup, so the page reveals nothing about whether a token exists. A token that is unknown or belongs
 * to another organization is the same plain 404.
 */
export default async function QrPage({ params }: { params: Promise<{ token: string }> }) {
  const auth = await requireAuthPage();
  const { token } = await params;
  const asset = await orNotFound(getAssetByQrToken(auth, token));
  redirect(`/assets/${asset.id}`);
}
