import type { Metadata } from "next";
import Link from "next/link";
import { ContactLinks } from "@/components/landing/landing-page";
import { privacy } from "@/i18n/landing";
import { getLandingContacts } from "@/platform/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: privacy.metaTitle,
  description: privacy.metaDescription,
  alternates: { canonical: "/privacy" },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    title: privacy.metaTitle,
    description: privacy.metaDescription,
    images: [{ url: "/landing/og.jpg", width: 1200, height: 630 }],
  },
};

export default function PrivacyPage() {
  const contacts = getLandingContacts();
  const hasContacts = Boolean(contacts.whatsapp || contacts.telegram || contacts.email);
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-8">
      <div>
        <Link href="/" className="text-muted-foreground text-sm underline underline-offset-4">
          {privacy.back}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{privacy.title}</h1>
      </div>
      {privacy.sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-2">
          <h2 className="text-lg font-medium">{section.title}</h2>
          {section.items.map((item) => (
            <p key={item}>{item}</p>
          ))}
        </section>
      ))}
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">{privacy.contactsTitle}</h2>
        {hasContacts ? <ContactLinks contacts={contacts} /> : <p>{privacy.noContacts}</p>}
      </section>
    </main>
  );
}
