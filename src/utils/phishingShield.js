/**
 * Automated Real-Time Anti-Phishing, Anti-Scam & NSFW Link Shield
 * Inspects messages for domain spoofs, fake Nitro gifts, token stealers, and explicit NSFW domains.
 */

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060]/g;

const PHISHING_DOMAINS_REGEX = /(?:discrod|dlscord|disord|discorde|discord-app|discord-nitro|nitro-discord|discordgift|discord-gifts|free-nitro|steam-nitro|claim-nitro|boost-nitro|discord-drop|discord-airdrop|discorcl|disc0rd|discrocl|steamcomminuty|steamcommuinity|steamcommunity-trade|steampowered-gift|steam-gift|roblox-promo|nitro-drop|discordapp\.click|discord-giveaway)\.[a-z]{2,}/i;

const FAKE_GIFT_PHRASES_REGEX = /(?:free\s*nitro|claim\s*your\s*nitro|airdrop\s*nitro|steam\s*giftcard|claim\s*nitro|discord\s*nitro\s*free|free\s*discord\s*gift)/i;
const GENERIC_URL_GLOBAL_REGEX = /https?:\/\/[^\s<>()]+/gi;
const OFFICIAL_DISCORD_HOST_RE = /^(?:(?:canary|ptb)\.)?(?:discord\.com|discordapp\.com|discord\.gg|discord\.gift)$/i;

const NSFW_DOMAINS_REGEX = /(?:^|[^a-z0-9-])(?:pornhub|xvideos|xnxx|xhamster|redtube|youporn|tube8|spankbang|brazzers|onlyfans|chaturbate|stripchat|cam4|bongacams|livejasmin|myfreecams|camsoda|rule34|nhentai|hanime|hentaihaven|e-hentai|exhentai|gelbooru|danbooru|sankakucomplex|hitomi|luscious|fakku|eporner|txxx|hclips|motherless|beeg|fapello|coomer|kemono|fansly|manyvids|clips4sale|adultfriendfinder|ashleymadison)\.(?:com|net|org|tv|io|xxx|su|party|video|club|sex|adult|me|to|cc|gg|ws|is)(?:\/|\?|$|[^a-z0-9-])/i;

function normalizeScanInput(content) {
  return content.replace(ZERO_WIDTH_RE, '');
}

/**
 * Checks content against deceptive phishing patterns and scam domain variants.
 */
export function scanForPhishing(content) {
  if (!content || typeof content !== 'string') {
    return { isPhishing: false };
  }

  // Fast pre-flight check: phishing domains and URLs always contain a period
  if (!content.includes('.')) {
    return { isPhishing: false };
  }

  const normalized = normalizeScanInput(content);

  // 1. Single-pass regex match against deceptive domain spoofs
  const spoofMatch = PHISHING_DOMAINS_REGEX.exec(normalized);
  if (spoofMatch) {
    return {
      isPhishing: true,
      reason: 'Deceptive Phishing Domain Impersonation',
      matchedDomain: spoofMatch[0]
    };
  }

  // 2. Scam phrasing paired with ANY non-official external URL (prevents multi-URL bypass)
  if (normalized.includes('http') && FAKE_GIFT_PHRASES_REGEX.test(normalized)) {
    for (const urlMatch of normalized.matchAll(GENERIC_URL_GLOBAL_REGEX)) {
      const foundUrl = urlMatch[0];
      let host = '';
      try {
        host = new URL(foundUrl).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (!OFFICIAL_DISCORD_HOST_RE.test(host)) {
        return {
          isPhishing: true,
          reason: 'Unverified External Fake Nitro / Gift Payload',
          matchedDomain: foundUrl
        };
      }
    }
  }

  return { isPhishing: false };
}

/**
 * Fast compiled check for explicit NSFW / adult website links.
 */
export function scanForNsfwLink(content) {
  if (!content || typeof content !== 'string') {
    return { isNsfw: false };
  }

  // Fast pre-flight check: domains always contain a period
  if (!content.includes('.')) {
    return { isNsfw: false };
  }

  const normalized = normalizeScanInput(content);
  const match = NSFW_DOMAINS_REGEX.exec(normalized);
  if (!match) return { isNsfw: false };

  return {
    isNsfw: true,
    reason: 'Explicit NSFW Domain Blocked',
    matchedDomain: match[0].replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '')
  };
}

export default scanForPhishing;
