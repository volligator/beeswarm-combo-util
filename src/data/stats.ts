import type { ComboDef } from './combos';

export type StatKey =
  | 'pollen'
  | 'bluePollen'
  | 'redPollen'
  | 'whitePollen'
  | 'bombPollen'
  | 'bubblePollen'
  | 'flamePollen'
  | 'triangulateMarkPollen'
  | 'beeGatherToolPollen'
  | 'capacity'
  | 'blueCapacity'
  | 'redCapacity'
  | 'whiteCapacity'
  | 'convertRate'
  | 'instantConversion'
  | 'honeyPerGoo'
  | 'honeyFromTokens'
  | 'beeAttack'
  | 'critPowerChance'
  | 'maxStacks'
  | 'buffDuration'
  | 'nectar'
  | 'beeStatsUtility'
  | 'shootingStars'
  | 'inspireLobs'
  | 'lobPollenUtility'
  | 'abilityLobs'
  | 'drawbackPenalty';

export type WeightKey = StatKey | 'comboCountBonus';

export type StatCategory =
  | 'Pollen'
  | 'Capacity'
  | 'Conversion & Honey'
  | 'Attack & Crits'
  | 'Stacks, Duration & Nectar'
  | 'Lobs, Stars & Special';

export interface StatMeta {
  readonly key: WeightKey;
  readonly label: string;
  readonly category: StatCategory;
  readonly tip: string;
  readonly unitHint: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export const STAT_CATEGORIES: readonly StatCategory[] = [
  'Pollen',
  'Capacity',
  'Conversion & Honey',
  'Attack & Crits',
  'Stacks, Duration & Nectar',
  'Lobs, Stars & Special',
];

export const STAT_META: readonly StatMeta[] = [
  // Pollen
  {
    key: 'pollen',
    label: 'General Pollen',
    category: 'Pollen',
    tip: 'Applies to all fields (+% Pollen, xPollen, Haste/Color Boost pollen per stack). Multiplicative x-bonuses are scaled 1.5x vs additive %.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'bluePollen',
    label: 'Blue Pollen',
    category: 'Pollen',
    tip: 'Blue Pollen % and Blue Boost/Bomb pollen bonuses. Negative values (e.g. Getting Revenge -30% Blue Pollen) penalize accordingly.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'redPollen',
    label: 'Red Pollen',
    category: 'Pollen',
    tip: 'Red Pollen % and Red Boost/Bomb pollen bonuses.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'whitePollen',
    label: 'White Pollen',
    category: 'Pollen',
    tip: 'White Pollen % and Coconut Field Pollen bonuses.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'bombPollen',
    label: 'Bomb Pollen',
    category: 'Pollen',
    tip: 'Buzz Bomb, Blue Bomb, and Red Bomb pollen multipliers.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'bubblePollen',
    label: 'Bubble Pollen',
    category: 'Pollen',
    tip: 'Bubble Pollen % and extra Bubble spawning synergies (crucial for Blue hives).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'flamePollen',
    label: 'Flame / Dark Flame Pollen',
    category: 'Pollen',
    tip: 'Flame Pollen %, Dark Flame Pollen %, and Rage/Bomb-Combo Flame scaling (crucial for Red hives).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'triangulateMarkPollen',
    label: 'Triangulate & Mark Pollen',
    category: 'Pollen',
    tip: 'Triangulate Pollen %, Mark Ability Pollen %, and Triangulate Goo consumption multipliers (crucial for White hives).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'beeGatherToolPollen',
    label: 'Gather / Tool / Rarity Pollen',
    category: 'Pollen',
    tip: 'Bee Gather Pollen, Tool Pollen, Collector Speed, Duped Ability Pollen, and Rarity/Event/Mythic/Tabby Bee Pollen.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },

  // Capacity
  {
    key: 'capacity',
    label: 'General Capacity',
    category: 'Capacity',
    tip: 'Global container Capacity (+% and x-multipliers) and Melody Capacity buffs.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'blueCapacity',
    label: 'Blue Field Capacity',
    category: 'Capacity',
    tip: 'Capacity specifically in Blue fields (great for Blue balloon filling).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'redCapacity',
    label: 'Red Field Capacity',
    category: 'Capacity',
    tip: 'Capacity specifically in Red fields.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'whiteCapacity',
    label: 'White Field Capacity',
    category: 'Capacity',
    tip: 'Capacity specifically in White fields.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },

  // Conversion & Honey
  {
    key: 'convertRate',
    label: 'Convert Rate & Hive Convert',
    category: 'Conversion & Honey',
    tip: 'Convert Rate, Convert Rate at Hive, Hive Balloon Convert Rate, and Honey at Hive.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'instantConversion',
    label: 'Instant Conversion',
    category: 'Conversion & Honey',
    tip: 'Unique Instant Conversion, Instant Bomb/Red/Blue/Gather/Triangulate/Pulse Conversion, and Honey From Instant Conversion.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'honeyPerGoo',
    label: 'Honey Per Goo',
    category: 'Conversion & Honey',
    tip: 'Extra Honey earned per Goo collected (massive multiplier for White / Gummy Baller hives).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'honeyFromTokens',
    label: 'Honey From Tokens',
    category: 'Conversion & Honey',
    tip: 'Bonus Honey from Honey Tokens and Honey Gift procs.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },

  // Attack & Crits
  {
    key: 'beeAttack',
    label: 'Bee Attack & Boss Damage',
    category: 'Attack & Crits',
    tip: 'Flat Bee Attack, % Bee Attack, Attack Speed, Triangulate Impale, and Sprout/Aphid damage.',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'critPowerChance',
    label: 'Critical Power & Super-Crit',
    category: 'Attack & Crits',
    tip: 'Critical Power %, Super-Crit Power %, Super-Crit Chance per Rage stack, and Focus crit synergies.',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },

  // Stacks, Duration & Nectar
  {
    key: 'maxStacks',
    label: 'Max Buff Stacks',
    category: 'Stacks, Duration & Nectar',
    tip: '+Max Stacks for Color Boost, Focus, Rage, Haste, Bomb Combo, Marks, and Field Boost.',
    unitHint: 'per 0.1 stack',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'buffDuration',
    label: 'Buff & Token Duration',
    category: 'Stacks, Duration & Nectar',
    tip: 'Positive for longer Focus/Melody/Baby Love duration; penalizes combos that cut duration or token lifespan (x0.5 / x0.75).',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'nectar',
    label: 'Nectar Bonus',
    category: 'Stacks, Duration & Nectar',
    tip: '+5% specific Nectar or +5% All Nectar combos.',
    unitHint: 'per 1%',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'beeStatsUtility',
    label: 'Energy, Speed, Luck & Drops',
    category: 'Stacks, Duration & Nectar',
    tip: 'Bee Energy, Movespeed, Loot Luck, flower pollination, and Stinger/Treat/Snowflake lobs.',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },

  // Lobs, Stars & Special
  {
    key: 'shootingStars',
    label: 'Shooting Star Spawners',
    category: 'Lobs, Stars & Special',
    tip: 'Combos that summon Shooting Stars (huge for Star Shower / endgame boosting).',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'inspireLobs',
    label: 'Inspire Token Lobs',
    category: 'Lobs, Stars & Special',
    tip: 'Combos that lob extra Inspire tokens (+100% pollen per stack — huge in every hive color).',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'lobPollenUtility',
    label: 'Lob Pollen, Bounces & Size',
    category: 'Lobs, Stars & Special',
    tip: 'Lob Pollen %, extra Lob Bounces / Boundary Bounces, and Lob Size.',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'abilityLobs',
    label: 'Ability & Bomb Lobs',
    category: 'Lobs, Stars & Special',
    tip: 'Extra lobbed Bombs, Boosts, Honey Gifts, Globs, and duplicated ability tokens.',
    unitHint: 'per pt',
    min: -5,
    max: 10,
    step: 0.5,
  },
  {
    key: 'drawbackPenalty',
    label: 'Drawback Penalty',
    category: 'Lobs, Stars & Special',
    tip: 'Keep negative! Penalizes harsh side-effects like disabling Token Link pickup ("Out Of Reach"), halving token lifespan, or x0.75 Pollen.',
    unitHint: 'per pt',
    min: -10,
    max: 5,
    step: 0.5,
  },
  {
    key: 'comboCountBonus',
    label: 'Bonus Per Active Combo',
    category: 'Lobs, Stars & Special',
    tip: 'Flat points added for EVERY active combo regardless of its stats. Raise this to maximize total number of combos (great for badge hunting!).',
    unitHint: 'flat / combo',
    min: 0,
    max: 200,
    step: 5,
  },
];

export const STAT_META_BY_KEY: Record<WeightKey, StatMeta> = Object.fromEntries(
  STAT_META.map((m) => [m.key, m]),
) as Record<WeightKey, StatMeta>;

export type WeightVector = Record<WeightKey, number>;

export interface WeightPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly builtin?: boolean;
  readonly weights: WeightVector;
}

export function createZeroWeights(): WeightVector {
  return {
    pollen: 0,
    bluePollen: 0,
    redPollen: 0,
    whitePollen: 0,
    bombPollen: 0,
    bubblePollen: 0,
    flamePollen: 0,
    triangulateMarkPollen: 0,
    beeGatherToolPollen: 0,
    capacity: 0,
    blueCapacity: 0,
    redCapacity: 0,
    whiteCapacity: 0,
    convertRate: 0,
    instantConversion: 0,
    honeyPerGoo: 0,
    honeyFromTokens: 0,
    beeAttack: 0,
    critPowerChance: 0,
    maxStacks: 0,
    buffDuration: 0,
    nectar: 0,
    beeStatsUtility: 0,
    shootingStars: 0,
    inspireLobs: 0,
    lobPollenUtility: 0,
    abilityLobs: 0,
    drawbackPenalty: -1.5,
    comboCountBonus: 0,
  };
}

function makeWeights(partial: Partial<WeightVector>): WeightVector {
  return { ...createZeroWeights(), ...partial };
}

export const BUILTIN_PRESETS: readonly WeightPreset[] = [
  {
    id: 'blue',
    name: 'Blue Hive (Endgame)',
    description: 'Prioritizes Blue Pollen, Bubble & Bomb Pollen, Capacity, Blue Capacity, Convert Rate, Inspire Lobs & Shooting Stars.',
    builtin: true,
    weights: makeWeights({
      pollen: 2.5,
      bluePollen: 3.5,
      redPollen: 0,
      whitePollen: 0,
      bombPollen: 2.0,
      bubblePollen: 3.5,
      flamePollen: 0,
      triangulateMarkPollen: 0,
      beeGatherToolPollen: 1.0,
      capacity: 3.0,
      blueCapacity: 3.0,
      redCapacity: 0,
      whiteCapacity: 0,
      convertRate: 3.0,
      instantConversion: 0.5,
      honeyPerGoo: 0.5,
      honeyFromTokens: 1.0,
      beeAttack: 0.5,
      critPowerChance: 1.5,
      maxStacks: 2.0,
      buffDuration: 1.5,
      nectar: 2.0,
      beeStatsUtility: 1.0,
      shootingStars: 2.5,
      inspireLobs: 3.0,
      lobPollenUtility: 1.0,
      abilityLobs: 1.5,
      drawbackPenalty: -2.0,
      comboCountBonus: 0,
    }),
  },
  {
    id: 'red',
    name: 'Red Hive (Endgame)',
    description: 'Prioritizes Red Pollen, Flame/Dark Flame Pollen, Instant Conversion, Crit & Super-Crit, Attack, Red Capacity & Inspire Lobs.',
    builtin: true,
    weights: makeWeights({
      pollen: 2.5,
      bluePollen: 0,
      redPollen: 3.5,
      whitePollen: 0,
      bombPollen: 1.5,
      bubblePollen: 0,
      flamePollen: 3.5,
      triangulateMarkPollen: 0.5,
      beeGatherToolPollen: 1.5,
      capacity: 1.5,
      blueCapacity: 0,
      redCapacity: 2.5,
      whiteCapacity: 0,
      convertRate: 1.5,
      instantConversion: 3.5,
      honeyPerGoo: 0.5,
      honeyFromTokens: 0.5,
      beeAttack: 2.5,
      critPowerChance: 3.5,
      maxStacks: 2.5,
      buffDuration: 1.5,
      nectar: 2.0,
      beeStatsUtility: 1.0,
      shootingStars: 3.0,
      inspireLobs: 3.0,
      lobPollenUtility: 1.0,
      abilityLobs: 1.5,
      drawbackPenalty: -2.0,
      comboCountBonus: 0,
    }),
  },
  {
    id: 'white',
    name: 'White Hive (Gummy/Vector)',
    description: 'Prioritizes White Pollen, Honey Per Goo, Triangulate/Mark Pollen, Instant Conversion, Crit/Super-Crit, Capacity & Shooting Stars.',
    builtin: true,
    weights: makeWeights({
      pollen: 2.5,
      bluePollen: 0,
      redPollen: 0,
      whitePollen: 3.5,
      bombPollen: 1.5,
      bubblePollen: 0,
      flamePollen: 0,
      triangulateMarkPollen: 3.5,
      beeGatherToolPollen: 1.5,
      capacity: 2.0,
      blueCapacity: 0,
      redCapacity: 0,
      whiteCapacity: 2.5,
      convertRate: 2.0,
      instantConversion: 3.0,
      honeyPerGoo: 4.5,
      honeyFromTokens: 1.0,
      beeAttack: 1.0,
      critPowerChance: 3.0,
      maxStacks: 2.5,
      buffDuration: 1.5,
      nectar: 2.0,
      beeStatsUtility: 1.0,
      shootingStars: 3.0,
      inspireLobs: 3.0,
      lobPollenUtility: 1.0,
      abilityLobs: 1.5,
      drawbackPenalty: -2.0,
      comboCountBonus: 0,
    }),
  },
  {
    id: 'mixed',
    name: 'Mixed / Balanced',
    description: 'Great for mid-game or mixed hives: balances all pollen colors, Capacity, Convert Rate, Instant Conversion, Bombs & Inspire.',
    builtin: true,
    weights: makeWeights({
      pollen: 3.0,
      bluePollen: 2.0,
      redPollen: 2.0,
      whitePollen: 2.0,
      bombPollen: 2.0,
      bubblePollen: 1.5,
      flamePollen: 1.5,
      triangulateMarkPollen: 1.5,
      beeGatherToolPollen: 1.5,
      capacity: 2.5,
      blueCapacity: 1.5,
      redCapacity: 1.5,
      whiteCapacity: 1.5,
      convertRate: 2.0,
      instantConversion: 2.0,
      honeyPerGoo: 1.5,
      honeyFromTokens: 1.5,
      beeAttack: 1.5,
      critPowerChance: 2.0,
      maxStacks: 2.0,
      buffDuration: 1.5,
      nectar: 1.5,
      beeStatsUtility: 1.0,
      shootingStars: 2.0,
      inspireLobs: 2.5,
      lobPollenUtility: 1.0,
      abilityLobs: 1.5,
      drawbackPenalty: -2.0,
      comboCountBonus: 0,
    }),
  },
  {
    id: 'attack',
    name: 'Attack / RBC / Bosses',
    description: 'Maximizes Bee Attack, Attack Speed, Critical Power, Super-Crit, Rage Stacks, Focus & Movespeed.',
    builtin: true,
    weights: makeWeights({
      pollen: 1.0,
      bluePollen: 0.5,
      redPollen: 1.0,
      whitePollen: 0.5,
      bombPollen: 0.5,
      bubblePollen: 0,
      flamePollen: 0.5,
      triangulateMarkPollen: 0.5,
      beeGatherToolPollen: 0.5,
      capacity: 0.5,
      blueCapacity: 0,
      redCapacity: 0,
      whiteCapacity: 0,
      convertRate: 0.5,
      instantConversion: 1.0,
      honeyPerGoo: 0,
      honeyFromTokens: 0,
      beeAttack: 5.0,
      critPowerChance: 4.5,
      maxStacks: 3.0,
      buffDuration: 1.5,
      nectar: 1.0,
      beeStatsUtility: 2.0,
      shootingStars: 1.5,
      inspireLobs: 1.5,
      lobPollenUtility: 0.5,
      abilityLobs: 1.0,
      drawbackPenalty: -1.5,
      comboCountBonus: 0,
    }),
  },
  {
    id: 'discovery',
    name: 'Max Combo Count (Badge Hunt)',
    description: 'Packs as many active combos as possible into your hive regardless of color — ideal for Hive Combo Badge & quest farming.',
    builtin: true,
    weights: makeWeights({
      pollen: 0.5,
      bluePollen: 0.2,
      redPollen: 0.2,
      whitePollen: 0.2,
      bombPollen: 0.2,
      capacity: 0.5,
      convertRate: 0.2,
      instantConversion: 0.2,
      drawbackPenalty: -0.5,
      comboCountBonus: 100,
    }),
  },
];

export const BUILTIN_PRESET_MAP: Record<string, WeightPreset> = Object.fromEntries(
  BUILTIN_PRESETS.map((p) => [p.id, p]),
);

export interface ComboScoreBreakdown {
  readonly total: number;
  readonly parts: readonly { key: WeightKey; label: string; statVal: number; weight: number; contribution: number }[];
}

export function scoreCombo(
  combo: ComboDef,
  weights: WeightVector,
  bannedIds?: ReadonlySet<string>,
  pinnedIds?: ReadonlySet<string>,
): number {
  if (bannedIds?.has(combo.id)) return -1e9;
  let score = weights.comboCountBonus || 0;
  const stats = combo.stats;
  for (const key in stats) {
    const k = key as StatKey;
    const val = stats[k];
    if (val !== undefined) {
      score += val * (weights[k] || 0);
    }
  }
  if (pinnedIds?.has(combo.id)) {
    score += 10000;
  }
  return Math.round(score * 100) / 100;
}

export function explainComboScore(
  combo: ComboDef,
  weights: WeightVector,
  bannedIds?: ReadonlySet<string>,
  pinnedIds?: ReadonlySet<string>,
): ComboScoreBreakdown {
  const parts: { key: WeightKey; label: string; statVal: number; weight: number; contribution: number }[] = [];
  let total = 0;

  if (weights.comboCountBonus) {
    parts.push({
      key: 'comboCountBonus',
      label: 'Active Combo Bonus',
      statVal: 1,
      weight: weights.comboCountBonus,
      contribution: weights.comboCountBonus,
    });
    total += weights.comboCountBonus;
  }

  for (const key in combo.stats) {
    const k = key as StatKey;
    const statVal = combo.stats[k];
    if (statVal === undefined) continue;
    const weight = weights[k] || 0;
    const contribution = Math.round(statVal * weight * 100) / 100;
    if (contribution !== 0 || weight !== 0) {
      parts.push({
        key: k,
        label: STAT_META_BY_KEY[k].label,
        statVal,
        weight,
        contribution,
      });
      total += contribution;
    }
  }

  if (bannedIds?.has(combo.id)) {
    return { total: -1e9, parts };
  }
  if (pinnedIds?.has(combo.id)) {
    total += 10000;
  }
  return { total: Math.round(total * 100) / 100, parts };
}
