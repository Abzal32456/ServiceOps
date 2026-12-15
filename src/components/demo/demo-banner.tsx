import { demoText } from "@/i18n/demo";

/** A server component, rendered only in demo mode (layouts check getDemoLogin()). */
export function DemoBanner() {
  return (
    <div role="note" className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-center text-xs">
      <strong>{demoText.bannerTitle}</strong> {demoText.banner}
    </div>
  );
}
