import { ContractSpec, DropZoneSpec, HazardSpec, SiteId, SpeciesId, TreePlacementSpec, WeatherId } from '../types';
import { CAMPAIGN_JOBS } from './campaignJobs';
import { SPECIES_LIST } from './species';
import { speciesTurnsInAutumn } from '../graphics/FoliageCardBuilder';
import { isInWatercourse } from '../graphics/EnvironmentBuilder';

const SANDBOX_WEATHER_OPTIONS: WeatherId[] = [
  'sunny_morning',
  'misty_fog',
  'light_rain',
  'golden_hour',
  'coastal_gale',
];

const SANDBOX_HEIGHT_BY_SPECIES: Record<SpeciesId, number> = {
  douglas_fir: 26,
  grand_fir: 27,
  western_red_cedar: 22,
  yellow_cedar: 23.5,
  eastern_white_cedar: 14,
  sitka_spruce: 23,
  bigleaf_maple: 18,
  red_alder: 16,
  western_hemlock: 22,
  western_yew: 9.5,
  weeping_willow: 16.5,
  weeping_birch: 16.5,
  paper_birch: 16,
  california_red_oak: 16,
  japanese_maple: 8.5,
  lilac: 7.5,
  smoke_tree: 8.5,
  white_poplar: 20,
  black_cottonwood: 26,
  green_ash: 18,
  crabapple: 7.2,
  japanese_elm: 15,
  arbutus: 14.5,
  garry_oak: 15.5,
  california_redwood: 28,
  giant_sequoia: 35,
  rhododendron: 7.2,
  english_holly: 10.5,
  eucalyptus: 23,
  ponderosa_pine: 24,
  western_larch: 25,
  blue_spruce: 19,
  engelmann_spruce: 22,
  black_spruce: 12,
  norfolk_island_pine: 8,
  western_white_pine: 26,
  lodgepole_pine: 22,
  rocky_mountain_juniper: 10.5,
  chokecherry: 7.5,
  trembling_aspen: 17.5,
  swedish_columnar_aspen: 14,
  windmill_palm: 9.2,
  coconut_palm: 18.5,
  dragon_tree: 8.5,
  bottle_tree: 6.0,
};

function sandboxRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

function sandboxHazardsForSite(site: SiteId): HazardSpec[] {
  const isTown = site === 'coastal_town';
  const isHeadland = site === 'pacific_headland';
  const isKootenay = site === 'kootenay_rockies';
  const isSocotra = site === 'socotra_island';
  return isTown
    ? [
        { id: 'sb-house', label: 'Craftsman House', type: 'house', x: -12.5, z: 3.5, radius: 5.5, rotation: 0.1 },
        { id: 'sb-fence', label: 'White Picket Fence', type: 'picket_fence', x: 1.5, z: 11.2, radius: 2.2, width: 8.5, rotation: 0 },
      ]
    : isHeadland
      ? [
          { id: 'sb-gazebo', label: 'Headland Gazebo', type: 'gazebo', x: -11.5, z: -7.5, radius: 4.2, width: 6, depth: 6 },
          { id: 'sb-fence', label: 'Headland Trail Rail', type: 'fence', x: -5.5, z: 11.0, radius: 2.4, width: 8.5, depth: 1.2, rotation: 0.15 },
        ]
      : isSocotra
        ? [
            { id: 'sb-sap-dragon', label: 'Protected Young Dragon Tree', type: 'sapling', species: 'dragon_tree', x: -10.5, z: -7.5, radius: 2.6 },
            { id: 'sb-fence', label: 'Plateau Trail Rail', type: 'fence', x: -5.5, z: 11.0, radius: 2.4, width: 8.5, depth: 1.2, rotation: 0.14 },
          ]
        : isKootenay
        ? [
            { id: 'sb-aframe', label: 'Kootenay A-Frame', type: 'aframe', x: -11.5, z: -7.5, radius: 5.2, rotation: 0.35 },
            { id: 'sb-fence', label: 'Split-Rail Fence', type: 'fence', x: -6.0, z: 11.0, radius: 2.4, width: 8.5, depth: 1.2, rotation: 0.12 },
          ]
        : [
            { id: 'sb-shed', label: 'Woodshed', type: 'shed', x: -11.5, z: -7.5, radius: 3.5, width: 4.6, depth: 3.6, rotation: 0.2 },
            { id: 'sb-sap', label: 'Protected Sapling', type: 'sapling', species: 'western_red_cedar', x: -6.5, z: 11.0, radius: 2.4 },
          ];
}

/** True when a trunk base would sit in a road, creek, pond, or driveway. */
function sandboxGroundBlocked(site: SiteId, x: number, z: number): boolean {
  if (site === 'coastal_town') {
    if (z > 9.2) return true;
    if (Math.hypot((x + 11.5) / 6.4, (z + 9.5) / 5.2) < 1) return true;
  }
  if (site === 'misty_creek') {
    const creekZ =
      12.2 +
      Math.sin(x * 0.105 - 0.85) * 3.4 +
      Math.cos(x * 0.21 + 0.35) * 1.15 +
      9 * Math.exp(-((x + 6.5) * (x + 6.5)) / 50);
    const halfWidth = 2.6 + Math.sin(x * 0.15 + 1.0) * 0.5;
    if (Math.abs(z - creekZ) < halfWidth + 3.4) return true;
  }
  if (site === 'coastal_homestead') {
    const laneX = -0.15 + Math.sin((z + 2.5) * 0.205) * 2;
    if (z > -14 && Math.abs(x - laneX) < 3.8) return true;
  }
  return false;
}

