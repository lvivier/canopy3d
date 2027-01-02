import * as THREE from 'three';
import { GraphicsQuality, SpeciesId } from '../types';
import { STANDARD_HASHED_ALPHA } from './DisplayCurve';
import { applyFoliageCardShader, FoliageWindUniforms } from './MaterialShaders';
import { speciesHabit } from '../data/speciesHabits';

export type BotanicalSprigId =
  | 'japanese_maple'
  | 'japanese_maple_autumn'
  | 'douglas_fir'
  | 'grand_fir'
  | 'weeping_willow'
  | 'weeping_willow_autumn'
  | 'weeping_birch'
  | 'weeping_birch_autumn'
  | 'paper_birch'
  | 'paper_birch_autumn'
  | 'deadwood'
  | 'deadwood_conifer'
  // Group 1 — Coastal Conifers
  | 'western_red_cedar'
  | 'yellow_cedar'
  | 'eastern_white_cedar'
  | 'sitka_spruce'
  | 'western_hemlock'
  | 'western_yew'
  | 'california_redwood'
  | 'giant_sequoia'
  // Group 2 — Interior & Alpine Conifers
  | 'ponderosa_pine'
  | 'western_larch'
  | 'western_larch_autumn'
  | 'blue_spruce'
  | 'engelmann_spruce'
  | 'black_spruce'
  | 'norfolk_island_pine'
  | 'western_white_pine'
  | 'lodgepole_pine'
  | 'rocky_mountain_juniper'
  // Group 3 — PNW Native Hardwoods
  | 'bigleaf_maple'
  | 'bigleaf_maple_autumn'
  | 'red_alder'
  | 'red_alder_autumn'
  | 'garry_oak'
  | 'garry_oak_autumn'
  | 'california_red_oak'
  | 'california_red_oak_autumn'
  | 'arbutus'
  // Group 4 — Tall Broadleafs & Poplars
  | 'white_poplar'
  | 'white_poplar_autumn'
  | 'black_cottonwood'
  | 'black_cottonwood_autumn'
  | 'green_ash'
  | 'green_ash_autumn'
  | 'japanese_elm'
  | 'japanese_elm_autumn'
  | 'trembling_aspen'
  | 'trembling_aspen_autumn'
  | 'swedish_columnar_aspen'
  | 'swedish_columnar_aspen_autumn'
  | 'eucalyptus'
  | 'chokecherry'
  | 'chokecherry_leaves'
  | 'chokecherry_autumn'
  // Group 5 — Ornamental & Flowering Trees
  | 'lilac'
  | 'lilac_leaves'
  | 'lilac_autumn'
  | 'crabapple'
  | 'crabapple_leaves'
  | 'crabapple_autumn'
  | 'smoke_tree'
  | 'smoke_tree_leaves'
  | 'smoke_tree_autumn'
  | 'rhododendron'
  | 'rhododendron_leaves'
  | 'english_holly'
  // Group 6 — Coastal Town Ornamental Palms
  | 'windmill_palm'
  | 'windmill_palm_dead'
  | 'coconut_palm'
  | 'dragon_tree'
  | 'bottle_tree'
  | 'bottle_tree_autumn';

interface ConiferHabitProfile {
  /** Base pitch (rad) at lower crown: negative tilts UPWARD, positive droops DOWNWARD */
  pitchLow: number;
  /** Base pitch (rad) at upper crown */
  pitchHigh: number;
  /** Longitudinal curve at lower crown: negative curls tips UPWARD, positive droops tips DOWNWARD */
  archLow: number;
  /** Longitudinal curve at upper crown */
  archHigh: number;
  /** Sub-twig lift fraction at lower -> upper crown */
  twigLiftLow: number;
  twigLiftHigh: number;
  /** Card size multiplier (higher for airy lacy needles like hemlock) */
  cardScale: number;
  /** Optional drooping lacy underside sprays (Western Red Cedar / Hemlock) */
  drapeCountHigh?: number;
  drapePitch?: number;
  /** Optional cross-card count multiplier */
  crossCountHigh: number;
}

interface BroadleafHabitProfile {
  /** Number of primary outward/layered sprig fans on High quality */
  horizCountHigh: number;
  /** Number of upper-crown lifted accent sprigs on High quality */
  topCountHigh: number;
  /** Pitch range (rad) for primary outward fans: negative = upward, positive = drooping */
  pitchMin: number;
  pitchMax: number;
  /** Upper accent sprig pitch range (rad) */
  topPitchMin: number;
  topPitchMax: number;
  /** Card scale multiplier */
  cardScale: number;
  /** Longitudinal arch droop factor */
  archDroop: number;
  /** Vertical tier stagger spread */
  tierSpread: number;
  /** Optional pendulous hanging leaf drapes (e.g. Eucalyptus) */
  drapeCountHigh?: number;
  drapeLengthMul?: number;
  /** Optional 3D billowing puff orientation for feathery cloud/smoke blooms (eliminates flat side-on card layers) */
  volumetricPuff?: boolean;
  /** Optional height-weighted bloom/leaf-only interspersing (e.g. Common Lilac: greener lower limbs, lush upright blooms up top) */
  bloomDistribution?: {
    leafOnlySprigId: BotanicalSprigId;
    lowBloomChance: number;
    highBloomChance: number;
    /** Extra upward pitch offset (negative radians) applied to blooming flower panicles */
    bloomPitchLift?: number;
  };
}

interface SprigAssetConfig {
  id: BotanicalSprigId;
  anchor: 'bottom' | 'top';
  roughness: number;
  normalScale: number;
  sssStrength: number;
  flutterScale: number;
  alphaTest: number;
  /** Optional Pass-2 gossamer feather veil threshold (renders translucent wisps softly outside the opaque core) */
  softVeilCutoff?: number;
  tintPalette: string[];
  twigColor?: string;
  coniferHabit?: ConiferHabitProfile;
  broadleafHabit?: BroadleafHabitProfile;
}

