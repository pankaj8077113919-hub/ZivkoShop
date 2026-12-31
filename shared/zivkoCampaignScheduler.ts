import type { CampaignDoc } from './contracts.ts';

/**
 * 20-day scheduled video/overlay ad campaigns managed by zivkoCampaignScheduler.
 * Strict server-side start/end enforcement prevents expired promos from showing.
 */
export const ZIVKO_CAMPAIGNS: CampaignDoc[] = [
  {
    id: 'camp-winter-audio-20d',
    title: 'Studio Acoustics — 20-Day Feature Showcase',
    titleHi: 'स्टूडियो एकॉस्टिक्स — 20 दिन की विशेष प्रस्तुति',
    subtitle: '40-hour wireless playback, metal hinges, and 3-day doorstep return',
    subtitleHi: '40 घंटे वायरलेस प्लेबैक, मेटल हिंज और 3-दिन आसान वापसी',
    sponsorLabel: 'Zivko Verified Vendor',
    ctaLabel: 'Explore Audio',
    ctaLabelHi: 'ऑडियो देखें',
    targetProductId: 'prod-acoustix-headphones',
    targetCategory: 'electronics',
    posterImage: '/src/assets/images/product_electronics_headphones_1797785086103.jpg',
    durationDays: 20,
    startsAt: '2026-12-10T00:00:00.000Z',
    endsAt: '2026-12-30T23:59:59.000Z',
    active: true,
    priority: 95,
    clickCount: 148,
    uniqueImpressionCount: 2840,
    badgeText: 'Ad',
  },
  {
    id: 'camp-kids-festive-20d',
    title: 'Crafted Cotton Kurta Sets for Kids',
    titleHi: 'बच्चों के लिए मुलायम कॉटन कुर्ता सेट',
    subtitle: 'Breathable embroidered weaves sized by age from 2Y to 10Y',
    subtitleHi: '2Y से 10Y तक उम्र के अनुसार सटीक साइज़ चार्ट उपलब्ध',
    sponsorLabel: 'Jaipur Loom House',
    ctaLabel: 'View Size Chart',
    ctaLabelHi: 'साइज़ चार्ट देखें',
    targetProductId: 'prod-kids-festive-kurta',
    targetCategory: 'kids',
    posterImage: '/src/assets/images/product_kids_apparel_set_1797785086203.jpg',
    durationDays: 20,
    startsAt: '2026-12-12T00:00:00.000Z',
    endsAt: '2027-01-01T23:59:59.000Z',
    active: true,
    priority: 88,
    clickCount: 94,
    uniqueImpressionCount: 1920,
    badgeText: 'Ad',
  },
];

export function getActiveCampaigns(campaigns: CampaignDoc[], serverNowIso: string): CampaignDoc[] {
  const nowMs = Date.parse(serverNowIso);
  return campaigns
    .filter((camp) => {
      if (!camp.active) return false;
      const startMs = Date.parse(camp.startsAt);
      const endMs = Date.parse(camp.endsAt);
      if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
      const maxEnd = startMs + 20 * 24 * 60 * 60 * 1000;
      const effectiveEnd = Math.min(endMs, maxEnd);
      return nowMs >= startMs && nowMs <= effectiveEnd;
    })
    .sort((a, b) => b.priority - a.priority);
}

export function getRemainingDays(endsAtIso: string, serverNowIso: string): number {
  const diffMs = Date.parse(endsAtIso) - Date.parse(serverNowIso);
  if (Number.isNaN(diffMs) || diffMs <= 0) return 0;
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}