function pickSandboxTreePositions(
  count: number,
  site: SiteId,
  rand: () => number
): { x: number; z: number }[] {
  const hazards = sandboxHazardsForSite(site);
  const playRadius = site === 'coastal_town' ? 16.5 : 17;
  const sepFloor = count <= 1 ? 0 : count === 2 ? 14 : count === 3 ? 12 : 10;
  const placed: { x: number; z: number }[] = [];

  const hardClear = (x: number, z: number) => {
    if (Math.hypot(x, z) > playRadius) return false;
    if (sandboxGroundBlocked(site, x, z)) return false;
    if (hazards.some((h) => Math.hypot(x - h.x, z - h.z) < h.radius + 4.5)) return false;
    return true;
  };

  const nearestDist = (x: number, z: number) =>
    placed.reduce((best, p) => Math.min(best, Math.hypot(x - p.x, z - p.z)), Infinity);

  for (let t = 0; t < count; t++) {
    let best: { x: number; z: number } | null = null;
    let bestSpread = -1;
    let loose: { x: number; z: number } | null = null;
    let looseSpread = -1;
    for (let attempt = 0; attempt < 220; attempt++) {
      const ang = rand() * Math.PI * 2;
      const rad = playRadius * Math.sqrt(0.28 + rand() * 0.72);
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      if (!hardClear(x, z)) continue;
      const spread = placed.length === 0 ? playRadius - rad * 0.2 : nearestDist(x, z);
      if (spread > looseSpread) {
        looseSpread = spread;
        loose = { x, z };
      }
      if (placed.length > 0 && spread < sepFloor) continue;
      if (spread > bestSpread) {
        bestSpread = spread;
        best = { x, z };
      }
    }
    const spot = best ?? loose ?? { x: Math.cos(t * 2.4) * 12, z: Math.sin(t * 2.4) * 12 };
    placed.push({
      x: Math.round(spot.x * 10) / 10,
      z: Math.round(spot.z * 10) / 10,
    });
  }
  return placed;
}

/** World point inside a drop-zone rectangle. Long axis follows `angle`, matching the landing mat. */
function dropZoneLocalToWorld(
  zone: Pick<DropZoneSpec, 'x' | 'z' | 'angle'>,
  lx: number,
  lz: number
): { x: number; z: number } {
  const cos = Math.cos(zone.angle);
  const sin = Math.sin(zone.angle);
  return {
    x: zone.x + lx * cos - lz * sin,
    z: zone.z + lx * sin + lz * cos,
  };
}

/** How many samples of the landing mat sit in open water. 0 means the strip is dry. */
function dropZoneWaterHits(site: SiteId, zone: DropZoneSpec, margin = 0.55): number {
  const stepsL = Math.max(6, Math.ceil(zone.length / 0.85));
  const stepsW = Math.max(3, Math.ceil(zone.width / 0.7));
  let hits = 0;
  for (let i = 0; i <= stepsL; i++) {
    const lx = -zone.length / 2 + (i / stepsL) * zone.length;
    for (let j = 0; j <= stepsW; j++) {
      const lz = -zone.width / 2 + (j / stepsW) * zone.width;
      const p = dropZoneLocalToWorld(zone, lx, lz);
      if (isInWatercourse(site, p.x, p.z, margin)) hits++;
    }
  }
  return hits;
}

/** True when the fall midpoint still sits inside the strip, using the same local frame as scoring. */
function dropZoneCoversFall(zone: DropZoneSpec, treeX: number, treeZ: number, height: number): boolean {
  const midX = treeX + Math.cos(zone.angle) * height * 0.52;
  const midZ = treeZ + Math.sin(zone.angle) * height * 0.52;
  const relX = midX - zone.x;
  const relZ = midZ - zone.z;
  const cosA = Math.cos(-zone.angle);
  const sinA = Math.sin(-zone.angle);
  const localX = relX * cosA - relZ * sinA;
  const localZ = relX * sinA + relZ * cosA;
  return Math.abs(localX) < zone.length * 0.42 && Math.abs(localZ) < zone.width * 0.42;
}

/**
 * Slide a landing strip off the creek or pond. The strip stays in front of the tree
 * so a correct fell still lands on it. Dry strips are left exactly as authored.
 */
export function settleDropZoneOffWater(
  site: SiteId,
  treeX: number,
  treeZ: number,
  height: number,
  zone: DropZoneSpec
): void {
  if (dropZoneWaterHits(site, zone) === 0) return;

  const lengths = [zone.length, Math.max(10, zone.length * 0.85)];
  const widths = [zone.width, Math.max(4.4, zone.width - 1.4)];
  let best: DropZoneSpec | null = null;
  let bestHits = Infinity;

  for (const length of lengths) {
    for (const width of widths) {
      for (let step = 0; step <= 24; step++) {
        const signs = step === 0 ? [1] : [1, -1];
        for (const sign of signs) {
          const angle = zone.angle + sign * step * (Math.PI / 24);
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const px = -sin;
          const pz = cos;
          for (const near of [0.6, 1.6, 2.8, 4.2]) {
            for (const side of [0, 1.2, -1.2, 2.15, -2.15]) {
              if (Math.abs(side) > width * 0.4) continue;
              const d = near + length / 2;
              const candidate: DropZoneSpec = {
                ...zone,
                x: treeX + cos * d + px * side,
                z: treeZ + sin * d + pz * side,
                angle,
                length,
                width,
              };
              if (!dropZoneCoversFall(candidate, treeX, treeZ, height)) continue;
              const wet = dropZoneWaterHits(site, candidate);
              if (wet === 0) {
                zone.x = Math.round(candidate.x * 10) / 10;
                zone.z = Math.round(candidate.z * 10) / 10;
                zone.angle = angle;
                zone.length = length;
                zone.width = width;
                return;
              }
              if (wet < bestHits) {
                bestHits = wet;
                best = candidate;
              }
            }
          }
        }
      }
    }
  }

  if (best) {
    zone.x = Math.round(best.x * 10) / 10;
    zone.z = Math.round(best.z * 10) / 10;
    zone.angle = best.angle;
    zone.length = best.length;
    zone.width = best.width;
  }
}

