import { demoText } from "@/i18n/demo";

/** Demo mode only: the whole scenario in four lines, so that nobody needs a manual. A server component, no client code. */
export function DemoTour() {
  return (
    <section aria-labelledby="demo-tour-title" className="rounded-lg border border-dashed p-3 text-sm">
      <h2 id="demo-tour-title" className="font-medium">
        {demoText.tourTitle}
      </h2>
      <ol className="mt-1 list-decimal pl-5">
        {demoText.tourSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </section>
  );
}
