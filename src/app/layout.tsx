import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a1120",
};

/* "Data desk" (Dec 2026): Space Grotesk for reading, headings and scores, and a mono for numbers,
 * labels and tabular data. Both CSS variables the components use stay: --font-ui and
 * --font-display-face are the same family now. */
const ui = Space_Grotesk({
  variable: "--font-ui",
  subsets: ["latin"],
});

const display = Space_Grotesk({
  variable: "--font-display-face",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const data = JetBrains_Mono({
  variable: "--font-data",
  subsets: ["latin"],
});

const DESCRIPTION = "Your FPL captain pick, transfer plans and live rank, on your phone. Type your team ID and go.";

/* Absolute URLs for the share card (opengraph-image.tsx). On Vercel production that is the fixed
 * production domain; on previews the preview's own address; locally, localhost. */
const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL && process.env.VERCEL_ENV === "production"
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "GafferFPL",
  description: DESCRIPTION,
  appleWebApp: { capable: true, title: "GafferFPL", statusBarStyle: "black" },
  openGraph: { type: "website", siteName: "GafferFPL", title: "GafferFPL", description: DESCRIPTION, url: "/" },
  twitter: { card: "summary_large_image", title: "GafferFPL", description: DESCRIPTION },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="dark"
      className={`${ui.variable} ${display.variable} ${data.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