const SPRIG_BASE: Record<string, SprigAssetConfig> = {
  japanese_maple: {
    id: 'japanese_maple',
    anchor: 'bottom',
    roughness: 0.66,
    normalScale: 0.55,
    sssStrength: 0.52,
    flutterScale: 1.05,
    alphaTest: 0.38,
    twigColor: '#4a302d',
    // Deep Bloodgood burgundy interior to luminous sunlit scarlet outer fans
    tintPalette: ['#ffffff', '#f2d8dc', '#ffe6df', '#e2bfc7', '#f7d5dc'],
  },
  douglas_fir: {
    id: 'douglas_fir',
    anchor: 'bottom',
    roughness: 0.82,
    normalScale: 0.65,
    sssStrength: 0.28,
    flutterScale: 0.62,
    alphaTest: 0.38,
    twigColor: '#4f3b2c',
    // Subtle Cascadia deep-emerald to sunlit spruce-green modulation
    tintPalette: ['#ffffff', '#eaf5e8', '#dfeedf', '#f4f8e6', '#d6e8d8'],
    coniferHabit: {
      pitchLow: -0.16,
      pitchHigh: -0.72,
      archLow: -0.22,
      archHigh: -0.36,
      twigLiftLow: 0.06,
      twigLiftHigh: 0.42,
      cardScale: 1.0,
      crossCountHigh: 6,
    },
  },
  grand_fir: {
    id: 'grand_fir',
    anchor: 'bottom',
    roughness: 0.74,
    normalScale: 0.65,
    sssStrength: 0.26,
    flutterScale: 0.58,
    alphaTest: 0.36,
    twigColor: '#584432',
    // Deep glossy emerald two-ranked true fir needles without washing to silver
    tintPalette: ['#e6f2e2', '#d8ead4', '#eef6e6', '#cde2cb', '#dfeedb'],
    coniferHabit: {
      // Flat comb-like horizontal-to-gently-drooping lower sprays lifting into a full spire
      pitchLow: 0.08,
      pitchHigh: -0.44,
      archLow: 0.14,
      archHigh: -0.18,
      twigLiftLow: -0.04,
      twigLiftHigh: 0.26,
      cardScale: 1.08,
      drapeCountHigh: 2,
      drapePitch: 0.32,
      crossCountHigh: 6,
    },
  },
  // Group 1 — Coastal Conifers
  western_red_cedar: {
    id: 'western_red_cedar',
    anchor: 'bottom',
    roughness: 0.78,
    normalScale: 0.58,
    sssStrength: 0.34,
    flutterScale: 0.78,
    alphaTest: 0.36,
    twigColor: '#5c3c2a',
    // Rich deep coastal rainforest cedar emerald & sunlit olive scale sprays
    tintPalette: ['#a6c096', '#9ab58a', '#b2ca9e', '#8eaa80', '#aec494'],
    coniferHabit: {
      // Sweeping J-curve: gentle horizontal-droop mid-bough with iconic upturned J-hook outer tips + lacy underside drapes
      pitchLow: 0.14,
      pitchHigh: -0.34,
      archLow: -0.26,
      archHigh: -0.32,
      twigLiftLow: -0.08,
      twigLiftHigh: 0.18,
      cardScale: 1.08,
      drapeCountHigh: 5,
      drapePitch: 0.58,
      crossCountHigh: 5,
    },
  },
  yellow_cedar: {
    id: 'yellow_cedar',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.58,
    sssStrength: 0.36,
    flutterScale: 0.96,
    alphaTest: 0.34,
    twigColor: '#787166',
    // Misty coastal blue-green & emerald sea-green weeping Nootka Cypress scale curtains
    tintPalette: ['#e2f0e8', '#d4e8df', '#ebf4ee', '#c8e0d6', '#dcece4'],
    coniferHabit: {
      // Steeply drooping, melted-wax weeping foliage curtains hanging from snow-shedding limbs
      pitchLow: 0.42,
      pitchHigh: 0.12,
      archLow: 0.54,
      archHigh: 0.32,
      twigLiftLow: -0.24,
      twigLiftHigh: -0.06,
      cardScale: 1.32,
      drapeCountHigh: 7,
      drapePitch: 0.96,
      crossCountHigh: 6,
    },
  },
  eastern_white_cedar: {
    id: 'eastern_white_cedar',
    anchor: 'bottom',
    roughness: 0.78,
    normalScale: 0.55,
    sssStrength: 0.16,
    flutterScale: 0.7,
    alphaTest: 0.36,
    twigColor: '#6a5340',
    // Yellow-green arborvitae scale fans. Pale tints wash the sprig out to silver.
    tintPalette: ['#c6d47a', '#b4c668', '#d0de88', '#a8ba5c', '#bcd070'],
    coniferHabit: {
      // Short flat sprays: nearly level lower fans, a mild lift into the narrow column
      pitchLow: 0.02,
      pitchHigh: -0.22,
      archLow: -0.08,
      archHigh: -0.18,
      twigLiftLow: 0.04,
      twigLiftHigh: 0.22,
      cardScale: 1.05,
      drapeCountHigh: 2,
      drapePitch: 0.28,
      crossCountHigh: 5,
    },
  },
  sitka_spruce: {
    id: 'sitka_spruce',
    anchor: 'bottom',
    roughness: 0.8,
    normalScale: 0.72,
    sssStrength: 0.24,
    flutterScale: 0.52,
    alphaTest: 0.38,
    twigColor: '#574636',
    // Crisp coastal glaucous blue-green spruce needles
    tintPalette: ['#cadbd8', '#bed2d0', '#d4e2de', '#b4c8c8', '#c6d8d4'],
    coniferHabit: {
      // Stiff rigid layered horizontal-to-upturned coastal spruce whorls
      pitchLow: -0.06,
      pitchHigh: -0.58,
      archLow: -0.14,
      archHigh: -0.24,
      twigLiftLow: 0.02,
      twigLiftHigh: 0.32,
      cardScale: 1.02,
      crossCountHigh: 7,
    },
  },
  western_hemlock: {
    id: 'western_hemlock',
    anchor: 'bottom',
    roughness: 0.76,
    normalScale: 0.52,
    sssStrength: 0.38,
    flutterScale: 0.92,
    alphaTest: 0.35,
    twigColor: '#4c3e32',
    // Soft feathery deep-to-bright emerald hemlock sprays
    tintPalette: ['#a4bf96', '#98b48c', '#b0ca9e', '#8da982', '#a8c298'],
    coniferHabit: {
      // Soft graceful drooping lacy sprays with nodding tips
      pitchLow: 0.24,
      pitchHigh: -0.16,
      archLow: 0.34,
      archHigh: 0.22,
      twigLiftLow: -0.14,
      twigLiftHigh: 0.04,
      cardScale: 1.18,
      drapeCountHigh: 4,
      drapePitch: 0.62,
      crossCountHigh: 5,
    },
  },
  western_yew: {
    id: 'western_yew',
    anchor: 'bottom',
    roughness: 0.84,
    normalScale: 0.64,
    sssStrength: 0.16,
    flutterScale: 0.74,
    alphaTest: 0.35,
    twigColor: '#5c3c2c',
    // Deep forest yellow-green yew needles with glowing scarlet arils; neutral-rich tint prevents washout while keeping berries red
    tintPalette: ['#aebaa6', '#a2b09a', '#b8c4b0', '#96a690', '#a8b6a0'],
    coniferHabit: {
      // Wide, open flat-to-gently-drooping feathery understory sprays
      pitchLow: 0.16,
      pitchHigh: -0.18,
      archLow: 0.26,
      archHigh: 0.1,
      twigLiftLow: -0.1,
      twigLiftHigh: 0.08,
      cardScale: 1.15,
      drapeCountHigh: 3,
      drapePitch: 0.48,
      crossCountHigh: 5,
    },
  },
  california_redwood: {
    id: 'california_redwood',
    anchor: 'bottom',
    roughness: 0.82,
    normalScale: 0.64,
    sssStrength: 0.28,
    flutterScale: 0.58,
    alphaTest: 0.36,
    twigColor: '#663626',
    // Deep lush fog-belt evergreen redwood sprays
    tintPalette: ['#ffffff', '#e4f0e4', '#d8e8dc', '#eef5e6', '#cddfd4'],
    coniferHabit: {
      // Wide, flat stately layered fog-belt horizontal sprays (gentle upper upsweep near spire)
      pitchLow: 0.08,
      pitchHigh: -0.34,
      archLow: 0.14,
      archHigh: -0.12,
      twigLiftLow: -0.04,
      twigLiftHigh: 0.2,
      cardScale: 1.12,
      crossCountHigh: 6,
    },
  },
  giant_sequoia: {
    id: 'giant_sequoia',
    anchor: 'bottom',
    roughness: 0.78,
    normalScale: 0.72,
    sssStrength: 0.28,
    flutterScale: 0.46,
    alphaTest: 0.35,
    twigColor: '#863c20',
    // Glaucous blue-green & silvery-sage Sierra scale foliage tufts
    tintPalette: ['#ebf4ee', '#dcece2', '#f2f7f2', '#cfe2d8', '#e2f0e8'],
    coniferHabit: {
      // Bold, dense, billowing upward-cupped monarch cloud tufts
      pitchLow: -0.05,
      pitchHigh: -0.54,
      archLow: 0.06,
      archHigh: -0.2,
      twigLiftLow: 0.06,
      twigLiftHigh: 0.36,
      cardScale: 1.24,
      crossCountHigh: 8,
    },
  },
  // Group 2 — Interior & Alpine Conifers
  ponderosa_pine: {
    id: 'ponderosa_pine',
    anchor: 'bottom',
    roughness: 0.8,
    normalScale: 0.68,
    sssStrength: 0.28,
    flutterScale: 0.58,
    alphaTest: 0.38,
    twigColor: '#6d432c',
    // Sun-warmed interior olive-pine green
    tintPalette: ['#c8d8b2', '#bcd0a6', '#d2dfb8', '#b0c69a', '#c4d4ac'],
    coniferHabit: {
      // Chunky sunlit long-needle tufts perched on sturdy spreading interior pine boughs
      pitchLow: -0.08,
      pitchHigh: -0.52,
      archLow: -0.18,
      archHigh: -0.28,
      twigLiftLow: 0.04,
      twigLiftHigh: 0.34,
      cardScale: 1.04,
      crossCountHigh: 7,
    },
  },
  western_larch: {
    id: 'western_larch',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.55,
    sssStrength: 0.44,
    flutterScale: 0.95,
    alphaTest: 0.36,
    twigColor: '#5a4332',
    // Fresh summer green larch needles. Autumn gold lives on western_larch_autumn.
    tintPalette: ['#c8e09a', '#b6d484', '#d4e8a8', '#a8c878', '#c2dc96'],
    coniferHabit: {
      // Airy feathery golden larch spire tiers
      pitchLow: 0.08,
      pitchHigh: -0.38,
      archLow: 0.14,
      archHigh: -0.1,
      twigLiftLow: -0.06,
      twigLiftHigh: 0.18,
      cardScale: 1.18,
      crossCountHigh: 6,
    },
  },
  blue_spruce: {
    id: 'blue_spruce',
    anchor: 'bottom',
    roughness: 0.76,
    normalScale: 0.76,
    sssStrength: 0.22,
    flutterScale: 0.46,
    alphaTest: 0.36,
    twigColor: '#5c4b3b',
    // Distinct glacier-blue & silvery powder-teal Colorado Blue Spruce needles
    tintPalette: ['#c4dce6', '#b8d4e0', '#d0e4ec', '#aecad8', '#c0d9e4'],
    coniferHabit: {
      // Dense stiff formal symmetrical spruce whorls with upturned needle tips
      pitchLow: -0.04,
      pitchHigh: -0.58,
      archLow: -0.12,
      archHigh: -0.22,
      twigLiftLow: 0.02,
      twigLiftHigh: 0.32,
      cardScale: 1.28,
      crossCountHigh: 9,
    },
  },
  engelmann_spruce: {
    id: 'engelmann_spruce',
    anchor: 'bottom',
    roughness: 0.78,
    normalScale: 0.7,
    sssStrength: 0.2,
    flutterScale: 0.4,
    alphaTest: 0.36,
    twigColor: '#5a4636',
    // Short sharp blue-green Engelmann needles, kept close to the photograph
    tintPalette: ['#7f9e86', '#6e9078', '#8aab90', '#62866c', '#769882'],
    coniferHabit: {
      // Narrow spire: drooping lower branchlets, shorter rising tips
      pitchLow: 0.2,
      pitchHigh: -0.22,
      archLow: 0.16,
      archHigh: -0.06,
      twigLiftLow: -0.12,
      twigLiftHigh: 0.08,
      cardScale: 1.05,
      crossCountHigh: 6,
    },
  },
  black_spruce: {
    id: 'black_spruce',
    anchor: 'bottom',
    roughness: 0.78,
    normalScale: 0.72,
    sssStrength: 0.18,
    flutterScale: 0.36,
    alphaTest: 0.38,
    twigColor: '#4a3c30',
    // Short blunt blue-green black spruce needles, held close to the photograph
    tintPalette: ['#8ea898', '#7f9b8a', '#9bb5a4', '#738f7e', '#86a090'],
    coniferHabit: {
      // Narrow club: short needles packed on slightly drooping branchlets
      pitchLow: 0.08,
      pitchHigh: -0.16,
      archLow: 0.04,
      archHigh: -0.08,
      twigLiftLow: -0.08,
      twigLiftHigh: 0.04,
      cardScale: 0.78,
      crossCountHigh: 8,
    },
  },
  norfolk_island_pine: {
    id: 'norfolk_island_pine',
    anchor: 'bottom',
    roughness: 0.7,
    normalScale: 0.48,
    sssStrength: 0.2,
    flutterScale: 0.28,
    alphaTest: 0.36,
    twigColor: '#6a5a48',
    // Bright awl-leaved combs. The photograph is already the green; keep the multiply close to it.
    tintPalette: ['#d5e6cc', '#c9dec0', '#e0eed6', '#bdd4b4', '#d0e4c8'],
    coniferHabit: {
      pitchLow: -0.08,
      pitchHigh: -0.22,
      archLow: 0.02,
      archHigh: 0.04,
      twigLiftLow: 0.04,
      twigLiftHigh: 0.1,
      cardScale: 1.05,
      crossCountHigh: 2,
    },
  },
  western_white_pine: {
    id: 'western_white_pine',
    anchor: 'bottom',
    roughness: 0.76,
    normalScale: 0.54,
    sssStrength: 0.34,
    flutterScale: 0.85,
    alphaTest: 0.34,
    twigColor: '#544a42',
    // Soft silvery blue-green 5-needle white pine plumes
    tintPalette: ['#bfd4c8', '#b2cabf', '#cadcd0', '#a7c0b5', '#c2d6ca'],
    coniferHabit: {
      // Graceful horizontal airy layered pine plumes
      pitchLow: 0.06,
      pitchHigh: -0.34,
      archLow: 0.14,
      archHigh: -0.1,
      twigLiftLow: -0.02,
      twigLiftHigh: 0.22,
      cardScale: 1.32,
      crossCountHigh: 7,
    },
  },
  lodgepole_pine: {
    id: 'lodgepole_pine',
    anchor: 'bottom',
    roughness: 0.76,
    normalScale: 0.66,
    sssStrength: 0.28,
    flutterScale: 0.48,
    alphaTest: 0.38,
    twigColor: '#5a4634',
    // Short twisted yellow-green paired needles, held close to the photograph
    tintPalette: ['#eef6d8', '#e4f0c4', '#f4f8e2', '#dceab4', '#e8f2cc'],
    coniferHabit: {
      // Narrow pole: short horizontal-to-upswept needle tufts, not long pine plumes
      pitchLow: -0.04,
      pitchHigh: -0.46,
      archLow: -0.08,
      archHigh: -0.18,
      twigLiftLow: 0.02,
      twigLiftHigh: 0.22,
      cardScale: 0.96,
      crossCountHigh: 6,
    },
  },
  rocky_mountain_juniper: {
    id: 'rocky_mountain_juniper',
    anchor: 'bottom',
    roughness: 0.86,
    normalScale: 0.62,
    sssStrength: 0.12,
    flutterScale: 0.62,
    alphaTest: 0.36,
    twigColor: '#7a5238',
    // Glaucous blue-green scale foliage with frosty powder-blue berry cones; deeper tint prevents bright-sun washout
    tintPalette: ['#7ea49a', '#70968c', '#8ab0a4', '#668a82', '#789e94'],
    coniferHabit: {
      // Compact, feathery ascending dryland juniper sprays
      pitchLow: 0.04,
      pitchHigh: -0.34,
      archLow: -0.1,
      archHigh: -0.22,
      twigLiftLow: 0.02,
      twigLiftHigh: 0.26,
      cardScale: 1.08,
      drapeCountHigh: 2,
      drapePitch: 0.32,
      crossCountHigh: 6,
    },
  },
  // Group 3 — PNW Native Hardwoods
  bigleaf_maple: {
    id: 'bigleaf_maple',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.55,
    sssStrength: 0.44,
    flutterScale: 0.92,
    alphaTest: 0.38,
    twigColor: '#56473a',
    // Lush Cascadia emerald & warm early-gold dappled maple canopy
    tintPalette: ['#d8e6cc', '#cedec2', '#e4ecd2', '#c4d6b8', '#e6e4be'],
    broadleafHabit: {
      horizCountHigh: 13,
      topCountHigh: 8,
      pitchMin: -0.28,
      pitchMax: 0.24,
      topPitchMin: -0.92,
      topPitchMax: -0.45,
      cardScale: 1.02,
      archDroop: 0.2,
      tierSpread: 0.26,
    },
  },
  red_alder: {
    id: 'red_alder',
    anchor: 'bottom',
    roughness: 0.74,
    normalScale: 0.55,
    sssStrength: 0.4,
    flutterScale: 1.05,
    alphaTest: 0.36,
    twigColor: '#6d665c',
    // Fresh riparian forest emerald & sunlit leaf-green
    tintPalette: ['#cde0c4', '#c2d8ba', '#d8e6cc', '#b8cfb2', '#d2e2c4'],
    broadleafHabit: {
      horizCountHigh: 13,
      topCountHigh: 8,
      pitchMin: -0.38,
      pitchMax: 0.14,
      topPitchMin: -1.02,
      topPitchMax: -0.52,
      cardScale: 1.12,
      archDroop: 0.16,
      tierSpread: 0.3,
    },
  },
  garry_oak: {
    id: 'garry_oak',
    anchor: 'bottom',
    roughness: 0.74,
    normalScale: 0.62,
    sssStrength: 0.3,
    flutterScale: 0.78,
    alphaTest: 0.38,
    twigColor: '#76736a',
    // Rich deep coastal savanna oak olive-emerald (stately dark canopy silhouetted against coastal sky)
    tintPalette: ['#a4be8c', '#96b280', '#b2c898', '#8aa676', '#a8bc88'],
    broadleafHabit: {
      horizCountHigh: 12,
      topCountHigh: 7,
      pitchMin: -0.26,
      pitchMax: 0.24,
      topPitchMin: -0.9,
      topPitchMax: -0.44,
      cardScale: 1.0,
      archDroop: 0.16,
      tierSpread: 0.24,
    },
  },
  california_red_oak: {
    id: 'california_red_oak',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.66,
    sssStrength: 0.14,
    flutterScale: 0.48,
    alphaTest: 0.38,
    twigColor: '#6a645c',
    // Deep glossy coast-live-oak green. A light tint blows the leaf highlights out to silver.
    tintPalette: ['#6a9444', '#5c8638', '#769e4e', '#4e7630', '#628c3c'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 8,
      pitchMin: -0.16,
      pitchMax: 0.18,
      topPitchMin: -0.78,
      topPitchMax: -0.36,
      cardScale: 0.9,
      archDroop: 0.1,
      tierSpread: 0.18,
    },
  },
  california_red_oak_autumn: {
    id: 'california_red_oak_autumn',
    anchor: 'bottom',
    roughness: 0.62,
    normalScale: 0.68,
    sssStrength: 0.28,
    flutterScale: 0.5,
    alphaTest: 0.38,
    twigColor: '#6e5844',
    // Russet, bronze, and dull gold on the same stiff live-oak leaves
    tintPalette: ['#e2b56a', '#d49248', '#c46a32', '#edd6a0', '#a85a28'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 8,
      pitchMin: -0.16,
      pitchMax: 0.18,
      topPitchMin: -0.78,
      topPitchMax: -0.36,
      cardScale: 0.9,
      archDroop: 0.1,
      tierSpread: 0.18,
    },
  },
  arbutus: {
    id: 'arbutus',
    anchor: 'bottom',
    roughness: 0.74,
    normalScale: 0.56,
    sssStrength: 0.22,
    flutterScale: 0.7,
    alphaTest: 0.38,
    twigColor: '#8f472e',
    // Authentic Pacific Madrone dark coastal evergreen oval leaves (berry-free, leathery sheen without white glare)
    tintPalette: ['#b4cca8', '#aac49e', '#c0d6b2', '#9eb894', '#b8cea8'],
    broadleafHabit: {
      horizCountHigh: 10,
      topCountHigh: 6,
      pitchMin: -0.34,
      pitchMax: 0.18,
      topPitchMin: -0.9,
      topPitchMax: -0.44,
      cardScale: 0.96,
      archDroop: 0.14,
      tierSpread: 0.24,
    },
  },
  // Group 4 — Tall Broadleafs & Poplars
  white_poplar: {
    id: 'white_poplar',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.52,
    sssStrength: 0.32,
    flutterScale: 1.32,
    alphaTest: 0.36,
    twigColor: '#8d8c84',
    // Shimmering deep emerald + silvery-white poplar undersides (gentle tint avoids blown-out white)
    tintPalette: ['#dfe6e0', '#d4ded8', '#e6ece4', '#cbd8d2', '#dce4de'],
    broadleafHabit: {
      horizCountHigh: 13,
      topCountHigh: 8,
      pitchMin: -0.42,
      pitchMax: 0.14,
      topPitchMin: -1.04,
      topPitchMax: -0.52,
      cardScale: 1.04,
      archDroop: 0.16,
      tierSpread: 0.3,
    },
  },
  black_cottonwood: {
    id: 'black_cottonwood',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.5,
    sssStrength: 0.28,
    flutterScale: 1.12,
    alphaTest: 0.36,
    twigColor: '#5c5148',
    // Dark glossy summer blades with a pale underside. Autumn yellow lives on black_cottonwood_autumn.
    tintPalette: ['#c8d4bc', '#f2f4ee', '#b4c6a6', '#e6ece4', '#d0dcc6'],
    broadleafHabit: {
      horizCountHigh: 24,
      topCountHigh: 14,
      pitchMin: -0.28,
      pitchMax: 0.16,
      topPitchMin: -0.86,
      topPitchMax: -0.4,
      cardScale: 0.32,
      archDroop: 0.12,
      tierSpread: 0.26,
    },
  },
  green_ash: {
    id: 'green_ash',
    anchor: 'bottom',
    roughness: 0.7,
    normalScale: 0.52,
    sssStrength: 0.32,
    flutterScale: 0.95,
    alphaTest: 0.36,
    twigColor: '#6a6056',
    // Medium green compound leaves. Clear yellow lives on green_ash_autumn.
    tintPalette: ['#b7c9a4', '#c6d4b4', '#a8bc96', '#d2dcc6', '#9aaf88'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 8,
      pitchMin: -0.22,
      pitchMax: 0.18,
      topPitchMin: -0.9,
      topPitchMax: -0.42,
      cardScale: 0.7,
      archDroop: 0.08,
      tierSpread: 0.22,
    },
  },
  japanese_elm: {
    id: 'japanese_elm',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.52,
    sssStrength: 0.3,
    flutterScale: 0.9,
    alphaTest: 0.36,
    twigColor: '#5c4a3c',
    // Dark double-toothed elm leaves. Clear yellow lives on japanese_elm_autumn.
    tintPalette: ['#b4c8a4', '#a6bc96', '#c2d2b4', '#98b088', '#b8c8a8'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 8,
      pitchMin: -0.2,
      pitchMax: 0.16,
      topPitchMin: -0.88,
      topPitchMax: -0.42,
      cardScale: 0.62,
      archDroop: 0.1,
      tierSpread: 0.22,
    },
  },
  trembling_aspen: {
    id: 'trembling_aspen',
    anchor: 'bottom',
    roughness: 0.64,
    normalScale: 0.45,
    sssStrength: 0.46,
    flutterScale: 1.65,
    alphaTest: 0.35,
    twigColor: '#b5b0a2',
    // Fresh summer green aspen coins. Autumn gold lives on trembling_aspen_autumn.
    tintPalette: ['#d4e8c4', '#c6deb4', '#e0f0d0', '#b8d4a8', '#cfe6bc'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 9,
      pitchMin: -0.46,
      pitchMax: 0.12,
      topPitchMin: -1.06,
      topPitchMax: -0.55,
      cardScale: 1.18,
      archDroop: 0.14,
      tierSpread: 0.32,
    },
  },
  swedish_columnar_aspen: {
    id: 'swedish_columnar_aspen',
    anchor: 'bottom',
    roughness: 0.66,
    normalScale: 0.48,
    sssStrength: 0.34,
    flutterScale: 1.45,
    alphaTest: 0.36,
    twigColor: '#b7b3a4',
    // Small round European-aspen coins. Autumn yellow lives on swedish_columnar_aspen_autumn.
    tintPalette: ['#b7d48a', '#a6c878', '#c4e09a', '#98bc6c', '#b0d080'],
    broadleafHabit: {
      horizCountHigh: 12,
      topCountHigh: 7,
      pitchMin: -0.55,
      pitchMax: 0.08,
      topPitchMin: -1.1,
      topPitchMax: -0.6,
      cardScale: 0.96,
      archDroop: 0.08,
      tierSpread: 0.22,
    },
  },
  eucalyptus: {
    id: 'eucalyptus',
    anchor: 'top',
    roughness: 0.7,
    normalScale: 0.52,
    sssStrength: 0.34,
    flutterScale: 1.38,
    alphaTest: 0.35,
    twigColor: '#a69e8e',
    // Powdery silver-blue & coastal sage-eucalyptus pendulous sickle leaves
    tintPalette: ['#b7d0cb', '#a8c4c0', '#c2d8d2', '#9bb8b6', '#b0ccc6'],
    broadleafHabit: {
      // Adult blue-gum sprays are narrow sickle leaves, not willow-sized banners.
      horizCountHigh: 16,
      topCountHigh: 9,
      pitchMin: 0.16,
      pitchMax: 0.52,
      topPitchMin: 0.04,
      topPitchMax: 0.36,
      cardScale: 0.82,
      archDroop: 0.3,
      tierSpread: 0.22,
      drapeCountHigh: 13,
      drapeLengthMul: 1.18,
    },
  },
  chokecherry: {
    id: 'chokecherry',
    anchor: 'bottom',
    roughness: 0.68,
    normalScale: 0.54,
    sssStrength: 0.34,
    flutterScale: 0.96,
    alphaTest: 0.36,
    twigColor: '#5b3f36',
    // Deep cherry-green leaves with creamy-white racemes & ruby chokecherries
    tintPalette: ['#e2e8de', '#d8e2d4', '#ebf0e4', '#d0dccb', '#e4eadc'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 9,
      pitchMin: -0.32,
      pitchMax: 0.2,
      topPitchMin: -0.94,
      topPitchMax: -0.46,
      cardScale: 1.12,
      archDroop: 0.18,
      tierSpread: 0.28,
      bloomDistribution: {
        leafOnlySprigId: 'chokecherry_leaves',
        lowBloomChance: 0.18,
        highBloomChance: 0.78,
        bloomPitchLift: -0.22,
      },
    },
  },
  chokecherry_leaves: {
    id: 'chokecherry_leaves',
    anchor: 'bottom',
    roughness: 0.7,
    normalScale: 0.52,
    sssStrength: 0.34,
    flutterScale: 1.0,
    alphaTest: 0.36,
    twigColor: '#5b3f36',
    // Lush serrated emerald-green cherry foliage for lower branches & inner crown
    tintPalette: ['#d6e6ce', '#cadec2', '#e0eed6', '#bed4b8', '#d2e2ca'],
  },
  // Group 5 — Ornamental & Flowering Trees
  lilac: {
    id: 'lilac',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.56,
    sssStrength: 0.36,
    flutterScale: 0.92,
    alphaTest: 0.38,
    twigColor: '#5c4e44',
    // Fragrant lavender-violet panicles & heart-shaped emerald leaves
    tintPalette: ['#ede4f6', '#e4d8f2', '#f4ecf9', '#dccced', '#eae0f4'],
    broadleafHabit: {
      horizCountHigh: 13,
      topCountHigh: 10,
      pitchMin: -0.42,
      pitchMax: 0.16,
      topPitchMin: -1.18,
      topPitchMax: -0.68,
      cardScale: 1.0,
      archDroop: 0.12,
      tierSpread: 0.25,
      bloomDistribution: {
        leafOnlySprigId: 'lilac_leaves',
        lowBloomChance: 0.16,
        highBloomChance: 0.86,
        bloomPitchLift: -0.34,
      },
    },
  },
  lilac_leaves: {
    id: 'lilac_leaves',
    anchor: 'bottom',
    roughness: 0.74,
    normalScale: 0.54,
    sssStrength: 0.34,
    flutterScale: 0.96,
    alphaTest: 0.38,
    twigColor: '#5c4e44',
    // Lush heart-shaped pure green lilac foliage framing the blooms & lower branches
    tintPalette: ['#d4e8c8', '#c8e0bc', '#def0d0', '#bcd6b2', '#d0e4c4'],
  },
  crabapple: {
    id: 'crabapple',
    anchor: 'bottom',
    roughness: 0.7,
    normalScale: 0.5,
    sssStrength: 0.34,
    flutterScale: 0.9,
    alphaTest: 0.36,
    twigColor: '#5c4638',
    // Blush-white blossom clusters. Green leaves live on crabapple_leaves; yellow on crabapple_autumn.
    tintPalette: ['#f6e4ea', '#f3d5e0', '#f8eef2', '#f0c8d4', '#f7e8ee'],
    broadleafHabit: {
      horizCountHigh: 13,
      topCountHigh: 8,
      pitchMin: -0.24,
      pitchMax: 0.18,
      topPitchMin: -0.96,
      topPitchMax: -0.48,
      cardScale: 0.78,
      archDroop: 0.1,
      tierSpread: 0.22,
      bloomDistribution: {
        leafOnlySprigId: 'crabapple_leaves',
        lowBloomChance: 0.2,
        highBloomChance: 0.84,
        bloomPitchLift: -0.2,
      },
    },
  },
  crabapple_leaves: {
    id: 'crabapple_leaves',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.52,
    sssStrength: 0.32,
    flutterScale: 0.94,
    alphaTest: 0.36,
    twigColor: '#5c4638',
    // Simple oval serrated apple leaves for the lower crown
    tintPalette: ['#c5d8b4', '#b7cca6', '#d2e2c4', '#a8c098', '#c0d4b0'],
  },
  smoke_tree: {
    id: 'smoke_tree',
    anchor: 'bottom',
    roughness: 0.88,
    normalScale: 0.30,
    sssStrength: 0.34,
    flutterScale: 1.15,
    alphaTest: 0.62,
    softVeilCutoff: 0.62,
    twigColor: '#4c2c38',
    // Rich raspberry-crimson & dusty wine-rose billowing Cotinus smoke plumes
    tintPalette: ['#dc9cb2', '#cd87a0', '#e6a9be', '#bf7792', '#d590a8'],
    broadleafHabit: {
      horizCountHigh: 12,
      topCountHigh: 11,
      pitchMin: -0.34,
      pitchMax: 0.22,
      topPitchMin: -1.12,
      topPitchMax: -0.44,
      cardScale: 1.18,
      archDroop: 0.14,
      tierSpread: 0.34,
      volumetricPuff: true,
      bloomDistribution: {
        leafOnlySprigId: 'smoke_tree_leaves',
        lowBloomChance: 0.36,
        highBloomChance: 0.88,
        bloomPitchLift: -0.18,
      },
    },
  },
  smoke_tree_leaves: {
    id: 'smoke_tree_leaves',
    anchor: 'bottom',
    roughness: 0.72,
    normalScale: 0.52,
    sssStrength: 0.34,
    flutterScale: 1.02,
    alphaTest: 0.36,
    twigColor: '#4c2c38',
    // Deep Royal Purple rounded plum-burgundy leaves peeking through interior pockets & lower forks
    tintPalette: ['#dfc2d0', '#d2b2c2', '#e8ccd8', '#c6a4b6', '#dab8c8'],
  },
  rhododendron: {
    id: 'rhododendron',
    anchor: 'bottom',
    roughness: 0.64,
    normalScale: 0.6,
    sssStrength: 0.26,
    flutterScale: 0.68,
    alphaTest: 0.38,
    twigColor: '#564538',
    // Glossy evergreen rosettes crowned with vivid magenta-rose floral trusses
    tintPalette: ['#e6e2e6', '#dcd6dc', '#eeeaf0', '#d2ccd4', '#e4dee4'],
    broadleafHabit: {
      horizCountHigh: 11,
      topCountHigh: 7,
      pitchMin: -0.36,
      pitchMax: 0.18,
      topPitchMin: -0.96,
      topPitchMax: -0.46,
      cardScale: 0.96,
      archDroop: 0.16,
      tierSpread: 0.24,
      bloomDistribution: {
        leafOnlySprigId: 'rhododendron_leaves',
        lowBloomChance: 0.16,
        highBloomChance: 0.78,
        bloomPitchLift: -0.22,
      },
    },
  },
  english_holly: {
    id: 'english_holly',
    anchor: 'bottom',
    roughness: 0.76,
    normalScale: 0.54,
    sssStrength: 0.12,
    flutterScale: 0.58,
    alphaTest: 0.36,
    twigColor: '#4c5238',
    // Restrained dark-neutral tints prevent sunlit specular silvering while keeping crimson berries vivid
    tintPalette: ['#c4ccc0', '#b8c2b4', '#ccd4c8', '#aeb8aa', '#bec8ba'],
    broadleafHabit: {
      horizCountHigh: 28,
      topCountHigh: 16,
      pitchMin: -0.34,
      pitchMax: 0.16,
      topPitchMin: -0.92,
      topPitchMax: -0.44,
      cardScale: 0.27,
      archDroop: 0.12,
      tierSpread: 0.24,
    },
  },
  rhododendron_leaves: {
    id: 'rhododendron_leaves',
    anchor: 'bottom',
    roughness: 0.58,
    normalScale: 0.62,
    sssStrength: 0.22,
    flutterScale: 0.64,
    alphaTest: 0.38,
    twigColor: '#564538',
    // Glossy dark evergreen leathery rhododendron leaf whorls for lower/shaded limbs
    tintPalette: ['#d8e2d8', '#cedace', '#e0eae0', '#c4d2c4', '#d4ded4'],
  },
  weeping_willow: {
    id: 'weeping_willow',
    anchor: 'top',
    roughness: 0.7,
    normalScale: 0.48,
    sssStrength: 0.42,
    flutterScale: 1.45,
    alphaTest: 0.36,
    twigColor: '#5b563c',
    // Rich natural willow-olive & sunlit chartreuse-sage (avoids washed-out neon look)
    tintPalette: ['#e6eed0', '#dce8c2', '#edf2d6', '#d1e1b6', '#f2f3d4'],
  },
  weeping_birch: {
    id: 'weeping_birch',
    anchor: 'top',
    roughness: 0.66,
    normalScale: 0.48,
    sssStrength: 0.36,
    flutterScale: 1.55,
    alphaTest: 0.34,
    twigColor: '#dedcd3',
    // Vibrant luminous spring-summer cutleaf birch emerald & sunlit chartreuse
    tintPalette: ['#8ec65a', '#7eb84c', '#9cd164', '#72ab42', '#94cc5e'],
  },
  weeping_birch_autumn: {
    id: 'weeping_birch_autumn',
    anchor: 'top',
    roughness: 0.64,
    normalScale: 0.48,
    sssStrength: 0.46,
    flutterScale: 1.58,
    alphaTest: 0.34,
    twigColor: '#e2e0d7',
    // Rich butter-gold & sunlit amber autumn weeping birch curtains
    tintPalette: ['#ffe89a', '#f7d56e', '#ffdf82', '#ecc454', '#fae08c'],
  },
  paper_birch: {
    id: 'paper_birch',
    anchor: 'bottom',
    roughness: 0.7,
    normalScale: 0.5,
    sssStrength: 0.3,
    flutterScale: 1.15,
    alphaTest: 0.36,
    twigColor: '#6a5344',
    // Medium-green triangular leaves. Clear yellow lives on paper_birch_autumn.
    tintPalette: ['#c5d6a8', '#b4c896', '#d2e2b8', '#a8bc88', '#c8d8b0'],
    broadleafHabit: {
      horizCountHigh: 14,
      topCountHigh: 8,
      pitchMin: -0.22,
      pitchMax: 0.16,
      topPitchMin: -0.88,
      topPitchMax: -0.42,
      cardScale: 0.72,
      archDroop: 0.08,
      tierSpread: 0.22,
    },
  },
  deadwood: {
    id: 'deadwood',
    anchor: 'bottom',
    roughness: 0.92,
    normalScale: 0.85,
    sssStrength: 0.05,
    flutterScale: 0.35,
    alphaTest: 0.38,
    tintPalette: ['#ffffff', '#ede4d8', '#e3d8c9', '#d8cbb8'],
  },
  deadwood_conifer: {
    id: 'deadwood_conifer',
    anchor: 'bottom',
    roughness: 0.92,
    normalScale: 0.88,
    sssStrength: 0.06,
    flutterScale: 0.32,
    alphaTest: 0.38,
    tintPalette: ['#ffffff', '#f2e4d6', '#e6d6c4', '#dbcab6'],
  },
  windmill_palm: {
    id: 'windmill_palm',
    anchor: 'bottom',
    roughness: 0.54,
    normalScale: 0.82,
    sssStrength: 0.44,
    flutterScale: 0.72,
    alphaTest: 0.34,
    twigColor: '#4e6328',
    // Rich coastal BC Trachycarpus greens: deep glossy emerald, sunlit olive-lime, slightly sun-bronzed lower fans
    tintPalette: ['#f4f8e8', '#e6f0d4', '#eef5dc', '#dce8c6', '#f2e8be'],
  },
  windmill_palm_dead: {
    id: 'windmill_palm_dead',
    anchor: 'bottom',
    roughness: 0.92,
    normalScale: 0.92,
    sssStrength: 0.06,
    flutterScale: 0.44,
    alphaTest: 0.34,
    twigColor: '#69533a',
    // Weathered coastal chestnut-taupe & sun-bleached straw dead palm skirt fronds
    tintPalette: ['#c4ae90', '#b59d7e', '#a89072', '#9c866b', '#cbb696'],
  },
  coconut_palm: {
    id: 'coconut_palm',
    anchor: 'bottom',
    roughness: 0.5,
    normalScale: 0.86,
    sssStrength: 0.42,
    flutterScale: 0.84,
    alphaTest: 0.34,
    twigColor: '#7a8a38',
    // Keep the photo's tropical green; a pale wash turns pinnate leaflets chalky
    tintPalette: ['#f4f8e6', '#e8f0d0', '#f0f5dc', '#dce8c2', '#f3ecc0'],
  },
  dragon_tree: {
    id: 'dragon_tree',
    anchor: 'bottom',
    roughness: 0.84,
    normalScale: 0.62,
    sssStrength: 0.14,
    flutterScale: 0.28,
    alphaTest: 0.36,
    twigColor: '#a69f92',
    // Dusty matte glaucous blue-green & arid olive-sage Dracaena sword rosettes
    tintPalette: ['#a8ba9e', '#9ab092', '#b4c4aa', '#8ea488', '#a2b498'],
  },
  bottle_tree: {
    id: 'bottle_tree',
    anchor: 'bottom',
    roughness: 0.64,
    normalScale: 0.54,
    sssStrength: 0.24,
    flutterScale: 0.58,
    alphaTest: 0.36,
    twigColor: '#b59f94',
    // Keep near-white so glossy dark-green spoon leaves and rosy-pink desert-rose blooms stay true to photo
    tintPalette: ['#f4f2f0', '#eae6e2', '#f8f6f4', '#e4dfd9', '#f0ece8'],
  },
};