/** Street, sidewalk, or homestead lane. These are not hazard meshes, but a stem must not be aimed across them. */
function protectedSurfaceLabel(site: SiteId, x: number, z: number): string | null {
  if (site === 'coastal_town') {
    // Asphalt is 6.8m deep at z=16.5. Sidewalks are 1.3m deep at z=12.45 and z=20.55.
    if (z > 13.05 && z < 19.95) return 'Street';
    if ((z > 11.7 && z <= 13.05) || (z >= 19.95 && z < 21.35)) return 'Sidewalk';
  }
  if (site === 'coastal_homestead' && z >= -12.5 && z <= 36) {
    const laneX = -0.15 + Math.sin((z + 2.5) * 0.205) * 2;
    if (Math.abs(x - laneX) < 2.75) return 'Driveway';
  }
  return null;
}

/** Hazard disc, or the full fence/building footprint when width is set. */
function pointInHazard(h: HazardSpec, x: number, z: number, pad: number): boolean {
  const dx = x - h.x;
  const dz = z - h.z;
  if (h.width !== undefined) {
    const rot = h.rotation ?? 0;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const halfW = h.width / 2 + pad;
    const halfD = (h.depth ?? 1.15) / 2 + pad;
    if (Math.abs(lx) <= halfW && Math.abs(lz) <= halfD) return true;
  }
  return dx * dx + dz * dz < (h.radius + pad) * (h.radius + pad);
}

/**
 * Names of protected things a stem would cross: hazard footprints (the whole fence,
 * not only its warning ring) plus the street, sidewalk, and homestead lane.
 */
export function protectedStemLabels(
  site: SiteId,
  hazards: readonly HazardSpec[],
  treeX: number,
  treeZ: number,
  height: number,
  angle: number
): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    if (seen.has(label)) return;
    seen.add(label);
    labels.push(label);
  };
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const px = -sin;
  const pz = cos;
  const steps = Math.max(8, Math.ceil(height / 0.75));
  for (let i = 1; i <= steps; i++) {
    const dist = (i / steps) * height;
    const crown = dist > height * 0.48 ? 1.35 : 0.7;
    for (const side of [0, crown, -crown]) {
      const x = treeX + cos * dist + px * side;
      const z = treeZ + sin * dist + pz * side;
      const surface = protectedSurfaceLabel(site, x, z);
      if (surface) add(surface);
      for (const h of hazards) {
        if (pointInHazard(h, x, z, 0.55)) add(h.label);
      }
    }
  }
  return labels;
}

interface LandingScore {
  surface: number;
  hazard: number;
  water: number;
  tree: number;
}

function worseLanding(a: LandingScore, b: LandingScore): boolean {
  if (a.surface !== b.surface) return a.surface > b.surface;
  if (a.hazard !== b.hazard) return a.hazard > b.hazard;
  if (a.water !== b.water) return a.water > b.water;
  return a.tree > b.tree;
}

function landingIsClear(score: LandingScore): boolean {
  return score.surface === 0 && score.hazard === 0 && score.water === 0 && score.tree === 0;
}

/** Samples of the landing mat and the fall path. Streets and fences outrank a merely wet strip. */
function scoreLanding(
  site: SiteId,
  zone: DropZoneSpec,
  treeX: number,
  treeZ: number,
  height: number,
  hazards: readonly HazardSpec[],
  trunks: readonly { x: number; z: number }[]
): LandingScore {
  const score: LandingScore = { surface: 0, hazard: 0, water: 0, tree: 0 };
  const note = (x: number, z: number) => {
    if (protectedSurfaceLabel(site, x, z)) score.surface++;
    else if (hazards.some((h) => pointInHazard(h, x, z, 0.7))) score.hazard++;
    else if (isInWatercourse(site, x, z, 0.45)) score.water++;
    else if (trunks.some((t) => Math.hypot(x - t.x, z - t.z) < 2.6)) score.tree++;
  };

  const stepsL = Math.max(6, Math.ceil(zone.length / 0.9));
  const stepsW = Math.max(3, Math.ceil(zone.width / 0.75));
  for (let i = 0; i <= stepsL; i++) {
    const lx = -zone.length / 2 + (i / stepsL) * zone.length;
    for (let j = 0; j <= stepsW; j++) {
      const lz = -zone.width / 2 + (j / stepsW) * zone.width;
      const p = dropZoneLocalToWorld(zone, lx, lz);
      note(p.x, p.z);
    }
  }

  const cos = Math.cos(zone.angle);
  const sin = Math.sin(zone.angle);
  const px = -sin;
  const pz = cos;
  const steps = Math.max(8, Math.ceil(height / 0.75));
  for (let i = 1; i <= steps; i++) {
    const dist = (i / steps) * height;
    const crown = dist > height * 0.48 ? 1.35 : 0.7;
    for (const side of [0, crown, -crown]) {
      note(treeX + cos * dist + px * side, treeZ + sin * dist + pz * side);
    }
  }
  return score;
}

/**
 * Free Cut landing. Starts aimed away from the street or lane, then walks headings
 * until the mat and the fall path miss fences, buildings, water, and paved ground.
 */
