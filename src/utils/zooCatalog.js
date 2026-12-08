// ============================================================================
// Athena Prime — OwO Zoo Species, Habitat Crates & Pet Progression Catalog
// ============================================================================

export const ZOO_TIER_ORDER = {
  common: 1,
  uncommon: 2,
  rare: 3,
  epic: 4,
  mythical: 5,
  legendary: 6
};

export const ZOO_SPECIES = [
  // --- TIER 1: COMMON (12) ---
  { id: 'rabbit', name: 'Forest Rabbit', emoji: '🐇', tier: 'Common Game', tierKey: 'common', value: 65, buyPrice: 120, basePower: 18, habitat: 'forest', trait: 'Nimble Leap' },
  { id: 'boar', name: 'Wild Boar', emoji: '🐗', tier: 'Common Game', tierKey: 'common', value: 110, buyPrice: 200, basePower: 22, habitat: 'forest', trait: 'Tusk Charge' },
  { id: 'deer', name: 'Woodland Deer', emoji: '🦌', tier: 'Common Game', tierKey: 'common', value: 140, buyPrice: 250, basePower: 24, habitat: 'forest', trait: 'Forest Grace' },
  { id: 'mouse', name: 'Field Mouse', emoji: '🐭', tier: 'Common Game', tierKey: 'common', value: 55, buyPrice: 100, basePower: 16, habitat: 'forest', trait: 'Pocket Scavenger' },
  { id: 'frog', name: 'Pond Frog', emoji: '🐸', tier: 'Common Game', tierKey: 'common', value: 75, buyPrice: null, basePower: 19, habitat: 'forest', trait: 'Lily Bounce' },
  { id: 'squirrel', name: 'Red Squirrel', emoji: '🐿️', tier: 'Common Game', tierKey: 'common', value: 85, buyPrice: null, basePower: 20, habitat: 'forest', trait: 'Acorn Barrage' },
  { id: 'skunk', name: 'Striped Skunk', emoji: '🦨', tier: 'Common Game', tierKey: 'common', value: 95, buyPrice: null, basePower: 21, habitat: 'forest', trait: 'Daze Cloud' },
  { id: 'owl_barn', name: 'Barn Owl', emoji: '🦉', tier: 'Common Game', tierKey: 'common', value: 130, buyPrice: 240, basePower: 25, habitat: 'forest', trait: 'Night Swoop' },
  { id: 'carp', name: 'Golden Carp', emoji: '🐠', tier: 'Common Catch', tierKey: 'common', value: 60, buyPrice: 110, basePower: 17, habitat: 'ocean', trait: 'Golden Scales' },
  { id: 'trout', name: 'Silver Trout', emoji: '🐟', tier: 'Common Catch', tierKey: 'common', value: 95, buyPrice: null, basePower: 20, habitat: 'ocean', trait: 'Stream Dash' },
  { id: 'salmon', name: 'Atlantic Salmon', emoji: '🐟', tier: 'Common Catch', tierKey: 'common', value: 130, buyPrice: null, basePower: 23, habitat: 'ocean', trait: 'Upstream Surge' },
  { id: 'clownfish', name: 'Reef Clownfish', emoji: '🐡', tier: 'Common Catch', tierKey: 'common', value: 115, buyPrice: 210, basePower: 22, habitat: 'ocean', trait: 'Anemone Shield' },

  // --- TIER 2: UNCOMMON (11) ---
  { id: 'fox', name: 'Silver Fox', emoji: '🦊', tier: 'Uncommon Game', tierKey: 'uncommon', value: 220, buyPrice: 480, basePower: 33, habitat: 'forest', trait: 'Frost Trick' },
  { id: 'wolf', name: 'Timber Wolf', emoji: '🐺', tierKey: 'uncommon', value: 280, buyPrice: 600, basePower: 38, habitat: 'forest', trait: 'Pack Fang' },
  { id: 'bear', name: 'Grizzly Bear', emoji: '🐻', tier: 'Uncommon Game', tierKey: 'uncommon', value: 340, buyPrice: 720, basePower: 42, habitat: 'forest', trait: 'Crushing Paw' },
  { id: 'penguin', name: 'Snowy Penguin', emoji: '🐧', tier: 'Uncommon Game', tierKey: 'uncommon', value: 260, buyPrice: 540, basePower: 35, habitat: 'forest', trait: 'Glacier Slide' },
  { id: 'scorpion', name: 'Desert Scorpion', emoji: '🦂', tier: 'Uncommon Game', tierKey: 'uncommon', value: 310, buyPrice: null, basePower: 40, habitat: 'forest', trait: 'Venom Sting' },
  { id: 'gecko', name: 'Emerald Gecko', emoji: '🦎', tier: 'Uncommon Game', tierKey: 'uncommon', value: 245, buyPrice: null, basePower: 34, habitat: 'forest', trait: 'Camo Dodge' },
  { id: 'otter', name: 'River Otter', emoji: '🦦', tier: 'Uncommon Catch', tierKey: 'uncommon', value: 270, buyPrice: 560, basePower: 36, habitat: 'ocean', trait: 'Pebble Toss' },
  { id: 'eel', name: 'Electric Eel', emoji: '⚡', tier: 'Uncommon Catch', tierKey: 'uncommon', value: 240, buyPrice: null, basePower: 36, habitat: 'ocean', trait: 'Volt Discharge' },
  { id: 'squid', name: 'Giant Squid', emoji: '🦑', tier: 'Uncommon Catch', tierKey: 'uncommon', value: 320, buyPrice: null, basePower: 41, habitat: 'ocean', trait: 'Ink Grapple' },
  { id: 'swordfish', name: 'Swordfish', emoji: '🗡️', tier: 'Uncommon Catch', tierKey: 'uncommon', value: 210, buyPrice: null, basePower: 34, habitat: 'ocean', trait: 'Rapier Thrust' },
  { id: 'mantaray', name: 'Manta Ray', emoji: '🦈', tier: 'Uncommon Catch', tierKey: 'uncommon', value: 350, buyPrice: null, basePower: 43, habitat: 'ocean', trait: 'Tidal Glide' },

  // --- TIER 3: RARE (11) ---
  { id: 'direwolf', name: 'Silver Dire Wolf', emoji: '🐺', tier: 'Rare Wildlife', tierKey: 'rare', value: 500, buyPrice: 1200, basePower: 55, habitat: 'forest', trait: 'Alpha Howl' },
  { id: 'panther', name: 'Shadow Panther', emoji: '🐆', tier: 'Rare Wildlife', tierKey: 'rare', value: 600, buyPrice: 1450, basePower: 60, habitat: 'forest', trait: 'Midnight Pounce' },
  { id: 'eagle', name: 'Golden Eagle', emoji: '🦅', tier: 'Rare Wildlife', tierKey: 'rare', value: 750, buyPrice: 1750, basePower: 66, habitat: 'forest', trait: 'Solar Dive' },
  { id: 'stag', name: 'White Royal Stag', emoji: '🦌', tier: 'Rare Wildlife', tierKey: 'rare', value: 950, buyPrice: null, basePower: 74, habitat: 'forest', trait: 'Crown Antlers' },
  { id: 'polarbear', name: 'Arctic Polar Bear', emoji: '🐻‍❄️', tier: 'Rare Wildlife', tierKey: 'rare', value: 820, buyPrice: null, basePower: 69, habitat: 'forest', trait: 'Permafrost Slam' },
  { id: 'tiger', name: 'Bengal Tiger', emoji: '🐅', tier: 'Rare Wildlife', tierKey: 'rare', value: 890, buyPrice: 2100, basePower: 72, habitat: 'forest', trait: 'Savage Slash' },
  { id: 'marlin', name: 'Giant Blue Marlin', emoji: '🐟', tier: 'Rare Aquatic Trophy', tierKey: 'rare', value: 650, buyPrice: null, basePower: 62, habitat: 'ocean', trait: 'Spear Surge' },
  { id: 'pearl', name: 'Mermaid Oyster Pearl', emoji: '🦪', tier: 'Rare Aquatic Trophy', tierKey: 'rare', value: 700, buyPrice: null, basePower: 64, habitat: 'ocean', trait: 'Prism Shell' },
  { id: 'shark', name: 'Great White Shark', emoji: '🦈', tier: 'Rare Aquatic Trophy', tierKey: 'rare', value: 850, buyPrice: 1950, basePower: 71, habitat: 'ocean', trait: 'Blood Frenzy' },
  { id: 'octopus_emp', name: 'Emperor Octopus', emoji: '🐙', tier: 'Rare Aquatic Trophy', tierKey: 'rare', value: 920, buyPrice: null, basePower: 73, habitat: 'ocean', trait: 'Abyssal Bind' },
  { id: 'piratechest', name: 'Sunken Pirate Chest', emoji: '🏴‍☠️', tier: 'Rare Aquatic Trophy', tierKey: 'rare', value: 1100, buyPrice: null, basePower: 78, habitat: 'ocean', trait: 'Cursed Doubloon' },

  // --- TIER 4: EPIC (8) ---
  { id: 'falcon_samurai', name: 'Crimson Samurai Falcon', emoji: '🦅', tier: 'Epic Guardian', tierKey: 'epic', value: 1650, buyPrice: 3600, basePower: 94, habitat: 'forest', trait: 'Blade Talon' },
  { id: 'rhino', name: 'Armored Rhinoceros', emoji: '🦏', tier: 'Epic Guardian', tierKey: 'epic', value: 1900, buyPrice: null, basePower: 99, habitat: 'forest', trait: 'Juggernaut Ram' },
  { id: 'lion_obsidian', name: 'Obsidian Lion', emoji: '🦁', tier: 'Epic Guardian', tierKey: 'epic', value: 2100, buyPrice: 4400, basePower: 105, habitat: 'forest', trait: 'Monarch Roar' },
  { id: 'mammoth', name: 'Frostbone Mammoth', emoji: '🦣', tier: 'Epic Guardian', tierKey: 'epic', value: 2350, buyPrice: null, basePower: 110, habitat: 'forest', trait: 'Glacial Stomp' },
  { id: 'kitsune', name: 'Moonlight Kitsune', emoji: '🦊', tier: 'Epic Guardian', tierKey: 'epic', value: 2500, buyPrice: 5200, basePower: 115, habitat: 'forest', trait: 'Nine-Tail Illusion' },
  { id: 'angler', name: 'Abyssal Angler', emoji: '🐡', tier: 'Epic Leviathan', tierKey: 'epic', value: 1850, buyPrice: null, basePower: 98, habitat: 'ocean', trait: 'Trench Lure' },
  { id: 'tigershark', name: 'Thunder Tiger Shark', emoji: '🦈', tier: 'Epic Leviathan', tierKey: 'epic', value: 2200, buyPrice: 4600, basePower: 108, habitat: 'ocean', trait: 'Storm Jaws' },
  { id: 'peacock', name: 'Crystal Peacock', emoji: '🦚', tier: 'Epic Guardian', tierKey: 'epic', value: 1750, buyPrice: 3800, basePower: 96, habitat: 'shop', trait: 'Prism Feather' },

  // --- TIER 5: MYTHICAL (9) ---
  { id: 'griffin', name: 'Ancient Griffin', emoji: '🦅', tier: 'Mythical Apex', tierKey: 'mythical', value: 3800, buyPrice: null, basePower: 145, habitat: 'forest', trait: 'Sky Sovereign' },
  { id: 'wyvern', name: 'Draconic Wyvern', emoji: '🐉', tier: 'Mythical Apex', tierKey: 'mythical', value: 4800, buyPrice: null, basePower: 162, habitat: 'forest', trait: 'Inferno Breath' },
  { id: 'phoenix', name: 'Shadow Phoenix', emoji: '🐦‍🔥', tier: 'Mythical Apex', tierKey: 'mythical', value: 5500, buyPrice: 12500, basePower: 175, habitat: 'forest', trait: 'Rebirth Flame' },
  { id: 'kirin', name: 'Celestial Kirin', emoji: '🦄', tier: 'Mythical Apex', tierKey: 'mythical', value: 6500, buyPrice: null, basePower: 192, habitat: 'forest', trait: 'Starburst Hoof' },
  { id: 'hydra', name: 'Solar Hydra', emoji: '🐲', tier: 'Mythical Apex', tierKey: 'mythical', value: 5800, buyPrice: null, basePower: 180, habitat: 'forest', trait: 'Triple Flare' },
  { id: 'seaserpent', name: 'Spectral Sea Serpent', emoji: '🐍', tier: 'Mythical Ocean Leviathan', tierKey: 'mythical', value: 4000, buyPrice: null, basePower: 148, habitat: 'ocean', trait: 'Phantom Coil' },
  { id: 'kraken', name: 'Deep Sea Kraken', emoji: '🐙', tier: 'Mythical Ocean Leviathan', tierKey: 'mythical', value: 4500, buyPrice: null, basePower: 158, habitat: 'ocean', trait: 'Maelstrom Crush' },
  { id: 'galleon', name: "Poseidon's Sunken Galleon", emoji: '⚓', tier: 'Mythical Ocean Leviathan', tierKey: 'mythical', value: 5200, buyPrice: null, basePower: 170, habitat: 'ocean', trait: 'Tidal Broadside' },
  { id: 'megalodon', name: 'Abyssal Megalodon', emoji: '🦈', tier: 'Mythical Ocean Leviathan', tierKey: 'mythical', value: 6000, buyPrice: null, basePower: 185, habitat: 'ocean', trait: 'Trench Bite' },

  // --- TIER 6: LEGENDARY SANCTUM / EXCLUSIVE SHOP & CRATES (7) ---
  { id: 'basilisk', name: 'Emerald Basilisk', emoji: '🐍', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 7800, buyPrice: 15000, basePower: 210, habitat: 'shop', trait: 'Petrifying Gaze' },
  { id: 'pegasus', name: 'Starlight Pegasus', emoji: '🦄', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 9200, buyPrice: 18500, basePower: 228, habitat: 'shop', trait: 'Astral Wings' },
  { id: 'tortoise', name: 'Chrono Tortoise', emoji: '🐢', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 8400, buyPrice: 16500, basePower: 218, habitat: 'shop', trait: 'Time Bastion' },
  { id: 'cerberus', name: 'Voidborne Cerberus', emoji: '🐕', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 11000, buyPrice: 22000, basePower: 245, habitat: 'shop', trait: 'Hellgate Bite' },
  { id: 'aetherion', name: 'Aetherion Sky Dragon', emoji: '🐉', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 14500, buyPrice: 28000, basePower: 275, habitat: 'shop', trait: 'Celestial Tempest' },
  { id: 'astrallv', name: 'Astral Leviathan', emoji: '🐳', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 12800, buyPrice: null, basePower: 260, habitat: 'shop', trait: 'Nebula Deluge' },
  { id: 'athena_owl', name: "Athena's Golden Owl", emoji: '🦉', tier: 'Legendary Sanctum', tierKey: 'legendary', value: 16000, buyPrice: 32000, basePower: 295, habitat: 'shop', trait: 'Aegis Wisdom' }
];