function autumnFrom(
  base: SprigAssetConfig,
  id: BotanicalSprigId,
  tintPalette: string[]
): SprigAssetConfig {
  const broadleafHabit = base.broadleafHabit ? { ...base.broadleafHabit } : undefined;
  if (broadleafHabit) {
    delete broadleafHabit.bloomDistribution;
    delete broadleafHabit.volumetricPuff;
  }
  return {
    id,
    anchor: base.anchor,
    roughness: base.roughness,
    normalScale: base.normalScale,
    sssStrength: Math.min(0.55, base.sssStrength + 0.06),
    flutterScale: base.flutterScale,
    alphaTest: base.alphaTest,
    twigColor: base.twigColor,
    tintPalette,
    broadleafHabit,
    coniferHabit: base.coniferHabit ? { ...base.coniferHabit } : undefined,
  };
}

export const SPRIG_CONFIGS: Record<BotanicalSprigId, SprigAssetConfig> = {
  ...(SPRIG_BASE as Record<BotanicalSprigId, SprigAssetConfig>),
  bigleaf_maple_autumn: autumnFrom(SPRIG_BASE.bigleaf_maple, 'bigleaf_maple_autumn', ['#f0b15a', '#e07a32', '#f6c84a', '#d4532a', '#f2d06a']),
  red_alder_autumn: autumnFrom(SPRIG_BASE.red_alder, 'red_alder_autumn', ['#f3dc78', '#e8cc62', '#f8e48a', '#d8b84e', '#f0d470']),
  weeping_willow_autumn: autumnFrom(SPRIG_BASE.weeping_willow, 'weeping_willow_autumn', ['#f0d56a', '#e4c454', '#f6e078', '#d4b246', '#ecd060']),
  japanese_maple_autumn: autumnFrom(SPRIG_BASE.japanese_maple, 'japanese_maple_autumn', ['#ff6a3c', '#f04828', '#ff8a48', '#e03020', '#ffb05a']),
  lilac_autumn: autumnFrom(SPRIG_BASE.lilac, 'lilac_autumn', ['#f0d15a', '#e4c044', '#f6de72', '#d4ae38', '#ecd060']),
  crabapple_autumn: autumnFrom(SPRIG_BASE.crabapple, 'crabapple_autumn', ['#e8b84a', '#f0cc62', '#d4923a', '#f6d878', '#c47a32']),
  smoke_tree_autumn: autumnFrom(
    {
      ...SPRIG_BASE.smoke_tree_leaves,
      anchor: SPRIG_BASE.smoke_tree.anchor,
      broadleafHabit: SPRIG_BASE.smoke_tree.broadleafHabit,
    },
    'smoke_tree_autumn',
    ['#e25a28', '#a83238', '#f07830', '#8a2830', '#d04820']
  ),
  white_poplar_autumn: autumnFrom(SPRIG_BASE.white_poplar, 'white_poplar_autumn', ['#f4e4a4', '#efe8dc', '#f8d878', '#e6e0d4', '#f2d060']),
  black_cottonwood_autumn: autumnFrom(SPRIG_BASE.black_cottonwood, 'black_cottonwood_autumn', ['#f0d45c', '#efe8d8', '#f6e070', '#e4c848', '#f8e898']),
  green_ash_autumn: autumnFrom(SPRIG_BASE.green_ash, 'green_ash_autumn', ['#e8c24a', '#f0d060', '#dcb43c', '#f4dc78', '#c9a030']),
  japanese_elm_autumn: autumnFrom(SPRIG_BASE.japanese_elm, 'japanese_elm_autumn', ['#e8c24a', '#f0d060', '#dcb43c', '#f6e070', '#c9a030']),
  paper_birch_autumn: autumnFrom(SPRIG_BASE.paper_birch, 'paper_birch_autumn', ['#f0d45c', '#f6e070', '#e8c848', '#f8e898', '#e4c040']),
  garry_oak_autumn: autumnFrom(SPRIG_BASE.garry_oak, 'garry_oak_autumn', ['#c4843c', '#a86830', '#d4a050', '#8a5428', '#e0b868']),
  chokecherry_autumn: autumnFrom(SPRIG_BASE.chokecherry, 'chokecherry_autumn', ['#e25828', '#d43c22', '#f07838', '#c03018', '#e88840']),
  trembling_aspen_autumn: autumnFrom(SPRIG_BASE.trembling_aspen, 'trembling_aspen_autumn', ['#f0d68c', '#e6c87a', '#f6df98', '#dab96b', '#ecd084']),
  swedish_columnar_aspen_autumn: autumnFrom(SPRIG_BASE.swedish_columnar_aspen, 'swedish_columnar_aspen_autumn', ['#f2dc6a', '#e8cc4e', '#f8e880', '#d8b83c', '#f0d45c']),
  western_larch_autumn: autumnFrom(SPRIG_BASE.western_larch, 'western_larch_autumn', ['#e6c47e', '#f0cf88', '#d8b46e', '#f5d896', '#cca660']),
  weeping_birch_autumn: SPRIG_BASE.weeping_birch_autumn,
  california_red_oak_autumn: SPRIG_BASE.california_red_oak_autumn,
  bottle_tree_autumn: autumnFrom(SPRIG_BASE.bottle_tree, 'bottle_tree_autumn', ['#f4d482', '#e8b65c', '#f8df96', '#dca04c', '#ecc66c']),
};