function placeSandboxDropZone(
  site: SiteId,
  treeX: number,
  treeZ: number,
  height: number,
  hazards: readonly HazardSpec[],
  trunks: readonly { x: number; z: number }[],
  rand: () => number,
  label: string
): DropZoneSpec {
  let away = rand() * Math.PI * 2;
  if (site === 'coastal_town') away = -Math.PI / 2 + (rand() - 0.5) * 1.1;
  if (site === 'coastal_homestead') {
    const laneX = -0.15 + Math.sin((treeZ + 2.5) * 0.205) * 2;
    away = treeX >= laneX ? 0.15 : Math.PI - 0.15;
    away += (rand() - 0.5) * 0.8;
  }

  const lengths = [Math.max(10, height + 1.5), Math.max(10, height * 0.9)];
  const widths = [6, 5.1, 4.5];
  let best: DropZoneSpec | null = null;
  let bestScore: LandingScore | null = null;

  for (const length of lengths) {
    for (const width of widths) {
      for (let step = 0; step <= 36; step++) {
        const signs = step === 0 ? [1] : [1, -1];
        for (const sign of signs) {
          const angle = away + sign * step * (Math.PI / 36);
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const px = -sin;
          const pz = cos;
          for (const near of [0.6, 1.8, 3.2]) {
            for (const side of [0, 1.4, -1.4, 2.4, -2.4]) {
              if (Math.abs(side) > width * 0.42) continue;
              const d = near + length / 2;
              const candidate: DropZoneSpec = {
                x: treeX + cos * d + px * side,
                z: treeZ + sin * d + pz * side,
                angle,
                length,
                width,
                label,
              };
              if (!dropZoneCoversFall(candidate, treeX, treeZ, height)) continue;
              const score = scoreLanding(site, candidate, treeX, treeZ, height, hazards, trunks);
              if (landingIsClear(score)) {
                candidate.x = Math.round(candidate.x * 10) / 10;
                candidate.z = Math.round(candidate.z * 10) / 10;
                return candidate;
              }
              if (!bestScore || worseLanding(bestScore, score)) {
                bestScore = score;
                best = candidate;
              }
            }
          }
        }
      }
    }
  }

  const zone = best ?? {
    x: treeX + Math.cos(away) * (height * 0.5),
    z: treeZ + Math.sin(away) * (height * 0.5),
    angle: away,
    length: Math.max(10, height + 1.5),
    width: 6,
    label,
  };
  zone.x = Math.round(zone.x * 10) / 10;
  zone.z = Math.round(zone.z * 10) / 10;
  return zone;
}

/** Opening Career job. Start Game and Quick Fell both use this creek alder. */
export const OPENING_CAREER_JOB_ID = 'c2-creek-alder';

/** One line of intent for the creek alder arrival. Interaction teaches the cut. */
export const CREEK_ALDER_ARRIVAL_LINE = 'Land the alder in the meadow. Keep the fence intact.';

export interface CareerChapter {
  id: string;
  title: string;
  jobIds: readonly string[];
}

/** Career chapters shown on the Jobs board. Chapter order is campaign order. */
export const CAREER_CHAPTERS: readonly CareerChapter[] = [
  {
    id: 'first-calls',
    title: 'First Calls',
    jobIds: ['c2-creek-alder', 'c1-homestead-prune', 'c3-cedar-over-shed'],
  },
  {
    id: 'backyards',
    title: 'Backyards',
    jobIds: [
      'c4-maple-crown',
      'c12-headland-savanna',
      'c9b-coastal-palms',
      'c9c-coastal-birches',
      'c9-pondside-willow',
    ],
  },
  {
    id: 'wind-country',
    title: 'Wind Country',
    jobIds: [
      'c5-timber-ridge',
      'c15-kootenay-aframe',
      'c16-larch-aspen-cabin',
      'c19-nootka-bluff',
      'c6-bluff-sitka',
    ],
  },
  {
    id: 'tight-quarters',
    title: 'Tight Quarters',
    jobIds: [
      'c10-hedge-smoke',
      'c7-tight-clearance',
      'c11-roadside-poplars',
      'c13-redwood-grove',
      'c14-eucalyptus-windbreak',
      'c17-rockies-white-pine',
    ],
  },
  {
    id: 'master-arborist',
    title: 'Master Arborist',
    jobIds: [
      'c18-sequoia-monarchs',
      'c20-kootenay-gold',
      'c21-scarlet-town',
      'c22-valley-color',
      'c8-cascadia-master',
    ],
  },
];

/** Campaign jobs in chapter order. `index` is renumbered 1–N; saves stay keyed by job id. */
export const CAMPAIGN_CONTRACTS: ContractSpec[] = (() => {
  const jobsById = new Map(CAMPAIGN_JOBS.map((job) => [job.id, job]));
  const seen = new Set<string>();
  const ordered: ContractSpec[] = [];
  for (const chapter of CAREER_CHAPTERS) {
    for (const id of chapter.jobIds) {
      const job = jobsById.get(id);
      if (!job) throw new Error(`Career chapter job is missing: ${id}`);
      if (seen.has(id)) throw new Error(`Career chapter job is listed twice: ${id}`);
      seen.add(id);
      ordered.push(job);
    }
  }
  for (const job of CAMPAIGN_JOBS) {
    if (!seen.has(job.id)) throw new Error(`Campaign job is not in a career chapter: ${job.id}`);
  }
  if (ordered.length !== 24) throw new Error(`Career must keep all 24 jobs, found ${ordered.length}`);
  if (ordered[0]?.id !== OPENING_CAREER_JOB_ID) {
    throw new Error('Career must open with Creekside Alder Felling');
  }
  return ordered.map((c, i) => ({ ...c, index: i + 1 }));
})();

export function getCareerChapterJobs(chapter: CareerChapter): ContractSpec[] {
  return chapter.jobIds
    .map((id) => CAMPAIGN_CONTRACTS.find((job) => job.id === id))
    .filter((job): job is ContractSpec => job !== undefined);
}

