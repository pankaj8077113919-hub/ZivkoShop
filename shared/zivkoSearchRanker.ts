import type { CategoryKey, ProductDoc } from './contracts.ts';

export interface SearchRankOptions {
  query?: string;
  category?: CategoryKey;
  recentCategories?: CategoryKey[];
  visualHint?: 'blue' | 'teal' | 'wood' | 'dark' | 'amber' | 'festive';
}

/**
 * Deterministic client/server search ranker using keyword, tag, rating, and category affinity.
 */
export function rankZivkoProducts(products: ProductDoc[], opts: SearchRankOptions): ProductDoc[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);

  const filtered = products.filter((p) => {
    if (opts.category && opts.category !== 'for_you' && p.category !== opts.category) {
      return false;
    }
    if (terms.length > 0) {
      const haystack = `${p.title} ${p.titleHi} ${p.brand} ${p.category} ${p.shortDescription} ${p.tags.join(' ')} ${p.variants.map((v) => `${v.colorName} ${v.designLabel}`).join(' ')}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    }
    return true;
  });

  const scored = filtered.map((product) => {
    let score = product.rating * 12 + Math.min(product.ratingCount / 250, 10);

    if (opts.recentCategories && opts.recentCategories.includes(product.category)) {
      score += 18;
    }

    if (q) {
      if (product.title.toLowerCase().includes(q)) score += 35;
      if (product.brand.toLowerCase().includes(q)) score += 20;
      if (product.tags.some((t) => t.toLowerCase().includes(q))) score += 15;
    }

    if (opts.visualHint) {
      const hint = opts.visualHint;
      const colorText = product.variants.map((v) => v.colorName.toLowerCase()).join(' ');
      if (hint === 'blue' && (colorText.includes('navy') || colorText.includes('blue') || colorText.includes('cobalt'))) score += 40;
      if (hint === 'teal' && (colorText.includes('teal') || colorText.includes('sage') || colorText.includes('green'))) score += 40;
      if (hint === 'wood' && (product.category === 'toys' || colorText.includes('beech') || colorText.includes('sand'))) score += 40;
      if (hint === 'dark' && (colorText.includes('obsidian') || colorText.includes('slate') || product.category === 'electronics')) score += 40;
      if (hint === 'amber' && (colorText.includes('amber') || colorText.includes('brass') || colorText.includes('marigold'))) score += 40;
      if (hint === 'festive' && (product.tags.includes('festive') || product.tags.includes('gift'))) score += 40;
    }

    return { product, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.product);
}
