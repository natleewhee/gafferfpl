import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a1120",
};

/* "Data desk" (Dec 2026): Space Grotesk for reading, headings and scores, and a mono for numbers,
 * labels and tabular data.
 *
 * The files are in the repo (src/app/fonts, both under the SIL Open Font License) because
 * next/font/google downloads them on every build, and a failed download fails the build. The -ext files hold
 * accented letters past basic Latin (Šeško); a browser only fetches one when
 * the page shows such a letter. globals.css lists the -ext family first, or the plain family's
 * fallback font would take those letters. */
const ui = localFont({
  src: "./fonts/space-grotesk-latin.woff2",
  weight: "400 700",
  variable: "--font-ui-latin",
});
const uiExt = localFont({
  src: "./fonts/space-grotesk-latin-ext.woff2",
  weight: "400 700",
  variable: "--font-ui-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
});
const data = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "400 700",
  variable: "--font-data-latin",
});
const dataExt = localFont({
  src: "./fonts/jetbrains-mono-latin-ext.woff2",
  weight: "400 700",
  variable: "--font-data-ext",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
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
      className={`${ui.variable} ${uiExt.variable} ${data.variable} ${dataExt.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