export const ZOO_CRATES = [
  {
    id: 'wild_crate',
    name: 'Wild Safari Crate',
    emoji: '📦',
    price: 450,
    description: 'Guaranteed Uncommon+ creature with chance for Rare/Epic companions.',
    weights: [
      { tierKey: 'common', w: 20 },
      { tierKey: 'uncommon', w: 48 },
      { tierKey: 'rare', w: 25 },
      { tierKey: 'epic', w: 6 },
      { tierKey: 'mythical', w: 1 }
    ]
  },
  {
    id: 'abyss_crate',
    name: 'Abyssal Reef Chest',
    emoji: '🧰',
    price: 1800,
    description: 'High-tier Rare & Epic aquatic/wild beasts + chance for Mythical Apex.',
    weights: [
      { tierKey: 'rare', w: 50 },
      { tierKey: 'epic', w: 34 },
      { tierKey: 'mythical', w: 13 },
      { tierKey: 'legendary', w: 3 }
    ]
  },
  {
    id: 'celestial_crate',
    name: 'Celestial Sanctum Orb',
    emoji: '🔮',
    price: 6500,
    description: 'Premium orb guaranteeing Epic, Mythical, or Legendary Sanctum beasts!',
    weights: [
      { tierKey: 'epic', w: 42 },
      { tierKey: 'mythical', w: 38 },
      { tierKey: 'legendary', w: 20 }
    ]
  }
];