const AUTUMN_SPRIG: Partial<Record<SpeciesId, BotanicalSprigId>> = {
  bigleaf_maple: 'bigleaf_maple_autumn',
  red_alder: 'red_alder_autumn',
  weeping_willow: 'weeping_willow_autumn',
  weeping_birch: 'weeping_birch_autumn',
  paper_birch: 'paper_birch_autumn',
  japanese_maple: 'japanese_maple_autumn',
  lilac: 'lilac_autumn',
  crabapple: 'crabapple_autumn',
  smoke_tree: 'smoke_tree_autumn',
  white_poplar: 'white_poplar_autumn',
  black_cottonwood: 'black_cottonwood_autumn',
  green_ash: 'green_ash_autumn',
  japanese_elm: 'japanese_elm_autumn',
  garry_oak: 'garry_oak_autumn',
  chokecherry: 'chokecherry_autumn',
  trembling_aspen: 'trembling_aspen_autumn',
  western_larch: 'western_larch_autumn',
  bottle_tree: 'bottle_tree_autumn',
};

export function speciesTurnsInAutumn(speciesId: SpeciesId): boolean {
  return AUTUMN_SPRIG[speciesId] !== undefined || speciesHabit(speciesId)?.autumnSprigId !== undefined;
}

export function resolveLiveSprig(speciesId: SpeciesId, autumnFoliage: boolean): BotanicalSprigId {
  if (autumnFoliage) {
    const autumn = speciesHabit(speciesId)?.autumnSprigId ?? AUTUMN_SPRIG[speciesId];
    if (autumn) return autumn;
  }
  return speciesId as BotanicalSprigId;
}

export function isBotanicalPrototypeSpecies(speciesId: SpeciesId): boolean {
  return speciesId in SPRIG_CONFIGS;
}

/** Flowering species keep a separate leaf sprig; particles should shed leaves, not only blooms. */
const LEAF_PARTICLE_SPRIG: Partial<Record<SpeciesId, BotanicalSprigId>> = {
  chokecherry: 'chokecherry_leaves',
  lilac: 'lilac_leaves',
  crabapple: 'crabapple_leaves',
  smoke_tree: 'smoke_tree_leaves',
  rhododendron: 'rhododendron_leaves',
};

export interface FoliageParticleSprite {
  map: THREE.Texture;
  alphaTest: number;
}

/** Alpha-tested sprig used when a cut limb throws foliage. Reuses the tree's cached texture. */
export function getFoliageParticleSprite(
  speciesId: SpeciesId,
  quality: GraphicsQuality,
  opts: { deadwood?: boolean; category?: 'conifer' | 'deciduous'; autumnFoliage?: boolean } = {}
): FoliageParticleSprite | null {
  let id: BotanicalSprigId;
  if (opts.deadwood) {
    id =
      speciesId === 'windmill_palm'
        ? 'windmill_palm_dead'
        : speciesId === 'coconut_palm'
          ? 'coconut_palm'
        : opts.category === 'conifer'
          ? 'deadwood_conifer'
          : 'deadwood';
  } else if (opts.autumnFoliage && speciesTurnsInAutumn(speciesId)) {
    id = resolveLiveSprig(speciesId, true);
  } else if (isBotanicalPrototypeSpecies(speciesId)) {
    id = LEAF_PARTICLE_SPRIG[speciesId] ?? (speciesId as BotanicalSprigId);
  } else {
    return null;
  }
  const tex = getSprigTextures(id, quality);
  return { map: tex.map, alphaTest: SPRIG_CONFIGS[id].alphaTest };
}

interface CachedSprigTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  depthMaterial: THREE.MeshDepthMaterial;
}

const textureLoader = new THREE.TextureLoader();
const sprigTextureCache = new Map<string, CachedSprigTextures>();

function getSprigTextures(
  id: BotanicalSprigId,
  quality: GraphicsQuality
): CachedSprigTextures {
  const key = `${id}|${quality}`;
  const existing = sprigTextureCache.get(key);
  if (existing) return existing;

  const baseRaw =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const basePrefix = baseRaw.endsWith('/') ? baseRaw : `${baseRaw}/`;
  const base = `${basePrefix}assets/foliage/${id}`;
  const mapUrl = quality === 'high' ? `${base}/sprig.webp` : `${base}/sprig_512.webp`;
  const map = textureLoader.load(mapUrl);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = quality === 'high' ? 8 : 4;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;

  let normalMap: THREE.Texture | null = null;
  if (quality === 'high') {
    normalMap = textureLoader.load(`${base}/nor.webp`);
    normalMap.colorSpace = THREE.NoColorSpace;
    normalMap.wrapS = THREE.ClampToEdgeWrapping;
    normalMap.wrapT = THREE.ClampToEdgeWrapping;
    normalMap.anisotropy = 4;
  }

  const cfg = SPRIG_CONFIGS[id];
  // Alpha-tested depth material casts true leaf/needle dappled shadows onto terrain & structures!
  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest: cfg.alphaTest,
  });

  const entry: CachedSprigTextures = { map, normalMap, depthMaterial };
  sprigTextureCache.set(key, entry);
  return entry;
}

/** Depth materials in the sprig cache are shared across trees and must survive a scene clear. */
export function isSharedSprigDepthMaterial(mat: THREE.Material): boolean {
  for (const entry of sprigTextureCache.values()) {
    if (entry.depthMaterial === mat) return true;
  }
  return false;
}

export interface TreeBotanicalContext {
  speciesId: SpeciesId;
  liveSprigId: BotanicalSprigId;
  category: 'conifer' | 'deciduous';
  quality: GraphicsQuality;
  liveMat: THREE.MeshStandardMaterial;
  liveDepthMat: THREE.MeshDepthMaterial;
  liveVeilMat?: THREE.MeshStandardMaterial;
  leafOnlyMat?: THREE.MeshStandardMaterial;
  leafOnlyDepthMat?: THREE.MeshDepthMaterial;
  deadMat: THREE.MeshStandardMaterial;
  deadDepthMat: THREE.MeshDepthMaterial;
  twigMat: THREE.MeshStandardMaterial;
}

function createTreeSprigMaterial(
  id: BotanicalSprigId,
  quality: GraphicsQuality,
  windUniforms?: FoliageWindUniforms
): {
  mat: THREE.MeshStandardMaterial;
  depthMat: THREE.MeshDepthMaterial;
  veilMat?: THREE.MeshStandardMaterial;
} {
  const cfg = SPRIG_CONFIGS[id];
  const tex = getSprigTextures(id, quality);

  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: quality === 'high' ? tex.normalMap : null,
    normalScale: new THREE.Vector2(cfg.normalScale, cfg.normalScale),
    vertexColors: true,
    side: THREE.DoubleSide,
    alphaTest: cfg.alphaTest,
    alphaToCoverage: true,
    alphaHash: quality === 'standard' && STANDARD_HASHED_ALPHA,
    roughness: cfg.roughness,
    metalness: 0.02,
    envMapIntensity: quality === 'high' ? 0.36 : 0.6,
  });

  if (windUniforms) {
    applyFoliageCardShader(mat, windUniforms, {
      anchor: cfg.anchor,
      sssStrength: quality === 'high' ? cfg.sssStrength : cfg.sssStrength * 0.45,
      flutterScale: cfg.flutterScale,
    });
  }

  // Optional Pass-2 gossamer feather veil material (silky semi-transparent smoke plumes!)
  let veilMat: THREE.MeshStandardMaterial | undefined;
  if (cfg.softVeilCutoff && cfg.softVeilCutoff > 0) {
    veilMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: quality === 'high' ? tex.normalMap : null,
      normalScale: new THREE.Vector2(cfg.normalScale * 0.65, cfg.normalScale * 0.65),
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      alphaTest: 0,
      roughness: Math.min(0.95, cfg.roughness + 0.06),
      metalness: 0.0,
      envMapIntensity: quality === 'high' ? 0.38 : 0.55,
    });
    if (windUniforms) {
      applyFoliageCardShader(veilMat, windUniforms, {
        anchor: cfg.anchor,
        sssStrength: quality === 'high' ? cfg.sssStrength * 1.15 : cfg.sssStrength * 0.5,
        flutterScale: cfg.flutterScale,
        softVeilMaxAlpha: cfg.softVeilCutoff,
      });
    }
  }

  return { mat, depthMat: tex.depthMaterial, veilMat };
}

/**
 * Allocates per-tree shared botanical sprig materials (1 live + 1 deadwood)
 * so every cluster batches cleanly while preserving isolated per-tree camera occlusion fading!
 */
export function createTreeBotanicalContext(
  speciesId: SpeciesId,
  category: 'conifer' | 'deciduous',
  quality: GraphicsQuality,
  barkMat: THREE.Material,
  windUniforms?: FoliageWindUniforms,
  autumnFoliage = false
): TreeBotanicalContext | null {
  if (!isBotanicalPrototypeSpecies(speciesId)) return null;

  const liveId = resolveLiveSprig(speciesId, autumnFoliage);
  const deadId: BotanicalSprigId =
    speciesId === 'windmill_palm'
      ? 'windmill_palm_dead'
      : speciesId === 'coconut_palm'
        ? 'coconut_palm'
      : category === 'conifer'
        ? 'deadwood_conifer'
        : 'deadwood';
  const live = createTreeSprigMaterial(liveId, quality, windUniforms);
  const dead = createTreeSprigMaterial(deadId, quality, windUniforms);
  const leafOnlyId = SPRIG_CONFIGS[liveId]?.broadleafHabit?.bloomDistribution?.leafOnlySprigId;
  const leafOnly = leafOnlyId ? createTreeSprigMaterial(leafOnlyId, quality, windUniforms) : null;

  // Dark delicate sub-twig bark material matching the tree's species bark
  const twigColor =
    SPRIG_CONFIGS[liveId]?.twigColor ??
    (category === 'conifer' ? '#4f3b2c' : '#534338');
  const twigMat =
    barkMat instanceof THREE.MeshStandardMaterial
      ? new THREE.MeshStandardMaterial({
          color: twigColor,
          roughness: 0.9,
          metalness: 0.02,
        })
      : new THREE.MeshStandardMaterial({ color: twigColor, roughness: 0.9 });

  return {
    speciesId,
    liveSprigId: liveId,
    category,
    quality,
    liveMat: live.mat,
    liveDepthMat: live.depthMat,
    liveVeilMat: live.veilMat,
    leafOnlyMat: leafOnly?.mat,
    leafOnlyDepthMat: leafOnly?.depthMat,
    deadMat: dead.mat,
    deadDepthMat: dead.depthMat,
    twigMat,
  };
}

// Reusable scratch buffers for zero-GC-churn geometry merging
const _vPos = new THREE.Vector3();
const _vNorm = new THREE.Vector3();
const _vOut = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scaleVec = new THREE.Vector3(1, 1, 1);
const _posVec = new THREE.Vector3();
const _normalMat = new THREE.Matrix3();
const _tintCol = new THREE.Color();

interface CardBuildBuffer {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
  vertOffset: number;
}

function makeBuffer(): CardBuildBuffer {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
    vertOffset: 0,
  };
}

/**
 * Appends a single curved 3D arched & lightly V-cupped botanical sprig card (3x2 grid = 12 tris)
 * into a merged cluster BufferGeometry, blending local surface normal with transferred
 * canopy-outward volumetric normal + baked interior-to-exterior canopy cavity AO!
 */
