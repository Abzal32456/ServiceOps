import Image from "next/image";
import Link from "next/link";
import { LeadForm } from "@/components/landing/lead-form";
import { buttonVariants } from "@/components/ui/button";
import { landing } from "@/i18n/landing";
import { cn } from "@/lib/utils";
import type { LandingContacts } from "@/platform/env";

/** The contact links; renders nothing at all when no contact is configured. */
export function ContactLinks({ contacts, className }: { contacts: LandingContacts; className?: string }) {
  const items = [
    contacts.whatsapp
      ? {
          key: "whatsapp",
          label: landing.contacts.whatsapp,
          href: `https://wa.me/${contacts.whatsapp}`,
          text: contacts.whatsappLabel,
        }
      : null,
    contacts.telegram
      ? {
          key: "telegram",
          label: landing.contacts.telegram,
          href: `https://t.me/${contacts.telegram}`,
          text: `@${contacts.telegram}`,
        }
      : null,
    contacts.email
      ? { key: "email", label: landing.contacts.email, href: `mailto:${contacts.email}`, text: contacts.email }
      : null,
  ].filter((item): item is NonNullable<typeof item> => item !== null);
  if (items.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-2", className)}>
      {items.map((item) => (
        <li key={item.key}>
          <span className="text-muted-foreground text-sm">{item.label}: </span>
          <a
            href={item.href}
            className="underline underline-offset-4"
            {...(item.key === "email" ? {} : { target: "_blank", rel: "noopener noreferrer" })}
          >
            {item.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The public landing page: a problem, what works, how it looks, the pilot, contacts and the request form. */
export function LandingPage({ contacts, src = null }: { contacts: LandingContacts; src?: string | null }) {
  const hasContacts = Boolean(contacts.whatsapp || contacts.telegram || contacts.email);
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4">
        <span className="text-lg font-semibold">{landing.siteName}</span>
        <nav aria-label="Основное меню" className="flex items-center gap-4 text-sm">
          <a href="#pilot" className="underline-offset-4 hover:underline">
            {landing.nav.pilot}
          </a>
          <Link href="/login" className="underline-offset-4 hover:underline">
            {landing.nav.login}
          </Link>
        </nav>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-14 px-4 pb-16">
        <section className="flex flex-col gap-4 pt-4 sm:pt-10">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">{landing.hero.title}</h1>
          <p className="text-muted-foreground max-w-2xl text-lg">{landing.hero.lead}</p>
          <p className="max-w-2xl">{landing.hero.problem}</p>
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Link href="/login" className={buttonVariants({ size: "lg" })}>
                {landing.hero.demo}
              </Link>
              <a href="#lead" className={buttonVariants({ size: "lg", variant: "outline" })}>
                {landing.hero.pilot}
              </a>
            </div>
            <p className="text-muted-foreground text-sm">{landing.hero.demoHint}</p>
          </div>
        </section>

        <section aria-labelledby="features" className="flex flex-col gap-4">
          <h2 id="features" className="text-2xl font-semibold">
            {landing.featuresTitle}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {landing.features.map((feature) => (
              <li key={feature.title} className="rounded-lg border p-4">
                <h3 className="font-medium">{feature.title}</h3>
                <p className="text-muted-foreground mt-1 text-sm">{feature.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="shots" className="flex flex-col gap-4">
          <h2 id="shots" className="text-2xl font-semibold">
            {landing.shotsTitle}
          </h2>
          <ul className="grid items-start gap-6 sm:grid-cols-[3fr_2fr_3fr]">
            {landing.shots.map((shot) => (
              <li key={shot.src} className="flex flex-col gap-2">
                <Image
                  src={shot.src}
                  width={shot.width}
                  height={shot.height}
                  alt={shot.alt}
                  unoptimized
                  style={{ maxWidth: shot.width }}
                  className="h-auto w-full rounded-lg border"
                />
                <span className="text-muted-foreground text-sm">{shot.caption}</span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-sm">{landing.shotsNote}</p>
        </section>

        <section aria-labelledby="limits" className="flex flex-col gap-2">
          <h2 id="limits" className="text-lg font-semibold">
            {landing.limitsTitle}
          </h2>
          <ul className="text-muted-foreground list-disc pl-5 text-sm">
            {landing.limits.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section
          id="pilot"
          aria-labelledby="pilot-title"
          className="flex scroll-mt-4 flex-col gap-4 rounded-xl border p-5"
        >
          <h2 id="pilot-title" className="text-2xl font-semibold">
            {landing.pilot.title}
          </h2>
          <p className="max-w-2xl">{landing.pilot.lead}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="font-medium">{landing.pilot.includedTitle}</h3>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {landing.pilot.included.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="font-medium">{landing.pilot.excludedTitle}</h3>
              <ul className="text-muted-foreground mt-1 list-disc pl-5 text-sm">
                {landing.pilot.excluded.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section id="lead" aria-labelledby="lead-title" className="grid scroll-mt-4 gap-8 sm:grid-cols-[2fr_3fr]">
          <div className="flex flex-col gap-3">
            <h2 id="lead-title" className="text-2xl font-semibold">
              {landing.form.title}
            </h2>
            <p className="text-muted-foreground">{landing.form.lead}</p>
            {hasContacts ? (
              <div className="flex flex-col gap-2">
                <h3 className="font-medium">{landing.contacts.title}</h3>
                <ContactLinks contacts={contacts} />
              </div>
            ) : null}
          </div>
          <LeadForm src={src} />
        </section>
      </main>

      <footer className="mx-auto flex max-w-5xl flex-wrap gap-4 px-4 pb-8 text-sm">
        <Link href="/privacy" className="text-muted-foreground underline underline-offset-4">
          {landing.footer.privacy}
        </Link>
        <Link href="/login" className="text-muted-foreground underline underline-offset-4">
          {landing.footer.demo}
        </Link>
      </footer>
    </div>
  );
}
