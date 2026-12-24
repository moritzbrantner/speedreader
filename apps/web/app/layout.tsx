import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

const title = "Speedreader: read text, PDFs and web pages faster";
const description =
  "Shows a text a few words at a time in one place, at the speed you choose. Works with pasted text, PDFs and web pages.";

export const metadata: Metadata = {
  metadataBase: new URL("https://moritzbrantner.github.io"),
  title,
  description,
  openGraph: { title, description, siteName: "Speedreader", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
