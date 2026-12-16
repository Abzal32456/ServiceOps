import type { Metadata } from "next";
import "./globals.css";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";

// Cyrillic subset is required: the UI is in Russian.
const geist = Geist({ subsets: ["latin", "cyrillic"], variable: "--font-sans" });

/** The public address, so that the Open Graph image gets an absolute URL; absent or malformed APP_URL means no base. */
function metadataBase(): URL | undefined {
  try {
    return process.env["APP_URL"] ? new URL(process.env["APP_URL"]) : undefined;
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  title: "ServiceOps",
  metadataBase: metadataBase(),
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" className={cn("font-sans", geist.variable)}>
      <body>{children}</body>
    </html>
  );
}