/**
 * Level-up jobs sit at the chapter that introduces each Arborist Level.
 * Completing the old Level 5 finale still raises a save that already beat it.
 */
export const LEVEL_GATE_CONTRACT_IDS: Record<number, string> = {
  1: 'c2-creek-alder',
  2: 'c3-cedar-over-shed',
  3: 'c5-timber-ridge',
  4: 'c6-bluff-sitka',
  5: 'c18-sequoia-monarchs',
};

const LEGACY_LEVEL_GATE_IDS: Record<number, readonly string[]> = {
  5: ['c8-cascadia-master'],
};

export type CampaignCompletionMap = Record<string, { stars: number; score: number; earnings: number }>;

export function derivePlayerLevel(
  completed: CampaignCompletionMap,
  savedLevel: number | undefined = undefined
): number {
  let derived = 1;
  for (let d = 1; d <= 5; d++) {
    const gateId = LEVEL_GATE_CONTRACT_IDS[d];
    if (gateId && completed[gateId]) derived = Math.max(derived, d);
    for (const legacyId of LEGACY_LEVEL_GATE_IDS[d] ?? []) {
      if (completed[legacyId]) derived = Math.max(derived, d);
    }
  }
  if (savedLevel !== undefined) return Math.max(derived, savedLevel, 1);
  return Math.max(derived, 1);
}

export function isCampaignJobUnlocked(contract: ContractSpec, playerLevel: number): boolean {
  if (contract.difficulty <= playerLevel) return true;
  const previewId = LEVEL_GATE_CONTRACT_IDS[playerLevel + 1];
  return previewId !== undefined && contract.id === previewId;
}

export function getLevelGateJob(difficulty: number): ContractSpec | undefined {
  const id = LEVEL_GATE_CONTRACT_IDS[difficulty];
  return id ? CAMPAIGN_CONTRACTS.find((c) => c.id === id) : undefined;
}

/** Species & environments unlocked immediately in Free Cut Setup without requiring prior campaign progress. */
export const ALWAYS_UNLOCKED_SPECIES: readonly SpeciesId[] = [
  'weeping_birch',
  'paper_birch',
  'california_red_oak',
  'swedish_columnar_aspen',
  'engelmann_spruce',
  'black_spruce',
  'norfolk_island_pine',
  'lodgepole_pine',
  'black_cottonwood',
  'green_ash',
  'crabapple',
  'japanese_elm',
  'dragon_tree',
  'bottle_tree',
  'eastern_white_cedar',
  'english_holly',
  'coconut_palm',
  'grand_fir',
  'rocky_mountain_juniper',
  'western_yew',
];
export const ALWAYS_UNLOCKED_SITES: readonly SiteId[] = ['coastal_town', 'pacific_headland', 'kootenay_rockies', 'misty_creek', 'socotra_island', 'timber_ridge', 'storm_bluff'];

/**
 * Free Cut species gate. When on, every species is selectable in Free Cut
 * regardless of campaign progress. Saved discoveries stay unchanged.
 * Defaults on for playtesting; a settings toggle or cheat can call the setter later.
 */
let sandboxUnlockAllSpecies = true;

export function setSandboxUnlockAllSpecies(enabled: boolean): void {
  sandboxUnlockAllSpecies = enabled;
}

export function isSandboxUnlockAllSpecies(): boolean {
  return sandboxUnlockAllSpecies;
}

/**
 * Free Cut environment gate. When on, every site is selectable in Free Cut
 * regardless of campaign progress. Saved discoveries stay unchanged.
 * Defaults on for playtesting, the same way the species gate does.
 */
let sandboxUnlockAllSites = true;

export function setSandboxUnlockAllSites(enabled: boolean): void {
  sandboxUnlockAllSites = enabled;
}

export function isSandboxUnlockAllSites(): boolean {
  return sandboxUnlockAllSites;
}

const ALL_SANDBOX_SITES: readonly SiteId[] = [
  'coastal_homestead',
  'misty_creek',
  'timber_ridge',
  'storm_bluff',
  'coastal_town',
  'pacific_headland',
  'kootenay_rockies',
  'socotra_island',
];

/** Species the Free Cut setup and randomizer may use. */
export function sandboxAvailableSpecies(encountered: readonly SpeciesId[]): SpeciesId[] {
  if (sandboxUnlockAllSpecies) return SPECIES_LIST.map((s) => s.id);
  return [...encountered];
}

/** Environments the Free Cut setup and randomizer may use. */
export function sandboxAvailableSites(encountered: readonly SiteId[]): SiteId[] {
  if (sandboxUnlockAllSites) return [...ALL_SANDBOX_SITES];
  return [...encountered];
}

const CAMPAIGN_SPECIES = new Set<SpeciesId>([
  ...CAMPAIGN_CONTRACTS.flatMap((c) => c.trees.map((t) => t.species)),
  ...ALWAYS_UNLOCKED_SPECIES,
]);
const CAMPAIGN_SITES = new Set<SiteId>([
  ...CAMPAIGN_CONTRACTS.map((c) => c.site),
  ...ALWAYS_UNLOCKED_SITES,
]);

/** Species and sites from campaign jobs the player has finished. */
export function encountersFromCompleted(completed: CampaignCompletionMap): {
  species: SpeciesId[];
  sites: SiteId[];
} {
  const species: SpeciesId[] = [];
  const sites: SiteId[] = [];
  for (const c of CAMPAIGN_CONTRACTS) {
    if (!completed[c.id]) continue;
    for (const t of c.trees) {
      if (!species.includes(t.species)) species.push(t.species);
    }
    if (!sites.includes(c.site)) sites.push(c.site);
  }
  return { species, sites };
}