function appendCurvedSprigCard(
  buf: CardBuildBuffer,
  opts: {
    origin: THREE.Vector3;
    yaw: number;
    pitch: number; // 0 = extending along +Z horizontally, +PI/2 = straight down, -PI/2 = straight up
    roll: number;
    width: number;
    length: number;
    archDroop: number; // + bends downward along length, - arches upward
    cupDepth: number; // gentle cross-sectional camber so card never vanishes edge-on
    flipU: boolean;
    anchor: 'bottom' | 'top';
    aoCenter: THREE.Vector3;
    aoRadius: number;
    aoMin: number;
    aoMax: number;
    tint: THREE.Color;
    normalTransferWeight: number;
  }
): void {
  const segW = 2; // 3 columns across width
  const segL = 3; // 4 rows along length

  // Build world-in-cluster transform: card extends along +Z (0..length), width along X (-w/2..+w/2), arch along Y
  _euler.set(opts.pitch, opts.yaw, opts.roll, 'YXZ');
  _quat.setFromEuler(_euler);
  _posVec.copy(opts.origin);
  _mat4.compose(_posVec, _quat, _scaleVec);
  _normalMat.getNormalMatrix(_mat4);

  const baseIdx = buf.vertOffset;

  for (let il = 0; il <= segL; il++) {
    const t = il / segL; // 0 at attachment anchor -> 1 at outer leaf/strand tip
    const z = t * opts.length;
    // Gentle arch along length: rises slightly near base then droops gracefully toward tip
    const archY = Math.sin(t * Math.PI) * opts.archDroop * 0.25 - t * t * opts.archDroop;
    // Derivative dY/dZ for local curved tangent normal
    const dYdZ =
      (Math.cos(t * Math.PI) * Math.PI * opts.archDroop * 0.25 - 2 * t * opts.archDroop) /
      Math.max(0.05, opts.length);

    for (let iw = 0; iw <= segW; iw++) {
      const s = iw / segW; // 0..1 across width
      const sn = s * 2 - 1; // -1..+1
      const x = sn * opts.width * 0.5;
      // Cross-sectional camber (V-cup) so card always shows 3D depth edge-on
      const cupY = (1 - sn * sn) * opts.cupDepth;
      const dYdX = (-2 * sn * opts.cupDepth) / Math.max(0.05, opts.width * 0.5);

      const y = archY + cupY;

      // Local curved surface normal (+Y upward before rotation)
      _vNorm.set(-dYdX, 1, -dYdZ).normalize().applyMatrix3(_normalMat).normalize();

      // Transform vertex position into cluster local space
      _vPos.set(x, y, z).applyMatrix4(_mat4);

      // Transferred volumetric canopy-outward normal (SpeedTree / Ghost of Tsushima technique)
      _vOut.copy(_vPos).sub(opts.aoCenter);
      _vOut.y += opts.aoRadius * 0.42; // slight upward skyward dome bias for soft sunlit tops
      if (_vOut.lengthSq() > 1e-5) {
        _vOut.normalize();
      } else {
        _vOut.set(0, 1, 0);
      }
      _vNorm.lerp(_vOut, opts.normalTransferWeight).normalize();

      // Baked interior-to-exterior canopy AO (darker interior core -> bright sunlit outer leaves)
      const distFrac = THREE.MathUtils.clamp(
        _vPos.distanceTo(opts.aoCenter) / Math.max(0.25, opts.aoRadius),
        0,
        1.15
      );
      const upBias = THREE.MathUtils.clamp(
        (_vPos.y - opts.aoCenter.y) / Math.max(0.4, opts.aoRadius) * 0.16 + 0.06,
        -0.12,
        0.16
      );
      const ao = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(opts.aoMin, opts.aoMax, Math.min(1, distFrac * 0.92)) + upBias,
        0.48,
        1.14
      );

      const u = opts.flipU ? 1 - s : s;
      // Anchor='bottom': UV v=0 at stem base (t=0), v=1 at tip (t=1)
      // Anchor='top':    UV v=1 at hanging top anchor (t=0), v=0 at drooping strand tip (t=1)
      const v = opts.anchor === 'bottom' ? t : 1 - t;

      buf.positions.push(_vPos.x, _vPos.y, _vPos.z);
      buf.normals.push(_vNorm.x, _vNorm.y, _vNorm.z);
      buf.uvs.push(u, v);
      buf.colors.push(opts.tint.r * ao, opts.tint.g * ao, opts.tint.b * ao);
      buf.vertOffset++;
    }
  }

  const stride = segW + 1;
  for (let il = 0; il < segL; il++) {
    for (let iw = 0; iw < segW; iw++) {
      const a = baseIdx + il * stride + iw;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      buf.indices.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Appends a tapered 4-sided woody 2nd-order sub-twig into a lightweight merged twig buffer.
 */
function appendSubTwig(
  buf: CardBuildBuffer,
  start: THREE.Vector3,
  end: THREE.Vector3,
  rBase: number,
  rTip: number
): void {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  if (len < 0.04) return;
  dir.divideScalar(len);

  const up = Math.abs(dir.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const sideA = new THREE.Vector3().crossVectors(dir, up).normalize();
  const sideB = new THREE.Vector3().crossVectors(dir, sideA).normalize();

  const segs = 4;
  const baseIdx = buf.vertOffset;
  for (let ring = 0; ring < 2; ring++) {
    const c = ring === 0 ? start : end;
    const r = ring === 0 ? rBase : rTip;
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = sideA.x * ca + sideB.x * sa;
      const ny = sideA.y * ca + sideB.y * sa;
      const nz = sideA.z * ca + sideB.z * sa;
      buf.positions.push(c.x + nx * r, c.y + ny * r, c.z + nz * r);
      buf.normals.push(nx, ny, nz);
      buf.uvs.push(s / segs, ring);
      buf.colors.push(1, 1, 1);
      buf.vertOffset++;
    }
  }
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    const a = baseIdx + s;
    const b = baseIdx + next;
    const c = baseIdx + segs + s;
    const d = baseIdx + segs + next;
    buf.indices.push(a, c, b, b, c, d);
  }
}

function finalizeBufferGeometry(buf: CardBuildBuffer, withColors: boolean): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  if (withColors) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  }
  geo.setIndex(buf.indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a realistic species-specific botanical sprig foliage cluster (2nd-order sub-twigs +
 * curved 3D arched sprig cards + transferred volumetric normals + canopy AO + alpha-tested shadows).
 */
export function buildBotanicalFoliageCluster(
  ctx: TreeBotanicalContext,
  scale: number,
  rand: () => number,
  isDeadwood: boolean,
  outwardHint?: THREE.Vector3,
  crownHeightFrac = 0.5
): THREE.Group {
  const group = new THREE.Group();
  group.userData = { isFoliage: true, isBotanicalSprigGroup: true };

  const sprigId: BotanicalSprigId = isDeadwood
    ? ctx.category === 'conifer'
      ? 'deadwood_conifer'
      : 'deadwood'
    : ctx.liveSprigId;
  const cfg = SPRIG_CONFIGS[sprigId];
  const isHigh = ctx.quality === 'high';
  const hFrac = THREE.MathUtils.clamp(crownHeightFrac, 0, 1);

  const cardBuf = makeBuffer();
  const leafCardBuf = makeBuffer();
  const twigBuf = makeBuffer();

  const pickTintFrom = (palette: string[]): THREE.Color => {
    const hex = palette[Math.floor(rand() * palette.length)];
    _tintCol.set(hex);
    // Subtle organic lightness & warmth jitter per sprig card
    _tintCol.offsetHSL((rand() - 0.5) * 0.014, (rand() - 0.5) * 0.04, (rand() - 0.5) * 0.05);
    return _tintCol.clone();
  };
  const pickTint = (): THREE.Color => pickTintFrom(cfg.tintPalette);

  const baseYaw = outwardHint
    ? Math.atan2(outwardHint.x, outwardHint.z)
    : rand() * Math.PI * 2;

  const aoCenter = new THREE.Vector3(0, -scale * 0.14, 0);

  if (isDeadwood) {
    // Brittle gnarled deadwood limb: visible forked dry twigs + sparse splayed dead sprig cards
    const twigCount = 4;
    const twigTips: THREE.Vector3[] = [];
    for (let t = 0; t < twigCount; t++) {
      const a = baseYaw + (t / twigCount) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const len = scale * (0.52 + rand() * 0.32);
      const end = new THREE.Vector3(
        Math.sin(a) * len,
        (rand() - 0.35) * scale * 0.36,
        Math.cos(a) * len
      );
      appendSubTwig(twigBuf, new THREE.Vector3(0, 0, 0), end, scale * 0.045, scale * 0.014);
      twigTips.push(end);
    }

    const cardCount = isHigh ? 10 : 7;
    for (let i = 0; i < cardCount; i++) {
      const a = baseYaw + (i / cardCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const tip = twigTips[i % twigTips.length];
      const origin = tip.clone().multiplyScalar(0.35 + rand() * 0.45);
      const pitch = -0.35 + rand() * 0.72; // irregular splayed dead angles
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * 0.75,
        width: scale * (1.28 + rand() * 0.42),
        length: scale * (1.32 + rand() * 0.45),
        archDroop: scale * (0.12 + rand() * 0.16),
        cupDepth: scale * 0.12,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.45,
        aoMin: 0.66,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.62,
      });
    }
  } else if (ctx.speciesId === 'japanese_maple') {
    // Japanese Maple ('Bloodgood'):
    // Sculptural dark spreading 2nd-order twigs supporting airy, layered horizontal crimson palmate fans!
    const twigCount = 5;
    const twigAnchors: Array<{ pos: THREE.Vector3; yaw: number }> = [];
    for (let t = 0; t < twigCount; t++) {
      const a = baseYaw + (t / twigCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
      const len = scale * (0.55 + rand() * 0.38);
      const lift = scale * (0.04 + (t % 2) * 0.14 - 0.08 + (rand() - 0.5) * 0.1);
      const end = new THREE.Vector3(Math.sin(a) * len, lift, Math.cos(a) * len);
      appendSubTwig(twigBuf, new THREE.Vector3(0, -scale * 0.08, 0), end, scale * 0.04, scale * 0.012);
      twigAnchors.push({ pos: end, yaw: a });

      // Secondary delicate V-fork off each twig
      const subA = a + (t % 2 === 0 ? 0.55 : -0.55);
      const mid = end.clone().multiplyScalar(0.55);
      const subEnd = mid
        .clone()
        .add(new THREE.Vector3(Math.sin(subA) * len * 0.52, scale * 0.08, Math.cos(subA) * len * 0.52));
      appendSubTwig(twigBuf, mid, subEnd, scale * 0.022, scale * 0.009);
      twigAnchors.push({ pos: subEnd, yaw: subA });
    }

    // Layer 1: Graceful horizontal / gently spreading tiered maple fans (the signature Japanese Maple cloud layers!)
    const horizCount = isHigh ? 14 : 9;
    for (let i = 0; i < horizCount; i++) {
      const tier = i % 3; // 3 staggered vertical micro-tiers
      const anchorObj = twigAnchors[i % twigAnchors.length];
      const a = anchorObj.yaw + (rand() - 0.5) * 0.72;
      const radFrac = 0.25 + rand() * 0.6;
      const origin = new THREE.Vector3(
        anchorObj.pos.x * radFrac,
        (tier - 1) * scale * 0.22 + (rand() - 0.5) * scale * 0.09,
        anchorObj.pos.z * radFrac
      );
      // Slight gentle outward droop (0.05..0.28 rad) so maple leaves form lacy flat-arched fans
      const pitch = -0.14 + rand() * 0.42;
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * 0.36,
        width: scale * (1.55 + rand() * 0.52),
        length: scale * (1.52 + rand() * 0.48),
        archDroop: scale * (0.2 + rand() * 0.18),
        cupDepth: scale * 0.14,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.85,
        aoMin: 0.52,
        aoMax: 1.08,
        tint: pickTint(),
        normalTransferWeight: 0.74,
      });
    }

    // Layer 2: Upper-crown angled/lifted accent sprigs so the canopy has lacy depth from side AND top-down views!
    const topCount = isHigh ? 6 : 4;
    for (let i = 0; i < topCount; i++) {
      const a = baseYaw + (i / topCount) * Math.PI * 2 + rand() * 0.5;
      const r = scale * (0.12 + rand() * 0.28);
      const origin = new THREE.Vector3(
        Math.sin(a) * r,
        scale * (0.08 + rand() * 0.22),
        Math.cos(a) * r
      );
      const pitch = -0.68 - rand() * 0.38; // angled upward-outward to break up horizontal flatness
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * 0.48,
        width: scale * (1.38 + rand() * 0.42),
        length: scale * (1.35 + rand() * 0.42),
        archDroop: scale * 0.18,
        cupDepth: scale * 0.15,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.85,
        aoMin: 0.72,
        aoMax: 1.1,
        tint: pickTint(),
        normalTransferWeight: 0.72,
      });
    }
  } else if (ctx.speciesId === 'norfolk_island_pine') {
    // Each card is one comb. Stand them up so the awls read from the side, in a shallow fan.
    const cs = cfg.coniferHabit?.cardScale ?? 1.05;
    const fans = [
      { yaw: baseYaw, pitch: -0.78 },
      { yaw: baseYaw - 0.42, pitch: -0.66 },
      { yaw: baseYaw + 0.42, pitch: -0.66 },
    ];
    for (const fan of fans) {
      appendCurvedSprigCard(cardBuf, {
        origin: new THREE.Vector3(0, scale * 0.02, 0),
        yaw: fan.yaw,
        pitch: fan.pitch,
        roll: (rand() - 0.5) * 0.08,
        width: scale * cs * 0.52,
        length: scale * cs * 1.2,
        archDroop: scale * 0.03,
        cupDepth: scale * 0.04,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.6,
        aoMin: 0.7,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.55,
      });
    }
  } else if (ctx.speciesId === 'dragon_tree') {
    // Socotra Dragon Tree (Dracaena cinnabari): tight upright hemispherical spiky rosette
    // of stiff sword leaves bristling upward from each dichotomous pale-gray terminal tip!
    const coreCount = isHigh ? 4 : 3;
    for (let k = 0; k < coreCount; k++) {
      const a = baseYaw + (k / coreCount) * Math.PI + (rand() - 0.5) * 0.22;
      appendCurvedSprigCard(cardBuf, {
        origin: new THREE.Vector3(0, -scale * 0.08, 0),
        yaw: a,
        pitch: -1.16 + (rand() - 0.5) * 0.14,
        roll: (rand() - 0.5) * 0.12,
        width: scale * 1.18,
        length: scale * 1.14,
        archDroop: scale * 0.02,
        cupDepth: scale * 0.05,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.35,
        aoMin: 0.62,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.62,
      });
    }
    // Outer ring of slightly flared sword-leaf rosettes rounding out the umbrella cap
    const rimCount = isHigh ? 4 : 3;
    for (let k = 0; k < rimCount; k++) {
      const a = baseYaw + ((k + 0.5) / rimCount) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      appendCurvedSprigCard(cardBuf, {
        origin: new THREE.Vector3(Math.sin(a) * scale * 0.1, -scale * 0.05, Math.cos(a) * scale * 0.1),
        yaw: a,
        pitch: -0.76 + (rand() - 0.5) * 0.14,
        roll: (rand() - 0.5) * 0.1,
        width: scale * 1.08,
        length: scale * 1.02,
        archDroop: scale * 0.03,
        cupDepth: scale * 0.06,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.4,
        aoMin: 0.58,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.64,
      });
    }
  } else if (ctx.speciesId === 'bottle_tree') {
    // Socotra Bottle Tree (Adenium obesum subsp. socotranum): compact upright rosette tuft of glossy
    // spoon-shaped leaves crowned with rosy-pink desert-rose blooms (or warm golden leaves in autumn)
    const count = isHigh ? 5 : 4;
    for (let k = 0; k < count; k++) {
      const a = baseYaw + (k / count) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      appendCurvedSprigCard(cardBuf, {
        origin: new THREE.Vector3(Math.sin(a) * scale * 0.08, -scale * 0.06, Math.cos(a) * scale * 0.08),
        yaw: a,
        pitch: -0.96 + (rand() - 0.5) * 0.22,
        roll: (rand() - 0.5) * 0.14,
        width: scale * 1.06,
        length: scale * 1.08,
        archDroop: scale * 0.03,
        cupDepth: scale * 0.05,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.3,
        aoMin: 0.68,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.58,
      });
    }
  } else if (cfg.coniferHabit) {
    // Species-tuned conifer bough builder (Douglas Fir, Western Red Cedar, Sitka Spruce, Western Hemlock, California Redwood, etc.)
    const habit = cfg.coniferHabit;
    const cs = habit.cardScale;
    const boughCount = 4;
    for (let b = 0; b < boughCount; b++) {
      const a = baseYaw + (b - (boughCount - 1) * 0.5) * 0.85 + (rand() - 0.5) * 0.3;
      const len = scale * (0.58 + rand() * 0.32);
      const liftY =
        scale * (THREE.MathUtils.lerp(habit.twigLiftLow, habit.twigLiftHigh, hFrac) + (rand() - 0.5) * 0.12);
      const end = new THREE.Vector3(Math.sin(a) * len, liftY, Math.cos(a) * len);
      appendSubTwig(twigBuf, new THREE.Vector3(0, -0.02 * scale, 0), end, scale * 0.055, scale * 0.016);
    }

    // Layer 1: Primary outward-sweeping species-specific conifer bough sprays
    const fanCount = isHigh ? 14 : 9;
    const basePitch = THREE.MathUtils.lerp(habit.pitchLow, habit.pitchHigh, hFrac);
    const tipArch = scale * THREE.MathUtils.lerp(habit.archLow, habit.archHigh, hFrac);
    for (let i = 0; i < fanCount; i++) {
      const spread =
        hFrac > 0.92
          ? (i / fanCount) * Math.PI * 2
          : i < fanCount * 0.72
            ? ((i / (fanCount * 0.72)) * 2 - 1) * 1.38
            : (i / fanCount) * Math.PI * 2;
      const a = baseYaw + spread + (rand() - 0.5) * 0.35;
      const r = scale * (0.06 + rand() * 0.32);
      const tierY = ((i % 3) - 1) * scale * 0.2 + (rand() - 0.5) * scale * 0.1;
      const origin = new THREE.Vector3(Math.sin(a) * r, tierY, Math.cos(a) * r);
      const pitch = basePitch + (rand() - 0.5) * 0.26;
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * 0.38,
        width: scale * cs * (1.38 + rand() * 0.46),
        length: scale * cs * (1.56 + rand() * 0.52),
        archDroop: tipArch * (0.75 + rand() * 0.5),
        cupDepth: scale * 0.16,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.85,
        aoMin: 0.56,
        aoMax: 1.06,
        tint: pickTint(),
        normalTransferWeight: 0.72,
      });
    }

    // Layer 2: Angled cross-plane needle tufts for dense 3D silhouette from side & below
    const crossCount = isHigh ? habit.crossCountHigh : Math.max(3, Math.round(habit.crossCountHigh * 0.65));
    for (let i = 0; i < crossCount; i++) {
      const a = baseYaw + (i / crossCount) * Math.PI * 2 + 0.35;
      const r = scale * (0.12 + rand() * 0.3);
      const origin = new THREE.Vector3(
        Math.sin(a) * r,
        scale * (0.04 + (rand() - 0.35) * 0.26),
        Math.cos(a) * r
      );
      const pitch = THREE.MathUtils.lerp(habit.pitchLow - 0.16, habit.pitchHigh - 0.14, hFrac) + (rand() - 0.5) * 0.24;
      const roll = (i % 2 === 0 ? 1 : -1) * (0.68 + rand() * 0.35);
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch,
        roll,
        width: scale * cs * (1.24 + rand() * 0.36),
        length: scale * cs * (1.42 + rand() * 0.42),
        archDroop: tipArch * 0.65,
        cupDepth: scale * 0.12,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: scale * 1.85,
        aoMin: 0.58,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.72,
      });
    }

    // Optional Layer 3: Lacy cascading underside sprays (signature Western Red Cedar & Western Hemlock drape!)
    if (habit.drapeCountHigh && habit.drapeCountHigh > 0) {
      const dCount = isHigh ? habit.drapeCountHigh : Math.max(2, Math.round(habit.drapeCountHigh * 0.6));
      for (let i = 0; i < dCount; i++) {
        const a = baseYaw + ((i / dCount) * 2 - 1) * 1.25 + (rand() - 0.5) * 0.35;
        const r = scale * (0.28 + rand() * 0.42);
        const origin = new THREE.Vector3(Math.sin(a) * r, -scale * 0.06, Math.cos(a) * r);
        appendCurvedSprigCard(cardBuf, {
          origin,
          yaw: a,
          pitch: (habit.drapePitch ?? 0.56) + (rand() - 0.5) * 0.2,
          roll: (rand() - 0.5) * 0.4,
          width: scale * cs * (1.12 + rand() * 0.32),
          length: scale * cs * (1.25 + rand() * 0.38),
          archDroop: scale * 0.24,
          cupDepth: scale * 0.12,
          flipU: rand() < 0.5,
          anchor: 'bottom',
          aoCenter,
          aoRadius: scale * 1.9,
          aoMin: 0.54,
          aoMax: 1.0,
          tint: pickTint(),
          normalTransferWeight: 0.7,
        });
      }
    }
  } else if (ctx.speciesId === 'weeping_willow') {
    // Weeping Willow:
    // Arching crown sub-branches + lush draped crown cap + long vertical cascading chartreuse curtains!
    const archCount = 5;
    const dropAnchors: Array<{ pos: THREE.Vector3; yaw: number }> = [];
    for (let k = 0; k < archCount; k++) {
      const a = baseYaw + (k / archCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      const len = scale * (0.58 + rand() * 0.38);
      const mid = new THREE.Vector3(Math.sin(a) * len * 0.55, scale * 0.18, Math.cos(a) * len * 0.55);
      const tip = new THREE.Vector3(Math.sin(a) * len, -scale * 0.08, Math.cos(a) * len);
      appendSubTwig(twigBuf, new THREE.Vector3(0, 0, 0), mid, scale * 0.048, scale * 0.028);
      appendSubTwig(twigBuf, mid, tip, scale * 0.028, scale * 0.012);
      dropAnchors.push({ pos: tip, yaw: a });
      dropAnchors.push({ pos: mid, yaw: a + 0.32 });
    }

    const willowAoCenter = new THREE.Vector3(0, -scale * 0.65, 0);

    // Layer 1: Gently arching upper canopy willow drapes curving smoothly over the bough shoulders
    // (hides every vertical curtain top edge so the crown silhouette is soft, rounded, and natural!)
    const capCount = isHigh ? 10 : 7;
    for (let i = 0; i < capCount; i++) {
      const a = baseYaw + (i / capCount) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      // Start tucked right near center so the arched shoulder curves seamlessly out & downward
      const r = scale * (0.04 + rand() * 0.16);
      const origin = new THREE.Vector3(
        Math.sin(a) * r,
        scale * (0.24 + rand() * 0.18),
        Math.cos(a) * r
      );
      // Pitch ~0.22..0.62 rad + strong downward archDroop creates a waterfall fountain arc!
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch: 0.24 + rand() * 0.38,
        roll: (rand() - 0.5) * 0.28,
        width: scale * (1.18 + rand() * 0.36),
        length: scale * (1.72 + rand() * 0.54),
        archDroop: scale * 0.88,
        cupDepth: scale * 0.22,
        flipU: rand() < 0.5,
        anchor: 'top',
        aoCenter: willowAoCenter,
        aoRadius: scale * 2.3,
        aoMin: 0.56,
        aoMax: 1.04,
        tint: pickTint(),
        normalTransferWeight: 0.76,
      });
    }

    // Layer 2: Long hanging vertical cascading willow curtains tucked smoothly beneath the arching shoulder!
    const curtainCount = isHigh ? 14 : 9;
    for (let i = 0; i < curtainCount; i++) {
      const anchorObj = dropAnchors[i % dropAnchors.length];
      const radialYaw = anchorObj.yaw + (rand() - 0.5) * 0.45;
      // Alternate tangential & radial curtain orientations so curtains look volumetric from every azimuth!
      const planeYaw = i % 2 === 0 ? radialYaw : radialYaw + Math.PI * 0.5;
      const jitterR = scale * 0.16;
      const origin = new THREE.Vector3(
        anchorObj.pos.x * 0.82 + (rand() - 0.5) * jitterR,
        anchorObj.pos.y - scale * (0.06 + rand() * 0.16),
        anchorObj.pos.z * 0.82 + (rand() - 0.5) * jitterR
      );
      // Pitch ≈ 1.32..1.50 rad + outward bell-curve droop seamlessly blends shoulder into vertical drapes
      const pitch = Math.PI * 0.46 + (rand() - 0.5) * 0.12;
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: planeYaw,
        pitch,
        roll: (rand() - 0.5) * 0.16,
        width: scale * (1.16 + rand() * 0.42),
        length: scale * (2.05 + rand() * 1.02),
        archDroop: scale * (0.14 + rand() * 0.12),
        cupDepth: scale * 0.16,
        flipU: rand() < 0.5,
        anchor: 'top',
        aoCenter: willowAoCenter,
        aoRadius: scale * 2.4,
        aoMin: 0.48,
        aoMax: 1.02,
        tint: pickTint(),
        normalTransferWeight: 0.74,
      });
    }
  } else if (ctx.speciesId === 'weeping_birch') {
    // Cutleaf Weeping Birch (Betula pendula 'Dalecarlica'):
    // Slender ascending chalk-white forked twigs draped in airy, staggered vertical weeping streamers
    // (no heavy rounded umbrella caps — delicate feathery curtains with white limbs gleaming through!)
    const archCount = 5;
    const dropAnchors: Array<{ pos: THREE.Vector3; yaw: number; heightFrac: number }> = [];
    for (let k = 0; k < archCount; k++) {
      const a = baseYaw + (k / archCount) * Math.PI * 2 + (rand() - 0.5) * 0.52;
      const len = scale * (0.64 + rand() * 0.46);
      const lift = scale * (0.28 + rand() * 0.34);
      const mid = new THREE.Vector3(Math.sin(a) * len * 0.52, lift * 0.78, Math.cos(a) * len * 0.52);
      const tip = new THREE.Vector3(Math.sin(a) * len, lift * 0.42 - scale * 0.06, Math.cos(a) * len);
      appendSubTwig(twigBuf, new THREE.Vector3(0, -scale * 0.1, 0), mid, scale * 0.038, scale * 0.02);
      appendSubTwig(twigBuf, mid, tip, scale * 0.02, scale * 0.008);
      dropAnchors.push({ pos: tip, yaw: a, heightFrac: 0.35 });
      dropAnchors.push({ pos: mid, yaw: a + 0.42, heightFrac: 0.78 });
      // Add a slender rising upper fork shoot for natural birch spire feathering
      const forkA = a + (k % 2 === 0 ? 0.48 : -0.48);
      const forkTip = mid
        .clone()
        .add(new THREE.Vector3(Math.sin(forkA) * len * 0.42, scale * (0.26 + rand() * 0.24), Math.cos(forkA) * len * 0.42));
      appendSubTwig(twigBuf, mid, forkTip, scale * 0.016, scale * 0.007);
      dropAnchors.push({ pos: forkTip, yaw: forkA, heightFrac: 1.0 });
    }

    const birchAoCenter = new THREE.Vector3(0, -scale * 0.55, 0);

    // Layer 1: Light, airy outward-feathering upper shoots (varied heights & gentle droop — zero mop-domes!)
    const sprayCount = isHigh ? 5 : 3;
    for (let i = 0; i < sprayCount; i++) {
      const anchorObj = dropAnchors[(i * 3 + 2) % dropAnchors.length];
      const a = anchorObj.yaw + (rand() - 0.5) * 0.55;
      const origin = anchorObj.pos
        .clone()
        .add(new THREE.Vector3((rand() - 0.5) * scale * 0.14, scale * (0.04 + rand() * 0.14), (rand() - 0.5) * scale * 0.14));
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: a,
        pitch: 0.38 + rand() * 0.48,
        roll: (rand() - 0.5) * 0.34,
        width: scale * (0.76 + rand() * 0.3),
        length: scale * (1.38 + rand() * 0.46),
        archDroop: scale * (0.34 + rand() * 0.2),
        cupDepth: scale * 0.14,
        flipU: rand() < 0.5,
        anchor: 'top',
        aoCenter: birchAoCenter,
        aoRadius: scale * 2.4,
        aoMin: 0.62,
        aoMax: 1.06,
        tint: pickTint(),
        normalTransferWeight: 0.72,
      });
    }

    // Layer 2: Long, delicate staggered pendulous cutleaf birch ribbons hanging straight off the white twigs!
    const curtainCount = isHigh ? 13 : 8;
    for (let i = 0; i < curtainCount; i++) {
      const anchorObj = dropAnchors[i % dropAnchors.length];
      const radialYaw = anchorObj.yaw + (rand() - 0.5) * 0.58;
      const planeYaw = i % 2 === 0 ? radialYaw : radialYaw + Math.PI * 0.5;
      const jitterR = scale * 0.22;
      const origin = new THREE.Vector3(
        anchorObj.pos.x + (rand() - 0.5) * jitterR,
        anchorObj.pos.y + scale * (0.08 - rand() * 0.24),
        anchorObj.pos.z + (rand() - 0.5) * jitterR
      );
      const pitch = Math.PI * 0.47 + (rand() - 0.5) * 0.14;
      appendCurvedSprigCard(cardBuf, {
        origin,
        yaw: planeYaw,
        pitch,
        roll: (rand() - 0.5) * 0.2,
        width: scale * (0.76 + rand() * 0.34),
        length: scale * (1.88 + rand() * 1.12),
        archDroop: scale * (0.08 + rand() * 0.1),
        cupDepth: scale * 0.12,
        flipU: rand() < 0.5,
        anchor: 'top',
        aoCenter: birchAoCenter,
        aoRadius: scale * 2.5,
        aoMin: 0.54,
        aoMax: 1.05,
        tint: pickTint(),
        normalTransferWeight: 0.72,
      });
    }
  } else if (cfg.broadleafHabit) {
    // Species-tuned deciduous hardwood & ornamental broadleaf crown builder
    const habit = cfg.broadleafHabit;
    const cs = habit.cardScale;
    const twigCount = 5;
    const twigRadMul =
      ctx.speciesId === 'arbutus' ? 0.52 : ctx.speciesId === 'garry_oak' || ctx.speciesId === 'california_red_oak' ? 0.62 : 1.0;
    const twigBaseY =
      ctx.speciesId === 'arbutus' || ctx.speciesId === 'garry_oak' || ctx.speciesId === 'california_red_oak' ? -scale * 0.02 : -scale * 0.08;
    const twigAnchors: Array<{ pos: THREE.Vector3; yaw: number }> = [];
    for (let t = 0; t < twigCount; t++) {
      const a = baseYaw + (t / twigCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
      const len = scale * (0.52 + rand() * 0.36);
      const lift = scale * (0.06 + (rand() - 0.35) * 0.24);
      const end = new THREE.Vector3(Math.sin(a) * len, lift, Math.cos(a) * len);
      appendSubTwig(
        twigBuf,
        new THREE.Vector3(0, twigBaseY, 0),
        end,
        scale * 0.044 * twigRadMul,
        scale * 0.014 * twigRadMul
      );
      twigAnchors.push({ pos: end, yaw: a });

      const subA = a + (t % 2 === 0 ? 0.56 : -0.56);
      const mid = end.clone().multiplyScalar(0.54);
      const subEnd = mid
        .clone()
        .add(new THREE.Vector3(Math.sin(subA) * len * 0.5, scale * 0.1, Math.cos(subA) * len * 0.5));
      appendSubTwig(
        twigBuf,
        mid,
        subEnd,
        scale * 0.024 * twigRadMul,
        scale * 0.01 * twigRadMul
      );
      twigAnchors.push({ pos: subEnd, yaw: subA });
    }

    // Optional height-weighted bloom vs. pure-leaf interspersing (e.g. Common Lilac: greener lower limbs, rich blooms up top!)
    const bloomDist = !isDeadwood && ctx.leafOnlyMat ? habit.bloomDistribution : undefined;
    const leafOnlyCfg = bloomDist ? SPRIG_CONFIGS[bloomDist.leafOnlySprigId] : undefined;
    const baseBloomProb = bloomDist
      ? THREE.MathUtils.lerp(bloomDist.lowBloomChance, bloomDist.highBloomChance, Math.pow(hFrac, 0.92))
      : 1.0;

    // Layer 1: Primary outward & layered broadleaf sprig fans
    const horizCount = isHigh ? habit.horizCountHigh : Math.max(7, Math.round(habit.horizCountHigh * 0.65));
    const horizBloomProb = bloomDist ? THREE.MathUtils.clamp(baseBloomProb * 0.72, 0.06, 0.88) : 1.0;
    for (let i = 0; i < horizCount; i++) {
      const tier = i % 3;
      const anchorObj = twigAnchors[i % twigAnchors.length];
      const a = anchorObj.yaw + (rand() - 0.5) * 0.75;
      const radFrac = 0.22 + rand() * 0.58;
      const origin = new THREE.Vector3(
        anchorObj.pos.x * radFrac,
        (tier - 1) * scale * habit.tierSpread + (rand() - 0.5) * scale * 0.12,
        anchorObj.pos.z * radFrac
      );
      const useBloom = !bloomDist || rand() < horizBloomProb;
      const targetBuf = useBloom ? cardBuf : leafCardBuf;
      const cardTint = useBloom || !leafOnlyCfg ? pickTint() : pickTintFrom(leafOnlyCfg.tintPalette);
      const isPuff = Boolean(habit.volumetricPuff && useBloom);
      let pitch = isPuff
        ? THREE.MathUtils.lerp(-1.12, -0.34, rand())
        : THREE.MathUtils.lerp(habit.pitchMin, habit.pitchMax, rand());
      if (!isPuff && useBloom && bloomDist?.bloomPitchLift) {
        pitch += bloomDist.bloomPitchLift;
      }
      const cardW = scale * cs * (isPuff ? 1.24 + rand() * 0.40 : 1.38 + rand() * 0.48);
      const cardL = scale * cs * (isPuff ? 1.26 + rand() * 0.40 : 1.42 + rand() * 0.48);
      appendCurvedSprigCard(targetBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * (isPuff ? 1.15 : 0.45),
        width: cardW,
        length: cardL,
        archDroop: scale * habit.archDroop * (isPuff ? 0.45 + rand() * 0.35 : 0.75 + rand() * 0.5),
        cupDepth: scale * (isPuff ? 0.24 : 0.15),
        flipU: rand() < 0.5,
        anchor: cfg.anchor,
        aoCenter,
        aoRadius: scale * 1.9,
        aoMin: isPuff ? 0.56 : 0.52,
        aoMax: 1.08,
        tint: cardTint,
        normalTransferWeight: isPuff ? 0.86 : 0.74,
      });
      // For billowing volumetric smoke clouds, pair alternating outer plumes with a steep cross-plane puff
      // so eye-level side profiles read as fluffy 3D clouds with zero flat pancake layers!
      if (isPuff && i % 2 === 0) {
        appendCurvedSprigCard(targetBuf, {
          origin: origin.clone().add(new THREE.Vector3(0, scale * 0.06, 0)),
          yaw: a + Math.PI * 0.48 + (rand() - 0.5) * 0.32,
          pitch: THREE.MathUtils.lerp(-1.32, -0.78, rand()),
          roll: (rand() - 0.5) * 0.9,
          width: cardW * 0.94,
          length: cardL * 0.96,
          archDroop: scale * 0.08,
          cupDepth: scale * 0.22,
          flipU: rand() < 0.5,
          anchor: cfg.anchor,
          aoCenter,
          aoRadius: scale * 1.9,
          aoMin: 0.58,
          aoMax: 1.08,
          tint: pickTint(),
          normalTransferWeight: 0.86,
        });
      }
    }

    // Layer 2: Upper-crown lifted dome accent sprigs for lush 3D volume from all viewing angles
    const topCount = isHigh ? habit.topCountHigh : Math.max(4, Math.round(habit.topCountHigh * 0.62));
    const topBloomProb = bloomDist ? THREE.MathUtils.clamp(baseBloomProb * 1.28, 0.14, 0.94) : 1.0;
    for (let i = 0; i < topCount; i++) {
      const a = baseYaw + (i / topCount) * Math.PI * 2 + rand() * 0.5;
      const r = scale * (0.1 + rand() * 0.34);
      const origin = new THREE.Vector3(
        Math.sin(a) * r,
        scale * (0.1 + rand() * 0.28),
        Math.cos(a) * r
      );
      const useBloom = !bloomDist || rand() < topBloomProb;
      const targetBuf = useBloom ? cardBuf : leafCardBuf;
      const cardTint = useBloom || !leafOnlyCfg ? pickTint() : pickTintFrom(leafOnlyCfg.tintPalette);
      const isPuff = Boolean(habit.volumetricPuff && useBloom);
      const pitch = isPuff
        ? THREE.MathUtils.lerp(-1.34, -0.56, rand())
        : THREE.MathUtils.lerp(habit.topPitchMin, habit.topPitchMax, rand());
      appendCurvedSprigCard(targetBuf, {
        origin,
        yaw: a,
        pitch,
        roll: (rand() - 0.5) * (isPuff ? 1.1 : 0.52),
        width: scale * cs * (isPuff ? 1.18 + rand() * 0.38 : 1.28 + rand() * 0.42),
        length: scale * cs * (isPuff ? 1.20 + rand() * 0.38 : 1.32 + rand() * 0.42),
        archDroop: scale * habit.archDroop * (isPuff ? 0.5 : 0.8),
        cupDepth: scale * (isPuff ? 0.24 : 0.16),
        flipU: rand() < 0.5,
        anchor: cfg.anchor,
        aoCenter,
        aoRadius: scale * 1.9,
        aoMin: 0.66,
        aoMax: 1.1,
        tint: cardTint,
        normalTransferWeight: isPuff ? 0.86 : 0.74,
      });
    }

    // Optional Layer 3: Pendulous hanging leaf drapes (Blue Gum Eucalyptus!)
    if (habit.drapeCountHigh && habit.drapeCountHigh > 0) {
      const dCount = isHigh ? habit.drapeCountHigh : Math.max(4, Math.round(habit.drapeCountHigh * 0.6));
      const dMul = habit.drapeLengthMul ?? 1.45;
      for (let i = 0; i < dCount; i++) {
        const anchorObj = twigAnchors[i % twigAnchors.length];
        const planeYaw = i % 2 === 0 ? anchorObj.yaw : anchorObj.yaw + Math.PI * 0.5;
        const origin = new THREE.Vector3(
          anchorObj.pos.x * 0.85 + (rand() - 0.5) * scale * 0.16,
          anchorObj.pos.y - scale * 0.04,
          anchorObj.pos.z * 0.85 + (rand() - 0.5) * scale * 0.16
        );
        appendCurvedSprigCard(cardBuf, {
          origin,
          yaw: planeYaw,
          pitch: Math.PI * 0.44 + (rand() - 0.5) * 0.18,
          roll: (rand() - 0.5) * 0.24,
          width: scale * cs * (1.12 + rand() * 0.36),
          length: scale * cs * dMul * (0.9 + rand() * 0.38),
          archDroop: scale * 0.22,
          cupDepth: scale * 0.14,
          flipU: rand() < 0.5,
          anchor: cfg.anchor,
          aoCenter,
          aoRadius: scale * 2.1,
          aoMin: 0.54,
          aoMax: 1.06,
          tint: pickTint(),
          normalTransferWeight: 0.72,
        });
      }
    }
  }

  // Emit single merged foliage sprig mesh for the entire cluster (1 draw call!)
  if (cardBuf.indices.length > 0) {
    const cardGeo = finalizeBufferGeometry(cardBuf, true);
    const cardMat = isDeadwood ? ctx.deadMat : ctx.liveMat;
    const cardMesh = new THREE.Mesh(cardGeo, cardMat);
    cardMesh.receiveShadow = true;
    // High keeps alpha-tested leaf dapple. Standard skips this shadow draw.
    cardMesh.customDepthMaterial = isDeadwood ? ctx.deadDepthMat : ctx.liveDepthMat;
    cardMesh.castShadow = isHigh;
    cardMesh.userData = { isBotanicalSprig: true, leafShadowCard: true };
    group.add(cardMesh);

    // Optional Pass-2 gossamer feather veil mesh (silky translucent outer smoke plumes!)
    if (!isDeadwood && ctx.liveVeilMat) {
      const veilMesh = new THREE.Mesh(cardGeo, ctx.liveVeilMat);
      veilMesh.castShadow = false;
      veilMesh.receiveShadow = false;
      veilMesh.renderOrder = 2;
      veilMesh.userData = { isBotanicalSprig: true };
      group.add(veilMesh);
    }
  }

  // Optional secondary merged leaf-only sprig mesh (used for height-weighted bloom/foliage mixing)
  if (!isDeadwood && leafCardBuf.indices.length > 0 && ctx.leafOnlyMat && ctx.leafOnlyDepthMat) {
    const leafGeo = finalizeBufferGeometry(leafCardBuf, true);
    const leafMesh = new THREE.Mesh(leafGeo, ctx.leafOnlyMat);
    leafMesh.receiveShadow = true;
    leafMesh.customDepthMaterial = ctx.leafOnlyDepthMat;
    leafMesh.castShadow = isHigh;
    leafMesh.userData = { isBotanicalSprig: true, leafShadowCard: true };
    group.add(leafMesh);
  }

  // Emit single merged 2nd-order sub-twig skeleton mesh
  if (twigBuf.indices.length > 0) {
    const twigGeo = finalizeBufferGeometry(twigBuf, false);
    const twigMesh = new THREE.Mesh(twigGeo, ctx.twigMat);
    // Canopy cards cast the dappled shadow. Sub-twigs are thin, numerous, and not worth a shadow draw.
    twigMesh.castShadow = false;
    twigMesh.receiveShadow = false;
    twigMesh.userData = { isBotanicalTwig: true };
    group.add(twigMesh);
  }

  return group;
}

