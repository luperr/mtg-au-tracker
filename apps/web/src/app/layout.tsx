import type { Metadata } from "next";
import { Bitcount_Prop_Double } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";
import { ThemeToggle } from "./ThemeToggle";
import { DragDropSearch } from "./DragDropSearch";
import { WantListProvider } from "./WantListContext";
import { AffiliateProvider } from "./AffiliateContext";
import { WantListBadge } from "./WantListBadge";
import { HeaderSearch } from "./HeaderSearch";
import { BuyMeACoffee } from "./BuyMeACoffee";
import { NavMenu } from "./NavMenu";
import { INFO_PAGES, LEGAL_PAGES } from "@/lib/nav";
import { SITE_URL, THEME_ATTRIBUTE, THEME_STORAGE_KEY } from "@/lib/config";
import { Analytics } from "./Analytics";
import { getAffiliateConfig } from "@/lib/affiliate";

const bitcount = Bitcount_Prop_Double({ subsets: ["latin"], weight: ["400"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Scrymarket",
  description: "Compare Australian MTG card prices across stores and eBay",
  icons: {
    icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🃏</text></svg>",
  },
  openGraph: {
    title: "Scrymarket",
    description: "Compare Australian MTG card prices across stores and eBay",
    url: SITE_URL,
    siteName: "Scrymarket",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Scrymarket",
    description: "Compare Australian MTG card prices across stores and eBay",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Read on the server so the campaign id stays runtime config (see @/lib/affiliate).
  const affiliate = getAffiliateConfig();

  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{if(localStorage.getItem('${THEME_STORAGE_KEY}')==='light')document.documentElement.setAttribute('${THEME_ATTRIBUTE}','light')}catch(e){}})()` }} />
      </head>
      <Analytics />
      <body className="min-h-screen bg-bg text-cream antialiased flex flex-col">
        <AffiliateProvider campaignId={affiliate.campaignId} rotationId={affiliate.rotationId}>
          <WantListProvider>
            <DragDropSearch />
            <header className="border-b border-subtle px-4 py-3 header-gradient">
              <div className="mx-auto max-w-5xl w-full flex items-center gap-2 sm:gap-4">
                {/* Left: menu (phones only) + logo + beta badge */}
                <div className="flex items-center gap-2 shrink-0">
                  <NavMenu extra={<BuyMeACoffee />} />
                  {/* Desktop: SCRYMARKET + beta beside */}
                  <div className="hidden sm:flex items-center gap-2">
                    <a href="/" className={`${bitcount.className} text-2xl logo-gradient`}>
                      SCRYMARKET
                    </a>
                    <span className="text-[10px] font-bold tracking-widest px-1.5 py-0.5 bg-price text-bg uppercase rounded">
                      beta
                    </span>
                  </div>
                  {/* Mobile: SM with beta overlapping slightly below */}
                  <div className="sm:hidden inline-flex flex-col items-center leading-none">
                    <a href="/" className={`${bitcount.className} text-2xl logo-gradient`}>
                      SM
                    </a>
                    <span className="text-[9px] font-bold px-1.5 py-px bg-price text-bg uppercase rounded -mt-1" style={{ fontFamily: "sans-serif", letterSpacing: "0.1em" }}>
                      beta
                    </span>
                  </div>
                </div>
                {/* Centre: search (hidden on landing page via client component) */}
                <div className="min-w-0 flex-1 flex justify-center">
                  <Suspense fallback={<div className="flex-1" />}>
                    <HeaderSearch />
                  </Suspense>
                </div>
                {/* Right: controls */}
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <a href="/sets" aria-label="Browse Sets" className="inline-flex h-11 items-center justify-center sm:h-auto rounded-lg border border-subtle bg-muted px-2.5 py-1.5 text-xs font-medium text-cream-dim transition-colors hover:border-accent-border hover:text-cream">
                    <span className="sm:hidden">Sets</span>
                    <span className="hidden sm:inline">Browse Sets</span>
                  </a>
                  <WantListBadge />
                  <ThemeToggle />
                </div>
              </div>
            </header>
            {/* Phones: main is at least a full screen tall, so the footer starts below the fold.
                It holds the affiliate disclosure and legal links, which stay on every page; the
                menu already carries everything else. svh, so it stays hidden with the browser bars out. */}
            <main className="mx-auto max-w-5xl w-full px-4 py-4 sm:py-6 flex-1 min-h-[100svh] sm:min-h-0">{children}</main>
            <footer className="border-t border-subtle px-4 py-2 text-cream-dim">
              {/* Phones: one row of © + legal links (coffee and the page links live in the menu). */}
              <div className="mx-auto max-w-5xl flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-xs">
                <div className="hidden sm:block"><BuyMeACoffee /></div>
                <p className="text-cream-dim/60">© {new Date().getFullYear()} Scrymarket</p>
                <nav className="flex flex-wrap gap-x-3 gap-y-1">
                  {INFO_PAGES.map(({ href, label, shortLabel }) => (
                    <a key={href} href={href} className="hidden sm:inline hover:text-accent transition-colors">{shortLabel ?? label}</a>
                  ))}
                  {LEGAL_PAGES.map(({ href, label }) => (
                    <a key={href} href={href} className="py-2 sm:py-0 hover:text-accent transition-colors">{label}</a>
                  ))}
                </nav>
              </div>
              <p className="mx-auto max-w-5xl mt-1 text-xs text-cream-dim/60">
                <a href="/disclaimer#affiliate-links" className="hover:text-accent transition-colors">Scrymarket contains eBay affiliate links which may earn Scrymarket a commission.</a>
              </p>
            </footer>
          </WantListProvider>
        </AffiliateProvider>
      </body>
    </html>
  );
}
