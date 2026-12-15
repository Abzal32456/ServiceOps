"use client";

import { ErrorView } from "@/components/error-view";

// Replaces the root layout when it fails itself, so it brings its own <html> and <body>.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ru">
      <body>
        <ErrorView digest={error.digest} reset={reset} />
      </body>
    </html>
  );
}
