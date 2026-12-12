import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";
import { getCardSlugsForSitemap } from "@/lib/db";
import { CACHE_REVALIDATE_HOUR, SITE_URL } from "@/lib/config";
import { ttlCached } from "@/lib/utils";

const BASE_URL = SITE_URL;

const staticRoutes: MetadataRoute.Sitemap = [
  { url: BASE_URL, lastModified: new Date(), changeFrequency: "daily", priority: 1 },
  { url: `${BASE_URL}/about`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.5 },
  { url: `${BASE_URL}/faq`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.5 },
  { url: `${BASE_URL}/contact`, lastModified: new Date(), changeFrequency: "monthly", priority: 0.4 },
  { url: `${BASE_URL}/disclaimer`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
  { url: `${BASE_URL}/privacy`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
  { url: `${BASE_URL}/terms`, lastModified: new Date(), changeFrequency: "yearly", priority: 0.3 },
];

// Every card's slug, held for an hour: crawlers fetch the sitemap often, and its
// card rows only change once a night (the scrape and the Scryfall import).
const cardSlugs = ttlCached(getCardSlugsForSitemap, CACHE_REVALIDATE_HOUR * 1000);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const cards = await cardSlugs();
  const cardUrls: MetadataRoute.Sitemap = cards.map((c) => ({
    url: `${BASE_URL}/cards/${c.slug}`,
    lastModified: c.updated_at,
    changeFrequency: "daily",
    priority: 0.8,
  }));
  return [...staticRoutes, ...cardUrls];
}