/**
 * Helper to create a clean tapered woody upper-crown scaffold branch connecting the trunk
 * to an outer upper-crown foliage cluster so translucent botanical canopies reveal real internal branching!
 */
export function buildCrownScaffoldLimb(
  start: THREE.Vector3,
  end: THREE.Vector3,
  rBase: number,
  rTip: number,
  mat: THREE.Material
): THREE.Mesh | null {
  const delta = new THREE.Vector3().subVectors(end, start);
  const len = delta.length();
  if (len < 0.35) return null;

  const geo = new THREE.CylinderGeometry(rTip, rBase, len, 6, 1, false);
  // Shift cylinder so base sits at origin and grows along +Y
  geo.translate(0, len * 0.5, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(start);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { isBotanicalTwig: true };
  return mesh;
}

/**
 * Builds an instancing-ready alpha-tested botanical evergreen conifer crown (for distant forest backdrop trees!)
 * using the cached Douglas Fir needle sprig texture — replaces smooth stacked cones with real feathery PNW boughs
 * in a SINGLE instanced draw call across the entire forest horizon!
 */
export function buildBackdropConiferCrownAssets(quality: GraphicsQuality): {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
} {
  // Always use 512px mip-safe sprig texture for distant forest backdrop (fast & crisp at distance!)
  const tex = getSprigTextures('douglas_fir', 'standard');
  const buf = makeBuffer();
  const neutralTint = new THREE.Color('#ffffff');

  // Deterministic lightweight LCG so every backdrop tree has clean, balanced spiral whorls
  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tiers = quality === 'high' ? 10 : 7;
  const aoCenter = new THREE.Vector3(0, 12.0, 0);

  for (let ti = 0; ti < tiers; ti++) {
    const f = ti / (tiers - 1); // 0 = lower wide skirt (y ~ 4.4), 1 = narrow spire tip (y ~ 21.8)
    const y = THREE.MathUtils.lerp(4.4, 21.8, f);
    const crownR = THREE.MathUtils.lerp(3.85, 0.95, Math.pow(f, 0.92));
    const cardsInTier = f > 0.82 ? 3 : f > 0.52 ? 4 : 5;

    for (let ci = 0; ci < cardsInTier; ci++) {
      const yaw = (ci / cardsInTier) * Math.PI * 2 + ti * 1.18 + (rand() - 0.5) * 0.35;
      const origin = new THREE.Vector3(
        Math.sin(yaw) * 0.22,
        y + (rand() - 0.5) * 0.55,
        Math.cos(yaw) * 0.22
      );
      const len = crownR * (0.96 + rand() * 0.28);
      const width = len * (0.98 + rand() * 0.24);
      // Authentic Cascadia Douglas Fir sweep: horizontal-to-upturned lower boughs -> sky-reaching upper boughs!
      const pitch = THREE.MathUtils.lerp(-0.06, -0.68, Math.pow(f, 1.05)) + (rand() - 0.5) * 0.16;

      appendCurvedSprigCard(buf, {
        origin,
        yaw,
        pitch,
        roll: (rand() - 0.5) * 0.38,
        width,
        length: len,
        archDroop: -len * THREE.MathUtils.lerp(0.18, 0.28, f),
        cupDepth: width * 0.12,
        flipU: rand() < 0.5,
        anchor: 'bottom',
        aoCenter,
        aoRadius: 6.5,
        aoMin: THREE.MathUtils.lerp(0.56, 0.78, f),
        aoMax: THREE.MathUtils.lerp(0.95, 1.12, f),
        tint: neutralTint,
        normalTransferWeight: 0.78,
      });
    }
  }

  // Crown spire tip crossed vertical boughs so tops taper organically to a feathery Cascadia point
  for (let s = 0; s < 3; s++) {
    const yaw = (s / 3) * Math.PI + 0.3;
    appendCurvedSprigCard(buf, {
      origin: new THREE.Vector3(0, 20.6, 0),
      yaw,
      pitch: -Math.PI * 0.46,
      roll: 0,
      width: 1.85,
      length: 3.2,
      archDroop: 0.08,
      cupDepth: 0.14,
      flipU: s % 2 === 0,
      anchor: 'bottom',
      aoCenter,
      aoRadius: 6.5,
      aoMin: 0.85,
      aoMax: 1.12,
      tint: neutralTint,
      normalTransferWeight: 0.75,
    });
  }

  return {
    geometry: finalizeBufferGeometry(buf, true),
    map: tex.map,
  };
}

/**
 * Appends a high-resolution curved 3D Windmill Palm (Trachycarpus fortunei) fan frond
 * (4x6 grid = 48 tris) with arched petiole stalk, convex pleated fan dome, and natural
 * drooping outer leaflet tips so each frond reads as a sculptural 3D fan from every angle.
 */
function appendPalmFrondCard(
  buf: CardBuildBuffer,
  opts: {
    origin: THREE.Vector3;
    yaw: number;
    pitch: number; // + droops downward, - pitches upward
    roll: number;
    width: number;
    length: number;
    archLift: number;
    archDroop: number;
    tipDroop: number;
    cupDepth: number;
    flipU: boolean;
    aoCenter: THREE.Vector3;
    aoRadius: number;
    aoMin: number;
    aoMax: number;
    tint: THREE.Color;
    normalTransferWeight: number;
  }
): void {
  const segW = 4;
  const segL = 6;

  _euler.set(opts.pitch, opts.yaw, opts.roll, 'YXZ');
  _quat.setFromEuler(_euler);
  _posVec.copy(opts.origin);
  _mat4.compose(_posVec, _quat, _scaleVec);
  _normalMat.getNormalMatrix(_mat4);

  const baseIdx = buf.vertOffset;

  for (let il = 0; il <= segL; il++) {
    const t = il / segL; // 0 = petiole base at crown shaft, ~0.38 = hastula, 1 = outer leaflet tips
    const z = t * opts.length;
    const bladeT = Math.max(0, t - 0.38);
    const archY =
      Math.sin(t * Math.PI) * opts.archLift -
      t * t * opts.archDroop -
      bladeT * bladeT * opts.tipDroop;
    const dYdZ =
      (Math.cos(t * Math.PI) * Math.PI * opts.archLift -
        2 * t * opts.archDroop -
        2 * bladeT * opts.tipDroop) /
      Math.max(0.05, opts.length);

    // Smoothly ramp umbrella dome camber from straight petiole into wide pleated fan blade
    const bladeWeight = THREE.MathUtils.smoothstep(t, 0.22, 0.52);

    for (let iw = 0; iw <= segW; iw++) {
      const s = iw / segW;
      const sn = s * 2 - 1; // -1..+1
      const x = sn * opts.width * 0.5;
      // Convex dome across fan width + subtle longitudinal V-ridge along central hastula
      const cupY = bladeWeight * ((1 - sn * sn) * opts.cupDepth - Math.abs(sn) * opts.cupDepth * 0.16);
      const dYdX =
        (bladeWeight * (-2 * sn * opts.cupDepth - Math.sign(sn) * opts.cupDepth * 0.16)) /
        Math.max(0.05, opts.width * 0.5);

      const y = archY + cupY;

      _vNorm.set(-dYdX, 1, -dYdZ).normalize().applyMatrix3(_normalMat).normalize();
      _vPos.set(x, y, z).applyMatrix4(_mat4);

      _vOut.copy(_vPos).sub(opts.aoCenter);
      _vOut.y += opts.aoRadius * 0.45;
      if (_vOut.lengthSq() > 1e-5) {
        _vOut.normalize();
      } else {
        _vOut.set(0, 1, 0);
      }
      _vNorm.lerp(_vOut, opts.normalTransferWeight).normalize();

      const distFrac = THREE.MathUtils.clamp(
        _vPos.distanceTo(opts.aoCenter) / Math.max(0.35, opts.aoRadius),
        0,
        1.15
      );
      const upBias = THREE.MathUtils.clamp(
        ((_vPos.y - opts.aoCenter.y) / Math.max(0.5, opts.aoRadius)) * 0.18 + 0.05,
        -0.14,
        0.16
      );
      const ao = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(opts.aoMin, opts.aoMax, Math.min(1, distFrac * 0.94)) + upBias,
        0.48,
        1.14
      );

      const u = opts.flipU ? 1 - s : s;
      const v = t;

      buf.positions.push(_vPos.x, _vPos.y, _vPos.z);
      buf.normals.push(_vNorm.x, _vNorm.y, _vNorm.z);
      buf.uvs.push(u, v);
      buf.colors.push(opts.tint.r * ao, opts.tint.g * ao, opts.tint.b * ao);
      buf.vertOffset++;
    }
  }

  const stride = segW + 1;
  for (let il = 0; il < segL; il++) {
    for (let iw = 0; iw < segW; iw++) {
      const a = baseIdx + il * stride + iw;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      buf.indices.push(a, c, b, b, c, d);
    }
  }
}

