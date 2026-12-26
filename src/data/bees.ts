// Auto-generated Bee Swarm Simulator bee definitions (46 bees)
export type BeeRarity = 'Common' | 'Rare' | 'Epic' | 'Legendary' | 'Mythic' | 'Event';

export interface BeeDef {
  readonly id: number; // 1..46
  readonly name: string;
  readonly rarity: BeeRarity;
  readonly fc: readonly [number, number, number];
  readonly spriteCol: number;
  readonly spriteRow: number;
}

export interface MutationDef {
  readonly id: number; // 1..8
  readonly name: string;
  readonly short: string;
  readonly rgb: readonly [number, number, number];
  readonly hex: string;
}

export const RARITY_HEX: Record<BeeRarity, string> = {
  Common: '#ae792f',
  Rare: '#dcdde4',
  Epic: '#f5d010',
  Legendary: '#4bf6e0',
  Mythic: '#bda4ff',
  Event: '#9eea6a',
};

export const RARITY_RGB: Record<BeeRarity, readonly [number, number, number]> = {
  Common: [174, 121, 47],
  Rare: [220, 221, 228],
  Epic: [245, 208, 16],
  Legendary: [75, 246, 224],
  Mythic: [189, 164, 255],
  Event: [158, 234, 106],
};

export const SPRITE_COLS = 8;
export const SPRITE_ROWS = 6;
export const SPRITE_TILE = 64;

export const MUTATIONS: readonly MutationDef[] = [
  {
    "id": 1,
    "name": "Ability Rate",
    "short": "BAR",
    "rgb": [
      184,
      165,
      237
    ],
    "hex": "#b8a5ed"
  },
  {
    "id": 2,
    "name": "Attack",
    "short": "ATK",
    "rgb": [
      232,
      58,
      54
    ],
    "hex": "#e83a36"
  },
  {
    "id": 3,
    "name": "Convert Rate",
    "short": "CNV",
    "rgb": [
      254,
      202,
      65
    ],
    "hex": "#feca41"
  },
  {
    "id": 4,
    "name": "Critical Chance",
    "short": "CRT",
    "rgb": [
      71,
      207,
      114
    ],
    "hex": "#47cf72"
  },
  {
    "id": 5,
    "name": "Energy",
    "short": "NRG",
    "rgb": [
      172,
      140,
      88
    ],
    "hex": "#ac8c58"
  },
  {
    "id": 6,
    "name": "Gather Amount",
    "short": "GTH",
    "rgb": [
      206,
      255,
      128
    ],
    "hex": "#ceff80"
  },
  {
    "id": 7,
    "name": "Instant Conversion",
    "short": "IC",
    "rgb": [
      243,
      254,
      30
    ],
    "hex": "#f3fe1e"
  },
  {
    "id": 8,
    "name": "Movespeed",
    "short": "SPD",
    "rgb": [
      79,
      184,
      240
    ],
    "hex": "#4fb8f0"
  }
] as const;

export const MUTATION_BY_ID: Record<number, MutationDef> = Object.fromEntries(
  MUTATIONS.map((m) => [m.id, m]),
);

