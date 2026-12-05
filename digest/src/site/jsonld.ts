import type { NewsArticle, NewsMediaOrganization, WebSite, WithContext } from "schema-dts";
import { baseUrl, type SiteConfig } from "./config.ts";

const AI_GENERATED = "https://schema.org/TrainedAlgorithmicMediaDigitalSource";

export const jsonLdBody = (data: object): string => JSON.stringify(data).replaceAll("<", "\\u003c");

export const jsonLdScript = (data: object): string => `<script type="application/ld+json">${jsonLdBody(data)}</script>`;

function publisher(cfg: SiteConfig): NewsMediaOrganization {
  const root = baseUrl(cfg);
  return {
    "@type": "NewsMediaOrganization",
    name: cfg.digestName,
    ...(root ? { url: root, publishingPrinciples: `${root}/sources` } : {}),
  };
}

export function issueJsonLd(
  cfg: SiteConfig,
  issue: { date: string; preheader: string; firstPublished: string | null; lastPublished: string | null },
): WithContext<NewsArticle> {
  const root = baseUrl(cfg);
  return {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: `${cfg.digestName} – ${issue.date}`,
    description: issue.preheader,
    ...(issue.firstPublished ? { datePublished: issue.firstPublished } : {}),
    ...(issue.lastPublished && issue.lastPublished !== issue.firstPublished
      ? { dateModified: issue.lastPublished }
      : {}),
    inLanguage: "en",
    digitalSourceType: AI_GENERATED,
    ...(root ? { url: `${root}/issues/${issue.date}` } : {}),
    isAccessibleForFree: true,
    publisher: publisher(cfg),
  };
}

export function siteJsonLd(cfg: SiteConfig): WithContext<WebSite> {
  const root = baseUrl(cfg);
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: cfg.digestName,
    ...(root ? { url: root } : {}),
    publisher: publisher(cfg),
  };
}