/**
 * Builds a complete batched 3D Windmill Palm (Trachycarpus fortunei) terminal rosette crown:
 * 4 phyllotactic tiers from hanging dried tawny skirt fronds -> wide sun-bronzed lower fans
 * -> lush radiating mid-crown windmill fans -> upright spiky young apex fans/spears.
 */
export function buildPalmCrownRosette(
  ctx: TreeBotanicalContext,
  opts: {
    crownScale: number;
    trunkTopRadius: number;
    rand: () => number;
  }
): THREE.Group {
  const { crownScale, trunkTopRadius, rand } = opts;
  const group = new THREE.Group();
  const isHigh = ctx.quality === 'high';

  const liveBuf = makeBuffer();
  const deadBuf = makeBuffer();
  const featherPalm = ctx.speciesId === 'coconut_palm';
  const livePalette = SPRIG_CONFIGS[featherPalm ? 'coconut_palm' : 'windmill_palm'].tintPalette;
  const deadPalette = featherPalm
    ? ['#c4a46a', '#b89558', '#a6844c', '#d2b57a', '#9a7844']
    : SPRIG_CONFIGS.windmill_palm_dead.tintPalette;
  const frondWidth = (len: number, spread: number) => len * (featherPalm ? 0.34 + spread * 0.08 : spread);
  const aoCenter = new THREE.Vector3(0, 0.18 * crownScale, 0);
  const aoRadius = 2.15 * crownScale;

  const goldenAngle = 2.39996323;
  let whorlIdx = 0;
  const baseYawOffset = rand() * Math.PI * 2;

  const pushPetioleRib = (
    origin: THREE.Vector3,
    yaw: number,
    pitch: number,
    length: number,
    archLift: number,
    archDroop: number,
    mat: THREE.Material
  ) => {
    const petLen = length * 0.37;
    if (petLen < 0.18) return;
    _euler.set(pitch, yaw, 0, 'YXZ');
    _quat.setFromEuler(_euler);
    const tipLocal = new THREE.Vector3(
      0,
      Math.sin(0.37 * Math.PI) * archLift - 0.37 * 0.37 * archDroop,
      petLen
    ).applyQuaternion(_quat);
    const end = origin.clone().add(tipLocal);
    const rib = buildCrownScaffoldLimb(origin, end, 0.022 * crownScale, 0.011 * crownScale, mat);
    if (rib) group.add(rib);
  };

  // Shared dried-petiole material for skirt stems
  const deadPetioleMat = new THREE.MeshStandardMaterial({
    color: featherPalm ? '#8a7044' : (SPRIG_CONFIGS.windmill_palm_dead.twigColor ?? '#7a6345'),
    roughness: 0.92,
    metalness: 0.01,
  });

  // Tier 1: Clinging weathered dried dead skirt fronds tucked tight along upper fibrous collar
  const skirtCount = isHigh ? 6 : 4;
  for (let i = 0; i < skirtCount; i++) {
    const yaw = baseYawOffset + whorlIdx++ * goldenAngle + (rand() - 0.5) * 0.28;
    const yOff = (-0.54 + (i / Math.max(1, skirtCount - 1)) * 0.32) * crownScale;
    const attachR = trunkTopRadius * 0.72;
    const origin = new THREE.Vector3(Math.sin(yaw) * attachR, yOff, Math.cos(yaw) * attachR);
    const len = (featherPalm ? 1.85 + rand() * 0.4 : 1.32 + rand() * 0.34) * crownScale;
    const width = frondWidth(len, 0.58 + rand() * 0.12);
    const pitch = 1.1 + rand() * 0.34; // tucked tightly downward along shaggy upper shaft (+63°..+82°)
    const tint = new THREE.Color(deadPalette[Math.floor(rand() * deadPalette.length)]);

    appendPalmFrondCard(deadBuf, {
      origin,
      yaw,
      pitch,
      roll: (rand() - 0.5) * 0.28,
      width,
      length: len,
      archLift: 0.03 * crownScale,
      archDroop: 0.24 * crownScale,
      tipDroop: 0.36 * crownScale,
      cupDepth: width * 0.2,
      flipU: rand() < 0.5,
      aoCenter,
      aoRadius,
      aoMin: 0.46,
      aoMax: 0.82,
      tint,
      normalTransferWeight: 0.52,
    });
    if (isHigh && i % 2 === 0) {
      pushPetioleRib(origin, yaw, pitch, len, 0.03 * crownScale, 0.24 * crownScale, deadPetioleMat);
    }
  }

  // Tier 2: Older lower mature green/sun-bronzed fronds arching wide & framing the dead skirt
  const lowerCount = isHigh ? 13 : 8;
  for (let i = 0; i < lowerCount; i++) {
    const yaw = baseYawOffset + whorlIdx++ * goldenAngle + (rand() - 0.5) * 0.22;
    const yOff = (-0.24 + (i / Math.max(1, lowerCount - 1)) * 0.28) * crownScale;
    const attachR = trunkTopRadius * 0.56;
    const origin = new THREE.Vector3(Math.sin(yaw) * attachR, yOff, Math.cos(yaw) * attachR);
    const len = (featherPalm ? 2.85 + rand() * 0.5 : 2.06 + rand() * 0.44) * crownScale;
    const width = frondWidth(len, 0.86 + rand() * 0.14);
    const pitch = 0.08 + rand() * 0.42; // spreading wide & gracefully bowing (+5°..+29°)
    const tint = new THREE.Color(livePalette[Math.floor(rand() * livePalette.length)]);
    // Subtle sun-bronzed olive warmth on oldest outer lower fans (matches reference photo!)
    tint.lerp(new THREE.Color('#d8ce8c'), 0.14 + rand() * 0.18);

    appendPalmFrondCard(liveBuf, {
      origin,
      yaw,
      pitch,
      roll: (rand() - 0.5) * 0.24,
      width,
      length: len,
      archLift: 0.16 * crownScale,
      archDroop: 0.36 * crownScale,
      tipDroop: 0.48 * crownScale,
      cupDepth: width * 0.15,
      flipU: rand() < 0.5,
      aoCenter,
      aoRadius,
      aoMin: 0.54,
      aoMax: 1.02,
      tint,
      normalTransferWeight: 0.58,
    });
    if (isHigh) {
      pushPetioleRib(origin, yaw, pitch, len, 0.16 * crownScale, 0.36 * crownScale, ctx.twigMat);
    }
  }

  // Tier 3: Main mid-crown windmill starburst fans radiating vigorously outward & slightly upward
  const midCount = isHigh ? 16 : 10;
  for (let i = 0; i < midCount; i++) {
    const yaw = baseYawOffset + whorlIdx++ * goldenAngle + (rand() - 0.5) * 0.2;
    const yOff = (-0.04 + (i / Math.max(1, midCount - 1)) * 0.32) * crownScale;
    const attachR = trunkTopRadius * 0.44;
    const origin = new THREE.Vector3(Math.sin(yaw) * attachR, yOff, Math.cos(yaw) * attachR);
    const len = (featherPalm ? 3.05 + rand() * 0.48 : 2.18 + rand() * 0.44) * crownScale;
    const width = frondWidth(len, 0.88 + rand() * 0.12);
    const pitch = -0.62 + rand() * 0.58; // lush wide starburst (-35°..-2°)
    const tint = new THREE.Color(livePalette[Math.floor(rand() * (livePalette.length - 1))]);

    appendPalmFrondCard(liveBuf, {
      origin,
      yaw,
      pitch,
      roll: (rand() - 0.5) * 0.22,
      width,
      length: len,
      archLift: 0.14 * crownScale,
      archDroop: 0.26 * crownScale,
      tipDroop: 0.34 * crownScale,
      cupDepth: width * 0.14,
      flipU: rand() < 0.5,
      aoCenter,
      aoRadius,
      aoMin: 0.62,
      aoMax: 1.1,
      tint,
      normalTransferWeight: 0.6,
    });
    if (isHigh) {
      pushPetioleRib(origin, yaw, pitch, len, 0.14 * crownScale, 0.26 * crownScale, ctx.twigMat);
    }
  }

  // Tier 4: Upper radiant halo fans building the full rounded-oval Trachycarpus silhouette
  const upperHaloCount = isHigh ? 11 : 7;
  for (let i = 0; i < upperHaloCount; i++) {
    const yaw = baseYawOffset + whorlIdx++ * goldenAngle + (rand() - 0.5) * 0.22;
    const yOff = (0.14 + (i / Math.max(1, upperHaloCount - 1)) * 0.26) * crownScale;
    const attachR = trunkTopRadius * 0.28;
    const origin = new THREE.Vector3(Math.sin(yaw) * attachR, yOff, Math.cos(yaw) * attachR);
    const len = (featherPalm ? 2.7 + rand() * 0.4 : 1.92 + rand() * 0.36) * crownScale;
    const width = frondWidth(len, 0.84 + rand() * 0.12);
    const pitch = -1.12 + rand() * 0.48; // sweeping upward (-64°..-37°)
    const tint = new THREE.Color(livePalette[Math.floor(rand() * 3)]);
    tint.lerp(new THREE.Color('#eef7d4'), 0.08);

    appendPalmFrondCard(liveBuf, {
      origin,
      yaw,
      pitch,
      roll: (rand() - 0.5) * 0.2,
      width,
      length: len,
      archLift: 0.08 * crownScale,
      archDroop: 0.16 * crownScale,
      tipDroop: 0.22 * crownScale,
      cupDepth: width * 0.13,
      flipU: rand() < 0.5,
      aoCenter,
      aoRadius,
      aoMin: 0.68,
      aoMax: 1.12,
      tint,
      normalTransferWeight: 0.62,
    });
    if (isHigh && i % 2 === 0) {
      pushPetioleRib(origin, yaw, pitch, len, 0.08 * crownScale, 0.16 * crownScale, ctx.twigMat);
    }
  }

  // Tier 5: Inner upright young emerald crown fans & emerging vertical starburst crest
  const topCount = isHigh ? 7 : 5;
  for (let i = 0; i < topCount; i++) {
    const yaw = baseYawOffset + whorlIdx++ * goldenAngle + (rand() - 0.5) * 0.24;
    const yOff = (0.28 + (i / Math.max(1, topCount - 1)) * 0.22) * crownScale;
    const attachR = trunkTopRadius * 0.16;
    const origin = new THREE.Vector3(Math.sin(yaw) * attachR, yOff, Math.cos(yaw) * attachR);
    const len = (featherPalm ? 2.25 + rand() * 0.36 : 1.62 + rand() * 0.34) * crownScale;
    const width = frondWidth(len, 0.74 + rand() * 0.12);
    const pitch = -1.48 + rand() * 0.36; // steep upright spiky crest (-85°..-64°)
    const tint = new THREE.Color(livePalette[Math.floor(rand() * 3)]);
    tint.lerp(new THREE.Color('#eef7d4'), 0.16);

    appendPalmFrondCard(liveBuf, {
      origin,
      yaw,
      pitch,
      roll: (rand() - 0.5) * 0.18,
      width,
      length: len,
      archLift: 0.05 * crownScale,
      archDroop: 0.1 * crownScale,
      tipDroop: 0.15 * crownScale,
      cupDepth: width * 0.11,
      flipU: rand() < 0.5,
      aoCenter,
      aoRadius,
      aoMin: 0.74,
      aoMax: 1.14,
      tint,
      normalTransferWeight: 0.62,
    });
  }

  if (liveBuf.vertOffset > 0) {
    const liveMesh = new THREE.Mesh(finalizeBufferGeometry(liveBuf, true), ctx.liveMat);
    liveMesh.customDepthMaterial = ctx.liveDepthMat;
    liveMesh.castShadow = isHigh;
    liveMesh.receiveShadow = true;
    liveMesh.userData = { isBotanicalFoliage: true, leafShadowCard: true };
    group.add(liveMesh);
  }

  if (deadBuf.vertOffset > 0) {
    const deadMesh = new THREE.Mesh(finalizeBufferGeometry(deadBuf, true), ctx.deadMat);
    deadMesh.customDepthMaterial = ctx.deadDepthMat;
    deadMesh.castShadow = isHigh;
    deadMesh.receiveShadow = true;
    deadMesh.userData = { isBotanicalFoliage: true, leafShadowCard: true };
    group.add(deadMesh);
  }

  return group;
}