/** Keep saved discoveries, then add anything already earned by finished jobs. */
export function mergeEncounterLists(
  savedSpecies: unknown,
  savedSites: unknown,
  fromCompleted: { species: SpeciesId[]; sites: SiteId[] }
): { species: SpeciesId[]; sites: SiteId[] } {
  const species: SpeciesId[] = [];
  const sites: SiteId[] = [];
  const pushSpecies = (id: string) => {
    if (!CAMPAIGN_SPECIES.has(id as SpeciesId) || species.includes(id as SpeciesId)) return;
    species.push(id as SpeciesId);
  };
  const pushSite = (id: string) => {
    if (!CAMPAIGN_SITES.has(id as SiteId) || sites.includes(id as SiteId)) return;
    sites.push(id as SiteId);
  };
  if (Array.isArray(savedSpecies)) {
    for (const id of savedSpecies) {
      if (typeof id === 'string') pushSpecies(id);
    }
  }
  if (Array.isArray(savedSites)) {
    for (const id of savedSites) {
      if (typeof id === 'string') pushSite(id);
    }
  }
  for (const id of fromCompleted.species) pushSpecies(id);
  for (const id of fromCompleted.sites) pushSite(id);
  for (const id of ALWAYS_UNLOCKED_SPECIES) pushSpecies(id);
  for (const id of ALWAYS_UNLOCKED_SITES) pushSite(id);
  return { species, sites };
}

/** Apply the contract season to every tree that changes color. Evergreens stay green. */
export function resolveContractFoliage(contract: ContractSpec): ContractSpec {
  let changed = false;
  const trees = contract.trees.map((tree) => {
    const autumn = speciesTurnsInAutumn(tree.species) && (tree.autumnFoliage === true || contract.season === 'autumn');
    const nextFlag = autumn ? true : undefined;
    if (tree.autumnFoliage === nextFlag) return tree;
    changed = true;
    const next: TreePlacementSpec = { ...tree, autumnFoliage: nextFlag };
    return next;
  });
  return changed ? { ...contract, trees } : contract;
}

export function isSandboxSelectionAllowed(
  species: SpeciesId | undefined,
  site: SiteId,
  encounteredSpecies: readonly SpeciesId[],
  encounteredSites: readonly SiteId[]
): boolean {
  return (
    species !== undefined &&
    sandboxAvailableSpecies(encounteredSpecies).includes(species) &&
    sandboxAvailableSites(encounteredSites).includes(site)
  );
}

/** Next playable campaign job: respects unlocks; prefers continuing forward after `afterContractId`. */
export function findNextUnlockedJob(
  completed: CampaignCompletionMap,
  playerLevel: number,
  afterContractId?: string
): ContractSpec | undefined {
  let started = afterContractId === undefined;
  for (const c of CAMPAIGN_CONTRACTS) {
    if (!started) {
      if (c.id === afterContractId) started = true;
      continue;
    }
    if (isCampaignJobUnlocked(c, playerLevel) && !completed[c.id]) return c;
  }
  for (const c of CAMPAIGN_CONTRACTS) {
    if (isCampaignJobUnlocked(c, playerLevel) && !completed[c.id]) return c;
  }
  return undefined;
}

/** Default Free Cut site, weather, and wind tuned to each species' native / campaign habitat. */
export function getSandboxEnvForSpecies(species: SpeciesId): {
  site: SiteId;
  weather: WeatherId;
  windSpeed: number;
} {
  const defaults: Record<SpeciesId, { site: SiteId; weather: WeatherId; windSpeed: number }> = {
    douglas_fir: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.22 },
    grand_fir: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.2 },
    western_red_cedar: { site: 'coastal_homestead', weather: 'golden_hour', windSpeed: 0.18 },
    yellow_cedar: { site: 'storm_bluff', weather: 'misty_fog', windSpeed: 0.34 },
    eastern_white_cedar: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    sitka_spruce: { site: 'coastal_homestead', weather: 'sunny_morning', windSpeed: 0.08 },
    bigleaf_maple: { site: 'misty_creek', weather: 'sunny_morning', windSpeed: 0.14 },
    red_alder: { site: 'misty_creek', weather: 'misty_fog', windSpeed: 0.12 },
    western_hemlock: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.22 },
    weeping_willow: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    weeping_birch: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.18 },
    paper_birch: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    japanese_maple: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    lilac: { site: 'coastal_town', weather: 'golden_hour', windSpeed: 0.24 },
    smoke_tree: { site: 'coastal_town', weather: 'golden_hour', windSpeed: 0.24 },
    white_poplar: { site: 'coastal_town', weather: 'coastal_gale', windSpeed: 0.44 },
    black_cottonwood: { site: 'misty_creek', weather: 'misty_fog', windSpeed: 0.16 },
    green_ash: { site: 'misty_creek', weather: 'misty_fog', windSpeed: 0.14 },
    crabapple: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    japanese_elm: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    windmill_palm: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.2 },
    coconut_palm: { site: 'storm_bluff', weather: 'sunny_morning', windSpeed: 0.26 },
    dragon_tree: { site: 'socotra_island', weather: 'sunny_morning', windSpeed: 0.2 },
    bottle_tree: { site: 'socotra_island', weather: 'sunny_morning', windSpeed: 0.2 },
    arbutus: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.2 },
    garry_oak: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.2 },
    california_red_oak: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.22 },
    rhododendron: { site: 'pacific_headland', weather: 'misty_fog', windSpeed: 0.28 },
    english_holly: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    california_redwood: { site: 'pacific_headland', weather: 'misty_fog', windSpeed: 0.28 },
    giant_sequoia: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.22 },
    eucalyptus: { site: 'pacific_headland', weather: 'golden_hour', windSpeed: 0.46 },
    ponderosa_pine: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    western_larch: { site: 'kootenay_rockies', weather: 'golden_hour', windSpeed: 0.28 },
    blue_spruce: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    engelmann_spruce: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.2 },
    black_spruce: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.14 },
    norfolk_island_pine: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    western_white_pine: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.36 },
    lodgepole_pine: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.18 },
    rocky_mountain_juniper: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.18 },
    western_yew: { site: 'timber_ridge', weather: 'sunny_morning', windSpeed: 0.14 },
    chokecherry: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    trembling_aspen: { site: 'kootenay_rockies', weather: 'golden_hour', windSpeed: 0.28 },
    swedish_columnar_aspen: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.18 },
  };
  return defaults[species];
}