export const BEES: readonly BeeDef[] = [
  {
    "id": 1,
    "name": "Basic",
    "rarity": "Common",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 0,
    "spriteRow": 0
  },
  {
    "id": 2,
    "name": "Bomber",
    "rarity": "Rare",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 1,
    "spriteRow": 0
  },
  {
    "id": 3,
    "name": "Brave",
    "rarity": "Rare",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 2,
    "spriteRow": 0
  },
  {
    "id": 4,
    "name": "Bumble",
    "rarity": "Rare",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 3,
    "spriteRow": 0
  },
  {
    "id": 5,
    "name": "Cool",
    "rarity": "Rare",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 4,
    "spriteRow": 0
  },
  {
    "id": 6,
    "name": "Hasty",
    "rarity": "Rare",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 5,
    "spriteRow": 0
  },
  {
    "id": 7,
    "name": "Looker",
    "rarity": "Rare",
    "fc": [
      255,
      255,
      255
    ],
    "spriteCol": 6,
    "spriteRow": 0
  },
  {
    "id": 8,
    "name": "Rad",
    "rarity": "Rare",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 7,
    "spriteRow": 0
  },
  {
    "id": 9,
    "name": "Rascal",
    "rarity": "Rare",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 0,
    "spriteRow": 1
  },
  {
    "id": 10,
    "name": "Stubborn",
    "rarity": "Rare",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 1,
    "spriteRow": 1
  },
  {
    "id": 11,
    "name": "Bubble",
    "rarity": "Epic",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 2,
    "spriteRow": 1
  },
  {
    "id": 12,
    "name": "Bucko",
    "rarity": "Epic",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 3,
    "spriteRow": 1
  },
  {
    "id": 13,
    "name": "Commander",
    "rarity": "Epic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 4,
    "spriteRow": 1
  },
  {
    "id": 14,
    "name": "Demo",
    "rarity": "Epic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 5,
    "spriteRow": 1
  },
  {
    "id": 15,
    "name": "Exhausted",
    "rarity": "Epic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 6,
    "spriteRow": 1
  },
  {
    "id": 16,
    "name": "Fire",
    "rarity": "Epic",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 7,
    "spriteRow": 1
  },
  {
    "id": 17,
    "name": "Frosty",
    "rarity": "Epic",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 0,
    "spriteRow": 2
  },
  {
    "id": 18,
    "name": "Honey",
    "rarity": "Epic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 1,
    "spriteRow": 2
  },
  {
    "id": 19,
    "name": "Rage",
    "rarity": "Epic",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 2,
    "spriteRow": 2
  },
  {
    "id": 20,
    "name": "Riley",
    "rarity": "Epic",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 3,
    "spriteRow": 2
  },
  {
    "id": 21,
    "name": "Shocked",
    "rarity": "Epic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 4,
    "spriteRow": 2
  },
  {
    "id": 22,
    "name": "Baby",
    "rarity": "Legendary",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 5,
    "spriteRow": 2
  },
  {
    "id": 23,
    "name": "Carpenter",
    "rarity": "Legendary",
    "fc": [
      255,
      255,
      255
    ],
    "spriteCol": 6,
    "spriteRow": 2
  },
  {
    "id": 24,
    "name": "Demon",
    "rarity": "Legendary",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 7,
    "spriteRow": 2
  },
  {
    "id": 25,
    "name": "Diamond",
    "rarity": "Legendary",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 0,
    "spriteRow": 3
  },
  {
    "id": 26,
    "name": "Lion",
    "rarity": "Legendary",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 1,
    "spriteRow": 3
  },
  {
    "id": 27,
    "name": "Music",
    "rarity": "Legendary",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 2,
    "spriteRow": 3
  },
  {
    "id": 28,
    "name": "Ninja",
    "rarity": "Legendary",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 3,
    "spriteRow": 3
  },
  {
    "id": 29,
    "name": "Shy",
    "rarity": "Legendary",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 4,
    "spriteRow": 3
  },
  {
    "id": 30,
    "name": "Buoyant",
    "rarity": "Mythic",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 5,
    "spriteRow": 3
  },
  {
    "id": 31,
    "name": "Fuzzy",
    "rarity": "Mythic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 6,
    "spriteRow": 3
  },
  {
    "id": 32,
    "name": "Precise",
    "rarity": "Mythic",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 7,
    "spriteRow": 3
  },
  {
    "id": 33,
    "name": "Spicy",
    "rarity": "Mythic",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 0,
    "spriteRow": 4
  },
  {
    "id": 34,
    "name": "Tadpole",
    "rarity": "Mythic",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 1,
    "spriteRow": 4
  },
  {
    "id": 35,
    "name": "Vector",
    "rarity": "Mythic",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 2,
    "spriteRow": 4
  },
  {
    "id": 36,
    "name": "Bear",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 3,
    "spriteRow": 4
  },
  {
    "id": 37,
    "name": "Cobalt",
    "rarity": "Event",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 4,
    "spriteRow": 4
  },
  {
    "id": 38,
    "name": "Crimson",
    "rarity": "Event",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 5,
    "spriteRow": 4
  },
  {
    "id": 39,
    "name": "Digital",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 6,
    "spriteRow": 4
  },
  {
    "id": 40,
    "name": "Festive",
    "rarity": "Event",
    "fc": [
      243,
      73,
      45
    ],
    "spriteCol": 7,
    "spriteRow": 4
  },
  {
    "id": 41,
    "name": "Gummy",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 0,
    "spriteRow": 5
  },
  {
    "id": 42,
    "name": "Photon",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 1,
    "spriteRow": 5
  },
  {
    "id": 43,
    "name": "Puppy",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 2,
    "spriteRow": 5
  },
  {
    "id": 44,
    "name": "Tabby",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 3,
    "spriteRow": 5
  },
  {
    "id": 45,
    "name": "Vicious",
    "rarity": "Event",
    "fc": [
      59,
      142,
      209
    ],
    "spriteCol": 4,
    "spriteRow": 5
  },
  {
    "id": 46,
    "name": "Windy",
    "rarity": "Event",
    "fc": [
      20,
      20,
      23
    ],
    "spriteCol": 5,
    "spriteRow": 5
  }
] as const;

export const BEE_BY_ID: Record<number, BeeDef> = Object.fromEntries(
  BEES.map((b) => [b.id, b]),
);

export const BEE_BY_NAME: Record<string, BeeDef> = Object.fromEntries(
  BEES.map((b) => [b.name.toLowerCase(), b]),
);
