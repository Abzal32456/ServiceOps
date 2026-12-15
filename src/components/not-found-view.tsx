import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ru } from "@/i18n/ru";

export function NotFoundView() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <p className="text-muted-foreground font-mono text-sm">404</p>
      <h1 className="text-xl font-semibold">{ru.states.notFoundTitle}</h1>
      <p className="text-muted-foreground">{ru.states.notFound}</p>
      <Link href="/" className={buttonVariants()}>
        {ru.states.home}
      </Link>
    </div>
  );
}