/** Free Cut stands are player-sized. Six matches the largest campaign job. */
export const SANDBOX_TREE_COUNT_MIN = 1;
export const SANDBOX_TREE_COUNT_MAX = 6;
export const SANDBOX_TREE_COUNT_DEFAULT = 2;

export function clampSandboxTreeCount(count: number): number {
  if (!Number.isFinite(count)) return SANDBOX_TREE_COUNT_DEFAULT;
  return Math.min(SANDBOX_TREE_COUNT_MAX, Math.max(SANDBOX_TREE_COUNT_MIN, Math.round(count)));
}

function uniqueSpecies(ids: readonly SpeciesId[]): SpeciesId[] {
  const unique: SpeciesId[] = [];
  for (const id of ids) {
    if (!unique.includes(id)) unique.push(id);
  }
  return unique;
}

function shuffleInPlace<T>(items: T[], rand: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const swap = items[i]!;
    items[i] = items[j]!;
    items[j] = swap;
  }
  return items;
}

/**
 * Spread the selected species across the stand.
 * Counts differ by at most one, and every selected species appears when the stand is large enough.
 */
export function assignSandboxTreeSpecies(
  selected: readonly SpeciesId[],
  treeCount: number,
  rand: () => number
): SpeciesId[] {
  const pool = uniqueSpecies(selected);
  if (pool.length === 0) pool.push('douglas_fir');
  shuffleInPlace(pool, rand);
  const assigned: SpeciesId[] = [];
  for (let i = 0; i < treeCount; i++) {
    assigned.push(pool[i % pool.length]!);
  }
  return shuffleInPlace(assigned, rand);
}

export function createRandomSandboxContract(opts: {
  encounteredSpecies: readonly SpeciesId[];
  encounteredSites: readonly SiteId[];
}): ContractSpec | null {
  const speciesPool = sandboxAvailableSpecies(opts.encounteredSpecies);
  const sitePool = sandboxAvailableSites(opts.encounteredSites);
  if (speciesPool.length === 0 || sitePool.length === 0) return null;
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!;
  const treeCount =
    SANDBOX_TREE_COUNT_MIN +
    Math.floor(Math.random() * (SANDBOX_TREE_COUNT_MAX - SANDBOX_TREE_COUNT_MIN + 1));
  const mixCount = Math.min(
    treeCount,
    speciesPool.length,
    1 + Math.floor(Math.random() * Math.min(3, treeCount))
  );
  const shuffledPool = shuffleInPlace([...speciesPool], Math.random);
  const speciesList = shuffledPool.slice(0, mixCount);
  const site = pick(sitePool);
  const weather = pick(SANDBOX_WEATHER_OPTIONS);
  const windSpeed = Math.floor(Math.random() * 17) * 0.05;
  const season = Math.random() < 0.5 ? 'autumn' : 'summer';
  return createSandboxContract({ speciesList, treeCount, site, weather, windSpeed, season });
}

export function createSandboxContract(opts: {
  species?: SpeciesId;
  speciesList?: SpeciesId[];
  treeSpecies?: SpeciesId[];
  treeCount?: number;
  site: SiteId;
  weather: WeatherId;
  windSpeed: number;
  seed?: number;
  season?: 'summer' | 'autumn';
}): ContractSpec {
  const seed = opts.seed ?? Math.floor(Math.random() * 90000) + 1000;
  const season = opts.season ?? 'summer';
  const rand = sandboxRng(seed);
  const speciesList: SpeciesId[] =
    opts.treeSpecies && opts.treeSpecies.length > 0
      ? opts.treeSpecies.slice(0, SANDBOX_TREE_COUNT_MAX)
      : assignSandboxTreeSpecies(
          opts.speciesList && opts.speciesList.length > 0
            ? opts.speciesList
            : [opts.species ?? 'douglas_fir'],
          clampSandboxTreeCount(opts.treeCount ?? SANDBOX_TREE_COUNT_DEFAULT),
          rand
        );
  const treeCount = speciesList.length;
  const positions = pickSandboxTreePositions(treeCount, opts.site, rand);
  const hazards = sandboxHazardsForSite(opts.site);
  const trees = speciesList.map((species, i) => {
    const { x, z } = positions[i]!;
    const h = SANDBOX_HEIGHT_BY_SPECIES[species];
    const leanAngle = -2.2 + (rand() - 0.5) * 1.2;
    const treeSeed = seed + i * 137;
    const trunks = positions.filter((_, idx) => idx !== i);
    return {
      id: `sb-tree-${i + 1}`,
      species,
      x,
      z,
      height: h,
      leanAngle,
      leanStrength: 0.28 + opts.windSpeed * 0.2 + (rand() - 0.5) * 0.08,
      task: 'fell' as const,
      hazardBranches: 0,
      dropZone: placeSandboxDropZone(
        opts.site,
        x,
        z,
        h,
        hazards,
        trunks,
        rand,
        treeCount > 1 ? `Drop Zone ${i + 1}` : 'Target Drop Zone'
      ),
      requireBucking: h >= 10,
      autumnFoliage: season === 'autumn' && speciesTurnsInAutumn(species) ? true : undefined,
      seed: treeSeed,
    };
  });
  const idKey = speciesList.length === 1 ? speciesList[0] : 'mix';
  return {
    id: `sandbox-${idKey}-${seed}`,
    index: 0,
    title: 'Free Cut',
    subtitle: 'Practice optional lean pruning, felling, wedges & bucking',
    site: opts.site,
    weather: opts.weather,
    difficulty: 2,
    windSpeed: opts.windSpeed,
    windAngle: 0.7,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Practice freely with all tools unlocked! Prune limbs if you want to shift lean, cut face notches and back cuts, use wedges, aim the drop zone, and buck sawlogs.',
    tips: [
      'Switch tools anytime along the bottom dock.',
      'Drag or right-click to orbit, scroll to zoom.',
    ],
    basePayout: 500,
    isSandbox: true,
    season,
    hazards,
    trees,
  };
}

