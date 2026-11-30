import type { SpeciesId } from '../types';
import type { BotanicalSprigId } from '../graphics/FoliageCardBuilder';

/**
 * Growth numbers TreeGenerator used to special-case per species.
 * A habit record replaces those ternaries. Coast live oak and Swedish columnar aspen are the first two.
 */
export interface SpeciesHabit {
  bole: 'wide_oak' | 'straight';
  snagColor?: string;
  /** Sweep and twist as fractions of height: base + rand * spread. */
  sweep?: [number, number];
  twist?: [number, number];
  widthSpread: number;
  branchPitch: (heightFrac: number, rand: () => number) => number;
  limbFoliageMul: number;
  seg2PitchDelta: number;
  branchCount: (hazardBranches: number) => number;
  attachHeight: (index: number, total: number, rand: () => number) => number;
  limbLayout: 'wide_oak' | 'column';
  domeCenterFrac: number;
  domeClusters: number;
  domeRadiusFrac: number;
  domeFoliageScale: number;
  domeHorizTaper: (phi: number) => number;
  domeVertical: number;
  autumnSprigId?: BotanicalSprigId;
}

const OAK_BANDS = [0.2, 0.26, 0.32, 0.38, 0.44, 0.5, 0.56, 0.24, 0.36, 0.46];

const HABITS: Partial<Record<SpeciesId, SpeciesHabit>> = {
  california_red_oak: {
    bole: 'wide_oak',
    snagColor: '#5c564e',
    sweep: [0.07, 0.04],
    twist: [0.04, 0.03],
    widthSpread: 7.1,
    branchPitch: (heightFrac, rand) => (heightFrac < 0.32 ? -0.08 : 0.02) + (rand() - 0.5) * 0.2,
    limbFoliageMul: 1,
    seg2PitchDelta: -0.22,
    branchCount: (hazardBranches) => Math.max(8, hazardBranches + 4),
    attachHeight: (index, _total, rand) => OAK_BANDS[index % OAK_BANDS.length] + (rand() - 0.5) * 0.04,
    limbLayout: 'wide_oak',
    domeCenterFrac: 0.7,
    domeClusters: 16,
    domeRadiusFrac: 0.38,
    domeFoliageScale: 1.65,
    domeHorizTaper: (phi) => Math.sin(phi),
    domeVertical: 0.4,
    autumnSprigId: 'california_red_oak_autumn',
  },
  swedish_columnar_aspen: {
    bole: 'straight',
    widthSpread: 2.15,
    branchPitch: (_heightFrac, rand) => 1.02 + rand() * 0.18,
    limbFoliageMul: 2.15,
    seg2PitchDelta: -0.04,
    branchCount: (hazardBranches) => Math.max(16, hazardBranches + 10),
    attachHeight: (index, total, rand) =>
      0.18 + (index / Math.max(1, total)) * 0.56 + (rand() - 0.5) * 0.03,
    limbLayout: 'column',
    domeCenterFrac: 0.86,
    domeClusters: 18,
    domeRadiusFrac: 0.13,
    domeFoliageScale: 1.2,
    domeHorizTaper: (phi) => 0.38 + 0.22 * Math.sin(phi),
    domeVertical: 1.85,
    autumnSprigId: 'swedish_columnar_aspen_autumn',
  },
};

export function speciesHabit(speciesId: SpeciesId): SpeciesHabit | undefined {
  return HABITS[speciesId];
}