/**
 * Builds a single interactive prunable Windmill Palm frond aligned along +X (matching TreeGenerator's
 * branchGroup coordinate frame) with a real 3D arching petiole spine and sculptural pleated 3D fan.
 */
export function buildSinglePalmFrond(
  ctx: TreeBotanicalContext,
  opts: {
    length: number;
    branchPitch: number; // TreeGenerator convention: + upward, - downward
    isDeadSkirt: boolean;
    rand: () => number;
  }
): THREE.Group {
  const { length, branchPitch, isDeadSkirt, rand } = opts;
  const group = new THREE.Group();
  const buf = makeBuffer();
  const featherPalm = ctx.speciesId === 'coconut_palm';
  const palette = isDeadSkirt
    ? featherPalm
      ? ['#c4a46a', '#b89558', '#a6844c', '#d2b57a']
      : SPRIG_CONFIGS.windmill_palm_dead.tintPalette
    : SPRIG_CONFIGS[featherPalm ? 'coconut_palm' : 'windmill_palm'].tintPalette;
  const tint = new THREE.Color(palette[Math.floor(rand() * palette.length)]);
  const width = length * (featherPalm ? (isDeadSkirt ? 0.3 : 0.38) : isDeadSkirt ? 0.62 : 0.88);
  const archLift = (isDeadSkirt ? 0.05 : 0.14) * (length / 1.8);
  const archDroop = (isDeadSkirt ? 0.28 : 0.34) * (length / 1.8);
  const tipDroop = (isDeadSkirt ? 0.42 : 0.40) * (length / 1.8);
  // Convert TreeGenerator branchPitch (+up) to card pitch (+down), oriented along +X via yaw=+PI/2
  const cardPitch = -branchPitch;

  appendPalmFrondCard(buf, {
    origin: new THREE.Vector3(0, 0, 0),
    yaw: Math.PI / 2,
    pitch: cardPitch,
    roll: (rand() - 0.5) * 0.2,
    width,
    length,
    archLift,
    archDroop,
    tipDroop,
    cupDepth: width * (isDeadSkirt ? 0.18 : 0.15),
    flipU: rand() < 0.5,
    aoCenter: new THREE.Vector3(0, 0.2, 0),
    aoRadius: Math.max(1.2, length * 1.15),
    aoMin: isDeadSkirt ? 0.58 : 0.66,
    aoMax: isDeadSkirt ? 0.94 : 1.08,
    tint,
    normalTransferWeight: 0.54,
  });

  const mat = isDeadSkirt ? ctx.deadMat : ctx.liveMat;
  const depthMat = isDeadSkirt ? ctx.deadDepthMat : ctx.liveDepthMat;
  const mesh = new THREE.Mesh(finalizeBufferGeometry(buf, true), mat);
  mesh.customDepthMaterial = depthMat;
  mesh.castShadow = ctx.quality === 'high';
  mesh.receiveShadow = true;
  mesh.userData = { isBotanicalFoliage: true, leafShadowCard: true };
  group.add(mesh);

  // Tapered 3D petiole spine along +X from base to hastula so frond reads solid edge-on
  const petLen = length * 0.39;
  const petEnd = new THREE.Vector3(
    Math.cos(branchPitch) * petLen,
    Math.sin(branchPitch) * petLen + Math.sin(0.39 * Math.PI) * archLift - 0.39 * 0.39 * archDroop,
    0
  );
  const petMat = isDeadSkirt
    ? new THREE.MeshStandardMaterial({
        color: featherPalm ? '#8a7044' : (SPRIG_CONFIGS.windmill_palm_dead.twigColor ?? '#7a6345'),
        roughness: 0.92,
        metalness: 0.01,
      })
    : ctx.twigMat;
  const petMesh = buildCrownScaffoldLimb(new THREE.Vector3(0, 0, 0), petEnd, 0.028, 0.014, petMat);
  if (petMesh) group.add(petMesh);

  return group;
}