const SPECIES_BY_NAME = new Map(ZOO_SPECIES.map((s) => [s.name.toLowerCase(), s]));
const SPECIES_BY_ID = new Map(ZOO_SPECIES.map((s) => [s.id.toLowerCase(), s]));

export function getZooSpeciesByName(name) {
  if (!name) return null;
  return SPECIES_BY_NAME.get(String(name).trim().toLowerCase()) || null;
}

export function findZooSpecies(query, { shopOnly = false } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const pool = shopOnly ? ZOO_SPECIES.filter((s) => Number(s.buyPrice) > 0) : ZOO_SPECIES;

  const byId = SPECIES_BY_ID.get(q);
  if (byId && (!shopOnly || byId.buyPrice > 0)) return byId;

  const exact = pool.find((s) => s.name.toLowerCase() === q);
  if (exact) return exact;

  const starts = pool.find((s) => s.name.toLowerCase().startsWith(q) || s.id.toLowerCase().startsWith(q));
  if (starts) return starts;

  return pool.find((s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)) || null;
}

export function findZooCrate(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  return ZOO_CRATES.find(
    (c) => c.id === q || c.name.toLowerCase() === q || c.id.startsWith(q) || c.name.toLowerCase().includes(q)
  ) || null;
}

export function rollZooCrateAnimal(crateId) {
  const crate = ZOO_CRATES.find((c) => c.id === crateId) || ZOO_CRATES[0];
  const totalW = crate.weights.reduce((s, item) => s + item.w, 0);
  let r = Math.random() * totalW;
  let pickedTier = crate.weights[0].tierKey;
  for (const w of crate.weights) {
    r -= w.w;
    if (r <= 0) {
      pickedTier = w.tierKey;
      break;
    }
  }
  const candidates = ZOO_SPECIES.filter((s) => s.tierKey === pickedTier);
  const pool = candidates.length > 0 ? candidates : ZOO_SPECIES;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function inferTierKey(tierStr = '', name = '') {
  const sp = getZooSpeciesByName(name);
  if (sp) return sp.tierKey;
  const t = String(tierStr || '').toLowerCase();
  if (t.includes('legend')) return 'legendary';
  if (t.includes('myth')) return 'mythical';
  if (t.includes('epic')) return 'epic';
  if (t.includes('rare')) return 'rare';
  if (t.includes('uncommon')) return 'uncommon';
  return 'common';
}

export function computePetPower(name, entry = {}) {
  const sp = getZooSpeciesByName(name);
  const base = sp?.basePower || Math.max(15, Math.min(260, Math.round(Math.sqrt(Number(entry?.value) || 80) * 2.2)));
  const lvl = Math.max(1, Number(entry?.level) || 1);
  const bond = Math.max(0, Number(entry?.bond) || 0);
  const count = Math.max(1, Number(entry?.count) || 1);
  const levelBonus = 1 + (lvl - 1) * 0.14;
  const bondBonus = Math.min(45, Math.floor(bond / 3));
  const stackBonus = Math.min(35, (count - 1) * 3);
  return Math.round(base * levelBonus + bondBonus + stackBonus);
}

export function getShopCatalogAnimals() {
  return ZOO_SPECIES.filter((s) => Number(s.buyPrice) > 0);
}
