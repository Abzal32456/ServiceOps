import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { LandingPage } from "@/components/landing/landing-page";
import { countLandingVisit, parseSrc } from "@/modules/leads";
import { landing } from "@/i18n/landing";
import { getLandingContacts } from "@/platform/env";
import { getAuthContext } from "@/platform/session-cookie";

// The contacts come from the environment of the running deployment, not from the build.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: landing.metaTitle,
  description: landing.metaDescription,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    siteName: landing.siteName,
    title: landing.metaTitle,
    description: landing.metaDescription,
    images: [{ url: "/landing/og.jpg", width: 1200, height: 630, alt: landing.siteName }],
  },
  twitter: {
    card: "summary_large_image",
    title: landing.metaTitle,
    description: landing.metaDescription,
    images: ["/landing/og.jpg"],
  },
};

export default async function HomePage({ searchParams }: { searchParams: Promise<{ src?: string | string[] }> }) {
  // Somebody who is signed in goes straight to their own start page, as before; that is not a visit to the landing page.
  if (await getAuthContext()) redirect("/dashboard");
  // ?src=<label> says which link the visitor came through (wa1, tg1, ...). The visit is counted anonymously (ADR 0009): a number
  // per day and label, no address, no user agent, no cookie; bots, link previews and prefetches are not counted.
  const { src } = await searchParams;
  await countLandingVisit(await headers(), src);
  return <LandingPage contacts={getLandingContacts()} src={parseSrc(src)} />;
}