/** Career job that supplies the default Quick Fell tree when it exists. */
export const QUICK_FELL_DEFAULT_JOB_ID = OPENING_CAREER_JOB_ID;

function cloneDropZone(zone: DropZoneSpec | undefined): DropZoneSpec | undefined {
  return zone ? { ...zone } : undefined;
}

function cloneQuickFellTree(tree: TreePlacementSpec, seed?: number): TreePlacementSpec {
  return {
    ...tree,
    task: 'fell',
    hazardBranches: 0,
    requireBucking: false,
    standingTopCutHeights: undefined,
    dropZone: cloneDropZone(tree.dropZone),
    seed: seed ?? tree.seed,
  };
}

function creekAlderQuickFellContract(): ContractSpec | null {
  const job = CAMPAIGN_JOBS.find((c) => c.id === QUICK_FELL_DEFAULT_JOB_ID);
  const alder = job?.trees.find((t) => t.species === 'red_alder' && t.task !== 'prune_only');
  if (!job || !alder || !alder.dropZone) return null;
  return {
    ...job,
    id: 'quick-fell-creek-alder',
    index: 0,
    title: 'Quick Fell',
    subtitle: 'Misty Valley Creek · Creek Alder',
    unlockedTools: job.unlockedTools.includes('wedge')
      ? [...job.unlockedTools]
      : [...job.unlockedTools, 'wedge'],
    briefing:
      'One Red Alder and one meadow landing. Aim, notch, and fell. Pruning and cleanup are optional.',
    tips: [
      'Aim the fall path into the green Drop Zone, then lock it.',
      'Carve a face notch, then finish the back cut. Watch the fall when the stem comes down.',
    ],
    basePayout: 0,
    isQuickFell: true,
    isSandbox: false,
    hazards: job.hazards.map((h) => ({ ...h })),
    trees: [cloneQuickFellTree(alder)],
  };
}

function generatedQuickFellContract(opts: {
  species: SpeciesId;
  site: SiteId;
  weather: WeatherId;
  windSpeed: number;
  seed: number;
}): ContractSpec {
  const rand = sandboxRng(opts.seed);
  const hazards = sandboxHazardsForSite(opts.site);
  const positions = pickSandboxTreePositions(1, opts.site, rand);
  const { x, z } = positions[0]!;
  const height = SANDBOX_HEIGHT_BY_SPECIES[opts.species];
  const leanAngle = -2.2 + (rand() - 0.5) * 1.2;
  const dropZone = placeSandboxDropZone(
    opts.site,
    x,
    z,
    height,
    hazards,
    [],
    rand,
    'Quick Fell Landing'
  );
  const speciesName = SPECIES_LIST.find((s) => s.id === opts.species)?.name ?? 'Tree';
  return {
    id: `quick-fell-${opts.species}-${opts.seed}`,
    index: 0,
    title: 'Quick Fell',
    subtitle: `${speciesName} · One tree, one landing`,
    site: opts.site,
    weather: opts.weather,
    difficulty: 1,
    windSpeed: opts.windSpeed,
    windAngle: 0.7,
    unlockedTools: ['prune', 'fell', 'wedge'],
    briefing:
      'One tree and one landing. Aim, notch, and fell. Pruning and cleanup are optional.',
    tips: [
      'Aim the fall path into the green Drop Zone, then lock it.',
      'Carve a face notch, then finish the back cut.',
    ],
    basePayout: 0,
    isQuickFell: true,
    hazards,
    trees: [
      {
        id: 'qf-tree-1',
        species: opts.species,
        x,
        z,
        height,
        leanAngle,
        leanStrength: 0.22 + opts.windSpeed * 0.2 + (rand() - 0.5) * 0.08,
        task: 'fell',
        hazardBranches: 0,
        dropZone,
        requireBucking: false,
        seed: opts.seed,
      },
    ],
  };
}

/**
 * One-tree Quick Fell contract. Defaults to the creek alder on Misty Valley Creek
 * when that career job exists. A seed always builds a fresh tree of the chosen species.
 */
export function createQuickFellContract(opts: {
  species?: SpeciesId;
  site?: SiteId;
  seed?: number;
} = {}): ContractSpec {
  const species = opts.species ?? 'red_alder';
  if (opts.seed === undefined && species === 'red_alder' && (opts.site === undefined || opts.site === 'misty_creek')) {
    const creek = creekAlderQuickFellContract();
    if (creek) return creek;
  }

  const env = getSandboxEnvForSpecies(species);
  const site = opts.site ?? (species === 'red_alder' ? 'misty_creek' : env.site);
  const weather = site === env.site ? env.weather : site === 'misty_creek' ? 'misty_fog' : env.weather;
  const windSpeed = site === env.site ? env.windSpeed : 0.14;
  const seed = opts.seed ?? Math.floor(Math.random() * 90000) + 1000;
  return generatedQuickFellContract({ species, site, weather, windSpeed, seed });
}
