import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LandingPage } from "@/components/landing/landing-page";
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

export default async function HomePage() {
  // Somebody who is signed in goes straight to their own start page, as before.
  if (await getAuthContext()) redirect("/dashboard");
  return <LandingPage contacts={getLandingContacts()} />;
}
