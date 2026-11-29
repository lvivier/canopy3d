import { ContractSpec, DropZoneSpec, HazardSpec, SiteId, SpeciesId, TreePlacementSpec, WeatherId } from '../types';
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
  western_red_cedar: 22,
  yellow_cedar: 23.5,
  sitka_spruce: 23,
  bigleaf_maple: 18,
  red_alder: 16,
  western_hemlock: 22,
  weeping_willow: 16.5,
  weeping_birch: 16.5,
  california_red_oak: 16,
  japanese_maple: 8.5,
  lilac: 7.5,
  smoke_tree: 8.5,
  white_poplar: 20,
  arbutus: 14.5,
  garry_oak: 15.5,
  california_redwood: 28,
  giant_sequoia: 35,
  rhododendron: 7.2,
  eucalyptus: 23,
  ponderosa_pine: 24,
  western_larch: 25,
  blue_spruce: 19,
  western_white_pine: 26,
  chokecherry: 7.5,
  trembling_aspen: 17.5,
  swedish_columnar_aspen: 14,
  windmill_palm: 9.2,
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

const CAMPAIGN_CONTRACTS_UNSORTED: ContractSpec[] = [
  {
    id: 'c1-homestead-prune',
    index: 1,
    title: 'Homestead Driveway Trim',
    subtitle: 'Coastal Homestead · Pruning Basics',
    site: 'coastal_homestead',
    weather: 'sunny_morning',
    difficulty: 1,
    windSpeed: 0.08,
    windAngle: 0.4,
    unlockedTools: ['prune'],
    briefing:
      'A pair of young Sitka Spruce and Red Alder beside the homestead driveway have storm-damaged deadwood hanging over the lane. Prune all flagged hazard limbs cleanly at the collar without cutting healthy branches.',
    tips: [
      'Hover over any flagged amber/deadwood limb and hold Left-Click to saw it cleanly.',
      'Drag with Right-Click to orbit around the canopy and scroll to zoom.',
      'Click the second tree to switch focus between trees.',
    ],
    basePayout: 320,
    hazards: [
      { id: 'h-cabin', label: 'Cedar Cabin', type: 'cabin', x: -13, z: -8, radius: 6.0, width: 9, depth: 7, rotation: 0.12 },
      { id: 'h-shed', label: 'Woodshed', type: 'shed', x: 14, z: -9, radius: 3.4, width: 4.5, depth: 3.5, rotation: -0.2 },
      { id: 'h-truck', label: 'Pickup Truck', type: 'truck', x: -1, z: 12, radius: 2.8, width: 2.4, depth: 5.0, rotation: 0.15 },
      { id: 'h-fence', label: 'Cedar Fence', type: 'fence', x: 10, z: 12, radius: 2.6, width: 8, depth: 1.2, rotation: 0.0 },
    ],
    trees: [
      {
        id: 't1-spruce',
        species: 'sitka_spruce',
        x: -3.5,
        z: 1.5,
        height: 16.5,
        leanAngle: 0.2,
        leanStrength: 0.08,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 0.9,
        seed: 101,
      },
      {
        id: 't1-alder',
        species: 'red_alder',
        x: 5.5,
        z: 3.0,
        height: 13.5,
        leanAngle: 2.4,
        leanStrength: 0.1,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 2.2,
        seed: 102,
      },
    ],
  },

  {
    id: 'c2-creek-alder',
    index: 2,
    title: 'Creekside Alder Felling',
    subtitle: 'Misty Valley Creek · First Directional Fell',
    site: 'misty_creek',
    weather: 'misty_fog',
    difficulty: 1,
    windSpeed: 0.12,
    windAngle: 1.1,
    unlockedTools: ['prune', 'fell'],
    briefing:
      'A fast-growing Red Alder along the creek bank is crowding the footbridge. Switch to the Chainsaw, aim the green fall corridor into the open meadow, carve a 30% face notch, then cut the back hinge cleanly.',
    tips: [
      'Tap the ground to point the fall path into the green Drop Zone, then hold or double-tap to lock. With a mouse, move the cursor and click.',
      'Hold Left-Click on the glowing Face Notch until the bar reaches the green zone (~30%).',
      'Then hold Left-Click on the Back Cut on the opposite side until the hinge gives way!',
    ],
    basePayout: 480,
    hazards: [
      { id: 'h-barn', label: 'Valley Barn', type: 'barn', x: -15, z: -7, radius: 6.2, width: 10, depth: 7, rotation: 0.25 },
      { id: 'h-fence', label: 'Pasture Fence', type: 'fence', x: -6, z: 12, radius: 2.8, width: 9, depth: 1.2, rotation: -0.2 },
    ],
    trees: [
      {
        id: 't2-alder',
        species: 'red_alder',
        x: 0,
        z: 0,
        height: 15.5,
        leanAngle: 0.35,
        leanStrength: 0.18,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 8.5, z: 3.0, angle: 0.34, length: 16.5, width: 6.5, label: 'Meadow Landing' },
        seed: 204,
      },
    ],
  },

  {
    id: 'c3-cedar-over-shed',
    index: 3,
    title: 'Cedar Over the Woodshed',
    subtitle: 'Coastal Homestead · Weight Balance & Felling',
    site: 'coastal_homestead',
    weather: 'golden_hour',
    difficulty: 2,
    windSpeed: 0.18,
    windAngle: -0.5,
    unlockedTools: ['prune', 'fell'],
    briefing:
      'This Western Red Cedar leans heavily toward the cedar woodshed because of massive limbs on that side. Prune the flagged shed-side boughs first to rebalance its center of gravity, then fell it cleanly down the south meadow corridor.',
    tips: [
      'Watch the Lean indicator drop as you prune the heavy shed-side boughs!',
      'Western Red Cedar wood is soft and cuts fast—release the saw carefully inside the green notch zone.',
    ],
    basePayout: 680,
    hazards: [
      { id: 'h-cabin', label: 'Cedar Cabin', type: 'cabin', x: -14, z: -6, radius: 6.0, width: 9, depth: 7, rotation: 0.1 },
      { id: 'h-shed', label: 'Woodshed', type: 'shed', x: 9.5, z: -4.5, radius: 3.4, width: 4.8, depth: 3.8, rotation: -0.2 },
      { id: 'h-truck', label: 'Pickup Truck', type: 'truck', x: -7.5, z: 11.5, radius: 2.8, width: 2.4, depth: 5.0, rotation: 0.3 },
    ],
    trees: [
      {
        id: 't3-cedar',
        species: 'western_red_cedar',
        x: 1.5,
        z: -1.0,
        height: 19.5,
        leanAngle: -0.42, // leans right toward the shed at (9.5, -4.5)
        leanStrength: 0.34,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -0.42,
        dropZone: { x: 4.0, z: 10.0, angle: 1.35, length: 20.5, width: 6.2, label: 'South Meadow' },
        seed: 309,
      },
    ],
  },

  {
    id: 'c4-maple-crown',
    index: 4,
    title: 'Heritage Maple Crown Care',
    subtitle: 'Misty Valley Orchard · Precision Arboriculture',
    site: 'misty_creek',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.14,
    windAngle: 0.8,
    unlockedTools: ['prune'],
    briefing:
      'The property owners want to preserve this magnificent moss-draped Bigleaf Maple. Carefully remove all 6 storm-cracked and powerline-threatening limbs while keeping healthy structural boughs intact.',
    tips: [
      'Bigleaf Maple is tough hardwood—hold steadily on the collar cut until the radial gauge completes.',
      'Orbit 360° around the sprawling dome canopy so you don’t miss limbs on the far side.',
    ],
    basePayout: 720,
    hazards: [
      { id: 'h-barn', label: 'Valley Barn', type: 'barn', x: -13, z: -4, radius: 6.0, width: 9.5, depth: 7, rotation: 0.15 },
      { id: 'h-power', label: 'Power Pole', type: 'powerline', x: 10.5, z: 3.5, radius: 2.4 },
      { id: 'h-fence', label: 'Orchard Fence', type: 'fence', x: 6, z: -11, radius: 2.5, width: 8, depth: 1.2, rotation: 0.2 },
    ],
    trees: [
      {
        id: 't4-maple',
        species: 'bigleaf_maple',
        x: 0.5,
        z: 0.5,
        height: 17.5,
        leanAngle: 0.25,
        leanStrength: 0.14,
        task: 'prune_only',
        hazardBranches: 6,
        hazardBranchAngle: 0.3,
        seed: 412,
      },
    ],
  },

  {
    id: 'c5-timber-ridge',
    index: 5,
    title: 'Cascadia Timber Harvest',
    subtitle: 'Old Forest Ridge · Selective Logging & Bucking',
    site: 'timber_ridge',
    weather: 'golden_hour',
    difficulty: 3,
    windSpeed: 0.22,
    windAngle: 0.9,
    unlockedTools: ['prune', 'fell', 'buck'],
    briefing:
      'Selective timber job on Cascadia Ridge. Fell two towering Douglas Firs and a Western Hemlock into designated skid corridors while protecting young cedar saplings—then switch to Limb & Buck to slice the fallen trunks into mill-length sawlogs.',
    tips: [
      'Click any standing tree to select it and frame its drop corridor.',
      'After a tree hits the ground, select Limb & Buck and click the golden rings along the trunk to cut prime sawlogs!',
      'Watch out for protected cedar saplings marked in red.',
    ],
    basePayout: 1150,
    hazards: [
      { id: 'h-sap1', label: 'Protected Cedar Sapling', type: 'sapling', species: 'western_red_cedar', x: 3.5, z: -9.5, radius: 2.3 },
      { id: 'h-sap2', label: 'Protected Cedar Sapling', type: 'sapling', species: 'western_red_cedar', x: -9.5, z: 9.0, radius: 2.3 },
      { id: 'h-sap3', label: 'Protected Cedar Sapling', type: 'sapling', species: 'western_red_cedar', x: 15.0, z: 12.0, radius: 2.3 },
    ],
    trees: [
      {
        id: 't5-fir1',
        species: 'douglas_fir',
        x: -6.5,
        z: -4.0,
        height: 23.0,
        leanAngle: 0.5,
        leanStrength: 0.16,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 4.5, z: 1.5, angle: 0.46, length: 24.0, width: 6.0, label: 'Skid Lane A' },
        requireBucking: true,
        seed: 501,
      },
      {
        id: 't5-hemlock',
        species: 'western_hemlock',
        x: 6.0,
        z: -2.0,
        height: 20.5,
        leanAngle: 1.65,
        leanStrength: 0.22,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 5.0, z: 9.0, angle: 1.66, length: 21.5, width: 5.6, label: 'Skid Lane B' },
        requireBucking: false,
        seed: 502,
      },
      {
        id: 't5-fir2',
        species: 'douglas_fir',
        x: -2.0,
        z: 6.5,
        height: 22.0,
        leanAngle: -1.9,
        leanStrength: 0.15,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: -11.5, z: -2.5, angle: -2.35, length: 23.0, width: 6.0, label: 'Skid Lane C' },
        requireBucking: true,
        seed: 503,
      },
    ],
  },

  {
    id: 'c6-bluff-sitka',
    index: 6,
    title: 'Wind-Lean Bluff Sitka',
    subtitle: 'Storm-Damaged Bluff · Felling Wedges & Coastal Gusts',
    site: 'storm_bluff',
    weather: 'coastal_gale',
    difficulty: 4,
    windSpeed: 0.58,
    windAngle: -2.5,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Strong Pacific gusts have pushed a massive Sitka Spruce into a dangerous back-lean toward the coastal overlook gazebo. Prune the wind-catching boughs, cut a textbook face notch & back cut, then drive Felling Wedges to lift it cleanly over center!',
    tips: [
      'When a tree leans AWAY from your drop zone, the back cut alone won’t tip it—switch to the Wedge tool!',
      'Click the back-cut slot 2–3 times with the Wedge tool to drive wedges in and force the tree safely forward.',
    ],
    basePayout: 1380,
    hazards: [
      { id: 'h-gazebo', label: 'Bluff Gazebo', type: 'gazebo', x: -10.5, z: -6.5, radius: 4.5, width: 6, depth: 6 },
      { id: 'h-power', label: 'Coastal Powerline', type: 'powerline', x: -3.0, z: -12.0, radius: 2.8 },
      { id: 'h-fence', label: 'Cliff Rail', type: 'fence', x: 13.5, z: -6.5, radius: 2.5, width: 9, depth: 1.2, rotation: 1.2 },
    ],
    trees: [
      {
        id: 't6-sitka',
        species: 'sitka_spruce',
        x: -1.0,
        z: -0.5,
        height: 24.5,
        leanAngle: -2.55, // back-leaning toward the gazebo!
        leanStrength: 0.48,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.55,
        dropZone: { x: 8.5, z: 7.5, angle: 0.7, length: 25.5, width: 5.8, label: 'Bluff Clearing' },
        requireBucking: true,
        seed: 615,
      },
    ],
  },

  {
    id: 'c7-tight-clearance',
    index: 7,
    title: 'Tight Yard Clearance Duo',
    subtitle: 'Coastal Homestead · Precision Urban-Rural Rigging',
    site: 'coastal_homestead',
    weather: 'misty_fog',
    difficulty: 4,
    windSpeed: 0.35,
    windAngle: 2.1,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'A declining Western Hemlock and an overgrown Bigleaf Maple sit wedged between the cabin, powerlines, woodshed, and pickup truck. Trim off-balance maple limbs, use wedges to fight lean, and drop both trees cleanly down narrow corridors.',
    tips: [
      'Check both trees before cutting—falling order and wedge lift make tight clearances predictable.',
      'Never over-cut the back hinge; severing the hinge lets wind & lean take over!',
    ],
    basePayout: 1650,
    hazards: [
      { id: 'h-cabin', label: 'Cedar Cabin', type: 'cabin', x: -13.5, z: -7.5, radius: 6.0, width: 9, depth: 7, rotation: 0.1 },
      { id: 'h-shed', label: 'Woodshed', type: 'shed', x: 13.0, z: -8.0, radius: 3.5, width: 4.8, depth: 3.8, rotation: -0.25 },
      { id: 'h-truck', label: 'Pickup Truck', type: 'truck', x: -10.5, z: 9.5, radius: 2.8, width: 2.4, depth: 5.0, rotation: 0.4 },
      { id: 'h-power', label: 'Utility Pole', type: 'powerline', x: 11.5, z: 7.5, radius: 2.5 },
    ],
    trees: [
      {
        id: 't7-maple',
        species: 'bigleaf_maple',
        x: -2.5,
        z: -1.5,
        height: 17.5,
        leanAngle: -2.4, // leans toward cabin
        leanStrength: 0.42,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.4,
        dropZone: { x: 0.5, z: 9.0, angle: 1.32, length: 18.5, width: 5.2, label: 'Lawn Corridor' },
        requireBucking: false,
        seed: 707,
      },
      {
        id: 't7-hemlock',
        species: 'western_hemlock',
        x: 4.5,
        z: 1.0,
        height: 22.0,
        leanAngle: -0.9, // leans toward shed
        leanStrength: 0.36,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 1.5, z: -10.0, angle: -1.85, length: 23.0, width: 5.2, label: 'North Gap' },
        requireBucking: true,
        seed: 708,
      },
    ],
  },

  {
    id: 'c8-cascadia-master',
    index: 8,
    title: 'Cascadia Old-Growth Finale',
    subtitle: 'Old Forest Ridge · Master Arborist Test',
    site: 'timber_ridge',
    weather: 'coastal_gale',
    difficulty: 5,
    windSpeed: 0.52,
    windAngle: -1.2,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Your master certification job on the upper Cascadia ridge: the Prime Landing pocket stops short of the Timber Scale Shed, so piece down the colossal 30m Douglas Fir from the top until its aim shadow clears the shed, balance and fell both giants, then buck every prime log.',
    tips: [
      'A 30m Douglas Fir is too tall for Prime Landing—hold Left-Click on the golden ring up the trunk (Chainsaw or Limb & Buck) to piece the top down until the aim shadow turns green!',
      'Prune unbalanced limbs, carve a textbook 30% Humboldt notch, leave a crisp 10% hinge, and tap wedges to overcome crosswind.',
    ],
    basePayout: 2400,
    hazards: [
      { id: 'h-sap1', label: 'Protected Old-Growth Sapling', type: 'sapling', species: 'douglas_fir', x: -9.0, z: -11.0, radius: 2.6 },
      { id: 'h-sap2', label: 'Protected Old-Growth Sapling', type: 'sapling', species: 'douglas_fir', x: 11.5, z: -8.5, radius: 2.6 },
      { id: 'h-sap3', label: 'Protected Old-Growth Sapling', type: 'sapling', species: 'douglas_fir', x: -12.0, z: 10.5, radius: 2.6 },
      { id: 'h-shed', label: 'Timber Scale Shed', type: 'shed', x: 14.5, z: 9.0, radius: 3.6, width: 4.5, depth: 3.8, rotation: -0.4 },
    ],
    trees: [
      {
        id: 't8-giant-fir',
        species: 'douglas_fir',
        x: -3.5,
        z: -2.0,
        height: 29.5,
        leanAngle: -2.1,
        leanStrength: 0.45,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.1,
        dropZone: { x: 3.6, z: 1.7, angle: 0.48, length: 16.5, width: 5.5, label: 'Prime Landing' },
        standingTopCutHeights: [21.0, 15.0],
        requireBucking: true,
        seed: 801,
      },
      {
        id: 't8-giant-cedar',
        species: 'western_red_cedar',
        x: 4.5,
        z: 4.5,
        height: 25.5,
        leanAngle: 0.4,
        leanStrength: 0.4,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 0.4,
        dropZone: { x: -4.5, z: 12.5, angle: 2.42, length: 26.5, width: 5.5, label: 'West Corridor' },
        requireBucking: true,
        seed: 802,
      },
    ],
  },

  {
    id: 'c9-pondside-willow',
    index: 9,
    title: 'Pondside Willow & Garden Maple',
    subtitle: 'Coastal Town · Lawn, Pond & Ornamental Care',
    site: 'coastal_town',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.16,
    windAngle: 0.6,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'A sprawling Weeping Willow planted beside the backyard garden pond has grown heavy toward the Craftsman house, while the homeowner’s prized red-leaf Japanese Maple cultivar is brushing the glass greenhouse. Shape the Japanese Maple gently (do not fell!), rebalance and drop the willow onto the open back lawn, and buck the trunk.',
    tips: [
      'The crimson Japanese Maple is a cherished garden cultivar—prune only its 4 amber-flagged limbs!',
      'Weeping Willow wood is soft and saws swiftly; trim heavy house-side drooping boughs before cutting your Humboldt notch.',
    ],
    basePayout: 1350,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -12.0, z: 4.5, radius: 5.5, rotation: 0.12 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 11.5, z: -8.5, radius: 3.4, rotation: -0.22 },
      { id: 'h-fence', label: 'White Picket Fence', type: 'picket_fence', x: 2.0, z: 11.2, radius: 2.2, width: 9.0, rotation: 0 },
      { id: 'h-power', label: 'Street Utility Pole', type: 'powerline', x: -14.5, z: 11.5, radius: 2.3 },
    ],
    trees: [
      {
        id: 't9-willow',
        species: 'weeping_willow',
        x: -5.5,
        z: -6.5,
        height: 16.5,
        leanAngle: 2.15,
        leanStrength: 0.34,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 2.15,
        dropZone: { x: 2.0, z: -2.0, angle: 0.54, length: 18.0, width: 5.8, label: 'Back Lawn' },
        requireBucking: true,
        seed: 901,
      },
      {
        id: 't9-jmaple',
        species: 'japanese_maple',
        x: 7.5,
        z: -5.5,
        height: 8.2,
        leanAngle: -0.6,
        leanStrength: 0.12,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: -0.6,
        seed: 902,
      },
    ],
  },

  {
    id: 'c9b-coastal-palms',
    index: 10,
    title: 'Coastal Town Windmill Palms',
    subtitle: 'Coastal Town · Palm Skirt Trimming & Yard Fell',
    site: 'coastal_town',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.2,
    windAngle: 0.75,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'A classic coastal BC yard features two mature Windmill Palms (Trachycarpus fortunei). Clean up the dry, drooping skirt fronds on the prized front-garden palm without touching its green crown, then rebalance and fell the taller back-garden palm leaning over the glass greenhouse onto the center lawn.',
    tips: [
      'Trim only the 4 amber-flagged drooping skirt fronds on the front-garden Windmill Palm—do not fell it!',
      'Windmill Palms have stringy fibrous monocot stems with no woody growth rings; cut deliberately and buck the felled trunk into tidy lengths.',
    ],
    basePayout: 1450,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -12.5, z: -3.5, radius: 5.5, rotation: 0.14 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 11.5, z: -6.5, radius: 3.4, rotation: -0.18 },
      { id: 'h-fence', label: 'White Picket Fence', type: 'picket_fence', x: -2.0, z: 11.2, radius: 2.2, width: 9.0, rotation: 0 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: 9.5, z: 10.8, radius: 2.5, rotation: 0.05 },
    ],
    trees: [
      {
        id: 't9b-palm-prune',
        species: 'windmill_palm',
        x: -3.5,
        z: 5.5,
        height: 8.6,
        leanAngle: 1.45,
        leanStrength: 0.1,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: 1.45,
        seed: 951,
      },
      {
        id: 't9b-palm-fell',
        species: 'windmill_palm',
        x: 5.5,
        z: -4.2,
        height: 10.4,
        leanAngle: -0.35,
        leanStrength: 0.28,
        task: 'prune_and_fell',
        hazardBranches: 3,
        hazardBranchAngle: -0.35,
        dropZone: { x: 2.1, z: -0.2, angle: 2.28, length: 11.6, width: 5.4, label: 'Center Garden Lawn' },
        requireBucking: true,
        seed: 952,
      },
    ],
  },

  {
    id: 'c9c-coastal-birches',
    index: 10,
    title: 'Coastal Birch Avenue',
    subtitle: 'Coastal Town · Weeping Birch Care & Yard Fell',
    site: 'coastal_town',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.18,
    windAngle: 0.65,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Summer light falls on two stately Cutleaf Weeping Birches (Betula pendula \'Dalecarlica\') in full green plumage on a coastal town lawn. Clear overhanging weeping limbs from the prized front-yard birch near the picket fence, then rebalance and drop the taller leaning backyard birch cleanly onto the center lawn.',
    tips: [
      'Prune only the 4 flagged drooping branches on the front-yard birch—leave its luminous white trunk standing!',
      'Clear the overhanging boughs on the taller backyard birch before felling it away from the greenhouse into the open lawn.',
    ],
    basePayout: 1550,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -12.5, z: -3.5, radius: 5.5, rotation: 0.14 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 11.5, z: -6.5, radius: 3.4, rotation: -0.18 },
      { id: 'h-fence', label: 'White Picket Fence', type: 'picket_fence', x: -2.0, z: 11.2, radius: 2.2, width: 9.0, rotation: 0 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: 9.5, z: 10.8, radius: 2.5, rotation: 0.05 },
    ],
    trees: [
      {
        id: 't9c-birch-prune',
        species: 'weeping_birch',
        x: -3.6,
        z: 5.2,
        height: 15.2,
        leanAngle: 1.5,
        leanStrength: 0.12,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: 1.5,
        seed: 961,
      },
      {
        id: 't9c-birch-fell',
        species: 'weeping_birch',
        x: 5.4,
        z: -4.0,
        height: 17.6,
        leanAngle: -0.32,
        leanStrength: 0.3,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -0.32,
        dropZone: { x: 1.2, z: 0.6, angle: 2.24, length: 19.0, width: 5.8, label: 'Center Garden Lawn' },
        requireBucking: true,
        seed: 962,
      },
    ],
  },

  {
    id: 'c10-hedge-smoke',
    index: 10,
    title: 'Hedge Row & Purple Smoke',
    subtitle: 'Coastal Town · Ornamental Shaping & Tight Yard Fell',
    site: 'coastal_town',
    weather: 'golden_hour',
    difficulty: 3,
    windSpeed: 0.24,
    windAngle: 1.9,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Golden hour on a tight coastal town lot: tidy up a flowering Common Lilac crowding the front picket fence and trim an ornamental Eurasian Smoke Tree overhanging the parked station wagon, then carefully drop a towering backyard Western Red Cedar straight down the narrow center lawn lane.',
    tips: [
      'Both the Common Lilac and purple-haze Smoke Tree are yard ornamentals—prune their flagged limbs with the Prune Saw.',
      'The backyard Western Red Cedar leans toward the Craftsman house; prune its house-side boughs and drive wedges to send it cleanly down the center lawn.',
    ],
    basePayout: 1750,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -12.5, z: -4.5, radius: 5.5, rotation: 0.15 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 12.0, z: -5.0, radius: 3.4, rotation: -0.15 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: 9.5, z: 11.0, radius: 2.5, rotation: 0.04 },
      { id: 'h-fence', label: 'Front Picket Fence', type: 'picket_fence', x: -5.5, z: 11.2, radius: 2.2, width: 8.5, rotation: 0 },
      { id: 'h-power', label: 'Street Utility Pole', type: 'powerline', x: 15.5, z: 11.5, radius: 2.4 },
    ],
    trees: [
      {
        id: 't10-lilac',
        species: 'lilac',
        x: -5.5,
        z: 7.2,
        height: 7.6,
        leanAngle: 1.5,
        leanStrength: 0.15,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: 1.5,
        seed: 1001,
      },
      {
        id: 't10-smoke',
        species: 'smoke_tree',
        x: 8.5,
        z: 5.5,
        height: 8.4,
        leanAngle: 1.4,
        leanStrength: 0.18,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: 1.4,
        seed: 1002,
      },
      {
        id: 't10-cedar',
        species: 'western_red_cedar',
        x: -1.5,
        z: -8.0,
        height: 20.5,
        leanAngle: 2.85,
        leanStrength: 0.42,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 2.85,
        dropZone: { x: 0.5, z: 2.5, angle: 1.38, length: 21.5, width: 5.4, label: 'Center Lawn Lane' },
        requireBucking: true,
        seed: 1003,
      },
    ],
  },

  {
    id: 'c11-roadside-poplars',
    index: 11,
    title: 'Roadside Poplar Escape',
    subtitle: 'Coastal Town · Invasive Removal & Spar Piecing',
    site: 'coastal_town',
    weather: 'coastal_gale',
    difficulty: 4,
    windSpeed: 0.44,
    windAngle: 1.2,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Fast-growing Eurasian White Poplars have escaped along the coastal town roadside strip, threatening the front fence, utility pole, and Craftsman house. Piece down the tallest 22m roadside poplar so it clears the house roof, drop its neighboring volunteer stem cleanly up the east lawn, and clear storm-cracked limbs from the pondside willow.',
    tips: [
      'The 22m roadside White Poplar is too tall for the Front Yard Pocket—hold Left-Click on its golden ring up the trunk to top it down to 14m before felling!',
      'White Poplar wood is light and cuts very fast—watch your hinge gauge and use wedges against the street-side wind lean.',
    ],
    basePayout: 2250,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -3.5, z: -15.5, radius: 5.5, rotation: 0.06 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 11.5, z: -7.5, radius: 3.4, rotation: -0.2 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: -11.5, z: 11.2, radius: 2.5, rotation: -0.05 },
      { id: 'h-power', label: 'Street Utility Pole', type: 'powerline', x: 13.5, z: 11.2, radius: 2.5 },
      { id: 'h-fence', label: 'Front Picket Fence', type: 'picket_fence', x: 0.5, z: 11.4, radius: 2.2, width: 7.5, rotation: 0 },
    ],
    trees: [
      {
        id: 't11-poplar1',
        species: 'white_poplar',
        x: -3.0,
        z: 6.0,
        height: 22.0,
        leanAngle: 1.5,
        leanStrength: 0.44,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 1.5,
        dropZone: { x: -3.2, z: -1.3, angle: -1.59, length: 15.0, width: 5.5, label: 'Front Yard Pocket' },
        standingTopCutHeights: [14.0],
        requireBucking: true,
        seed: 1101,
      },
      {
        id: 't11-poplar2',
        species: 'white_poplar',
        x: 6.5,
        z: 6.5,
        height: 17.0,
        leanAngle: 0.45,
        leanStrength: 0.36,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 5.5, z: -2.2, angle: -1.68, length: 18.0, width: 5.2, label: 'East Side Lawn' },
        requireBucking: true,
        seed: 1102,
      },
      {
        id: 't11-willow',
        species: 'weeping_willow',
        x: -11.5,
        z: -3.5,
        height: 14.5,
        leanAngle: 1.5,
        leanStrength: 0.22,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 1.5,
        seed: 1103,
      },
    ],
  },

  {
    id: 'c12-headland-savanna',
    index: 12,
    title: 'Salish Oak & Arbutus Savanna',
    subtitle: 'Pacific Headland · Native Coastal Canopy Care',
    site: 'pacific_headland',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.2,
    windAngle: 0.85,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Sun-drenched bluffs overlooking the Salish Sea: preserve a gnarled coastal Garry Oak and a twisting cinnamon-bark Arbutus by clearing deadwood and trail-overhanging limbs, then tidy a blooming Rhododendron crowding the headland overlook gazebo.',
    tips: [
      'All three coastal natives here are protected—stick strictly to the Prune Saw and remove only amber-flagged limbs!',
      'Garry Oak and Arbutus are dense native hardwoods; hold steady on the collar for clean arborist cuts.',
    ],
    basePayout: 840,
    hazards: [
      { id: 'h-gazebo', label: 'Headland Gazebo', type: 'gazebo', x: -11.5, z: 7.5, radius: 4.2, width: 6, depth: 6 },
      { id: 'h-fence', label: 'Headland Trail Rail', type: 'fence', x: 12.0, z: 9.0, radius: 2.4, width: 8.5, depth: 1.2, rotation: -0.3 },
      { id: 'h-cabin', label: 'Ranger Cottage', type: 'cabin', x: -13.0, z: -10.5, radius: 5.5, width: 9, depth: 7, rotation: 0.12 },
    ],
    trees: [
      {
        id: 't12-arbutus',
        species: 'arbutus',
        x: 4.0,
        z: 4.5,
        height: 13.5,
        leanAngle: 0.9,
        leanStrength: 0.26,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: 0.9,
        seed: 1201,
      },
      {
        id: 't12-oak',
        species: 'garry_oak',
        x: -3.0,
        z: -3.5,
        height: 15.0,
        leanAngle: -2.2,
        leanStrength: 0.18,
        task: 'prune_only',
        hazardBranches: 5,
        hazardBranchAngle: -2.2,
        seed: 1202,
      },
      {
        id: 't12-rhody',
        species: 'rhododendron',
        x: -6.5,
        z: 5.5,
        height: 7.2,
        leanAngle: 2.3,
        leanStrength: 0.16,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 2.3,
        seed: 1203,
      },
    ],
  },

  {
    id: 'c13-redwood-grove',
    index: 13,
    title: 'Fog-Belt Redwood & Rhody Grove',
    subtitle: 'Pacific Headland · Coastal Redwood Piecing & Understory Care',
    site: 'pacific_headland',
    weather: 'misty_fog',
    difficulty: 3,
    windSpeed: 0.28,
    windAngle: 1.4,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Thick coastal fog wraps a southern Oregon headland grove. Piece down a towering 26.5m California Redwood so its spar clears the Coast Guard shed and buck its prized crimson timber, clear an adjacent Sitka Spruce down the south fog gap, and gently prune a blooming forest Rhododendron.',
    tips: [
      'The 26.5m California Redwood is too tall for Redwood Meadow Lane—piece its top down at the golden ring to 17m so the aim shadow clears the Coast Guard shed!',
      'Leave the blooming Rhododendron standing—prune only its 3 flagged limbs.',
    ],
    basePayout: 1520,
    hazards: [
      { id: 'h-cabin', label: 'Fog-Belt Lodge', type: 'cabin', x: -13.5, z: -8.5, radius: 5.5, width: 9, depth: 7, rotation: 0.1 },
      { id: 'h-shed', label: 'Coast Guard Shed', type: 'shed', x: 15.5, z: 6.5, radius: 3.4, width: 4.6, depth: 3.6, rotation: -0.2 },
      { id: 'h-sap1', label: 'Protected Redwood Sapling', type: 'sapling', species: 'california_redwood', x: -7.5, z: 11.0, radius: 2.4 },
      { id: 'h-power', label: 'Coastal Utility Pole', type: 'powerline', x: 12.5, z: -9.5, radius: 2.4 },
    ],
    trees: [
      {
        id: 't13-redwood',
        species: 'california_redwood',
        x: -4.5,
        z: -1.5,
        height: 26.5,
        leanAngle: -2.35,
        leanStrength: 0.36,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.35,
        dropZone: { x: 3.4, z: 1.7, angle: 0.38, length: 18.0, width: 5.8, label: 'Redwood Meadow Lane' },
        standingTopCutHeights: [17.0],
        requireBucking: true,
        seed: 1301,
      },
      {
        id: 't13-rhody',
        species: 'rhododendron',
        x: -7.5,
        z: 4.5,
        height: 6.8,
        leanAngle: -2.0,
        leanStrength: 0.14,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: -2.0,
        seed: 1302,
      },
      {
        id: 't13-spruce',
        species: 'sitka_spruce',
        x: 4.5,
        z: -7.0,
        height: 19.5,
        leanAngle: -0.25,
        leanStrength: 0.24,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 3.5, z: 2.5, angle: 1.68, length: 20.5, width: 5.6, label: 'South Fog Gap' },
        requireBucking: true,
        seed: 1303,
      },
    ],
  },

  {
    id: 'c14-eucalyptus-windbreak',
    index: 14,
    title: 'Eucalyptus Windbreak Clearance',
    subtitle: 'Pacific Headland · Naturalized Gum Removal & Bluff Gusts',
    site: 'pacific_headland',
    weather: 'golden_hour',
    difficulty: 4,
    windSpeed: 0.46,
    windAngle: -2.4,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Golden-hour coastal gusts rattle an overgrown California headland windbreak of naturalized Eucalyptus threatening the coastal cottage and utility lines. Rebalance, wedge, fell, and buck both towering eucalyptus stems while preserving and trimming a native bluff-edge Arbutus.',
    tips: [
      'Eucalyptus is dense, heavy, and back-leans hard against onshore gusts—trim cottage-side limbs and tap wedges into the back cut!',
      'Preserve the twisting cinnamon-bark Arbutus beside the bluff rail with careful collar pruning.',
    ],
    basePayout: 1950,
    hazards: [
      { id: 'h-house', label: 'Coastal Cottage', type: 'house', x: -13.0, z: -6.0, radius: 5.5, rotation: 0.15 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: -9.5, z: 10.0, radius: 2.5, rotation: 0.2 },
      { id: 'h-power', label: 'Coastal Utility Pole', type: 'powerline', x: 13.5, z: -6.5, radius: 2.5 },
      { id: 'h-fence', label: 'Bluff Trail Rail', type: 'fence', x: 13.0, z: 9.5, radius: 2.4, width: 8.5, depth: 1.2, rotation: -0.4 },
    ],
    trees: [
      {
        id: 't14-euc1',
        species: 'eucalyptus',
        x: -3.0,
        z: -2.5,
        height: 23.5,
        leanAngle: -2.6,
        leanStrength: 0.44,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.6,
        dropZone: { x: 2.5, z: 7.5, angle: 1.08, length: 24.5, width: 5.6, label: 'Headland Meadow' },
        requireBucking: true,
        seed: 1401,
      },
      {
        id: 't14-euc2',
        species: 'eucalyptus',
        x: 5.5,
        z: -1.5,
        height: 21.0,
        leanAngle: -0.45,
        leanStrength: 0.38,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -0.45,
        dropZone: { x: 0.5, z: -11.0, angle: -2.05, length: 22.0, width: 5.5, label: 'North Ridge Lane' },
        requireBucking: true,
        seed: 1402,
      },
      {
        id: 't14-arbutus',
        species: 'arbutus',
        x: 7.5,
        z: 6.5,
        height: 12.5,
        leanAngle: 0.7,
        leanStrength: 0.22,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 0.7,
        seed: 1403,
      },
    ],
  },

  {
    id: 'c15-kootenay-aframe',
    index: 15,
    title: 'Kootenay A-Frame FireSmart',
    subtitle: 'East Kootenay Rockies · Ponderosa Pine, Blue Spruce & Chokecherry',
    site: 'kootenay_rockies',
    weather: 'sunny_morning',
    difficulty: 2,
    windSpeed: 0.16,
    windAngle: 0.65,
    unlockedTools: ['prune', 'fell', 'buck'],
    briefing:
      'A sunlit East Kootenay foothill bench overlooks the Rocky Mountain peaks. Rebalance and fell a leaning Ponderosa Pine crowding the timber A-frame chalet into the open bunchgrass meadow, limb the yard Blue Spruce for roof clearance, and tidy an overgrown Chokecherry thicket along the split-rail fence.',
    tips: [
      'Ponderosa Pine has thick cinnamon-orange puzzle bark and straight grain—trim A-frame-side limbs first, then drop cleanly into the bunchgrass bench.',
      'Keep both the frosted Blue Spruce yard tree and the blooming Chokecherry thicket standing—prune only their flagged limbs.',
    ],
    basePayout: 960,
    hazards: [
      { id: 'h-aframe', label: 'Kootenay A-Frame', type: 'aframe', x: -11.5, z: -7.5, radius: 5.2, rotation: 0.45 },
      { id: 'h-truck', label: 'Forestry Truck', type: 'truck', x: -10.5, z: 8.5, radius: 2.6, rotation: 0.25 },
      { id: 'h-fence', label: 'Split-Rail Fence', type: 'fence', x: 11.5, z: 9.5, radius: 2.4, width: 8.5, depth: 1.2, rotation: -0.2 },
    ],
    trees: [
      {
        id: 't15-ponderosa',
        species: 'ponderosa_pine',
        x: -2.0,
        z: -2.5,
        height: 21.5,
        leanAngle: -2.5,
        leanStrength: 0.22,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.5,
        dropZone: { x: 8.8, z: 0.3, angle: 0.25, length: 22.5, width: 5.6, label: 'Bunchgrass Bench' },
        requireBucking: true,
        seed: 1501,
      },
      {
        id: 't15-spruce',
        species: 'blue_spruce',
        x: -4.5,
        z: 5.5,
        height: 15.0,
        leanAngle: -2.1,
        leanStrength: 0.14,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: -2.1,
        seed: 1502,
      },
      {
        id: 't15-chokecherry',
        species: 'chokecherry',
        x: 6.5,
        z: 8.2,
        height: 7.4,
        leanAngle: 0.4,
        leanStrength: 0.16,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 0.4,
        seed: 1503,
      },
    ],
  },

  {
    id: 'c16-larch-aspen-cabin',
    index: 16,
    title: 'Larch & Aspen Bench',
    subtitle: 'East Kootenay Rockies · Western Larch, Trembling Aspen & Interior Fir',
    site: 'kootenay_rockies',
    weather: 'golden_hour',
    difficulty: 3,
    windSpeed: 0.28,
    windAngle: -2.35,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Summer green covers an East Kootenay log cabin clearing. Rebalance and wedge a heavy, back-leaning Western Larch away from the log cabin roof, drop a slender chalk-barked Trembling Aspen clear of the woodshed, and clear dry deadwood from the standing interior Douglas Fir.',
    tips: [
      'Western Larch is dense, heavy timber—trim cabin-side limbs and tap wedges into the back cut to lift it cleanly over center!',
      'Trembling Aspen saws very quickly—ease off the back cut around 80% so the hinge guides it cleanly into the dry grass hollow.',
    ],
    basePayout: 1620,
    hazards: [
      { id: 'h-cabin', label: 'Kootenay Log Cabin', type: 'cabin', x: -13.0, z: -8.0, radius: 5.5, width: 9, depth: 7, rotation: 0.2 },
      { id: 'h-shed', label: 'Firewood Shed', type: 'shed', x: 11.5, z: -7.5, radius: 3.5, width: 4.6, depth: 3.6, rotation: -0.25 },
      { id: 'h-fence', label: 'Pasture Fence', type: 'fence', x: -10.5, z: 10.5, radius: 2.4, width: 8.5, depth: 1.2, rotation: 0.3 },
    ],
    trees: [
      {
        id: 't16-larch',
        species: 'western_larch',
        x: -2.5,
        z: -2.0,
        height: 23.5,
        leanAngle: -2.55,
        leanStrength: 0.4,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.55,
        dropZone: { x: 0.5, z: 9.8, angle: 1.32, length: 24.5, width: 5.8, label: 'South Meadow Bench' },
        requireBucking: true,
        seed: 1601,
      },
      {
        id: 't16-aspen',
        species: 'trembling_aspen',
        x: 5.5,
        z: -1.5,
        height: 17.5,
        leanAngle: -0.45,
        leanStrength: 0.24,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 13.7, z: 2.2, angle: 0.42, length: 18.5, width: 5.4, label: 'East Bunchgrass Gap' },
        requireBucking: true,
        seed: 1602,
      },
      {
        id: 't16-fir',
        species: 'douglas_fir',
        x: 1.5,
        z: -11.0,
        height: 20.5,
        leanAngle: -1.6,
        leanStrength: 0.14,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: -1.6,
        seed: 1603,
      },
    ],
  },

  {
    id: 'c17-rockies-white-pine',
    index: 17,
    title: 'Rockies White Pine Chalet',
    subtitle: 'East Kootenay Rockies · Interior White Pine Piecing & Ridge Timber',
    site: 'kootenay_rockies',
    weather: 'sunny_morning',
    difficulty: 4,
    windSpeed: 0.36,
    windAngle: 0.35,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'High above the Rocky Mountain Trench, a 26.5m Western White Pine towers between an alpine A-frame and a parked truck—too tall to drop in one piece. Piece the top down to fit the Foothill Bench Pocket, wedge and fell a wind-pushed Ponderosa Pine away from the guest log cabin, and prune a Trembling Aspen beside the trail.',
    tips: [
      'The 26.5m Western White Pine will reach the Forestry Truck if felled whole—hold cut on the golden ring up the trunk to top it down to 16.5m first!',
      'Keep wedges ready for the back-leaning Ponderosa Pine beside the guest log cabin.',
    ],
    basePayout: 2080,
    hazards: [
      { id: 'h-aframe', label: 'Alpine A-Frame', type: 'aframe', x: -12.5, z: -6.5, radius: 5.2, rotation: 0.38 },
      { id: 'h-cabin', label: 'Guest Log Cabin', type: 'cabin', x: 13.5, z: -5.5, radius: 5.5, width: 9, depth: 7, rotation: -0.28 },
      { id: 'h-truck', label: 'Forestry Truck', type: 'truck', x: 0.5, z: 18.5, radius: 2.6, rotation: 0.12 },
      { id: 'h-sap', label: 'Young Larch Sapling', type: 'sapling', species: 'western_larch', x: 11.5, z: 9.5, radius: 2.4 },
    ],
    trees: [
      {
        id: 't17-whitepine',
        species: 'western_white_pine',
        x: -2.0,
        z: -1.5,
        height: 26.5,
        leanAngle: -2.35,
        leanStrength: 0.34,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.35,
        dropZone: { x: -0.8, z: 7.0, angle: 1.44, length: 17.5, width: 5.6, label: 'Foothill Bench Pocket' },
        standingTopCutHeights: [16.5],
        requireBucking: true,
        seed: 1701,
      },
      {
        id: 't17-ponderosa',
        species: 'ponderosa_pine',
        x: 5.5,
        z: -1.5,
        height: 21.5,
        leanAngle: -0.35,
        leanStrength: 0.4,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -0.35,
        dropZone: { x: 0.5, z: -11.5, angle: -2.04, length: 22.5, width: 5.6, label: 'North Ridge Clearing' },
        requireBucking: true,
        seed: 1702,
      },
      {
        id: 't17-aspen',
        species: 'trembling_aspen',
        x: 7.5,
        z: 6.5,
        height: 15.5,
        leanAngle: 0.85,
        leanStrength: 0.18,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 0.85,
        seed: 1703,
      },
    ],
  },

  {
    id: 'c18-sequoia-monarchs',
    index: 18,
    title: 'Giant Sequoia Monarchs',
    subtitle: 'Old Forest Ridge · Titan Timber Felling',
    site: 'timber_ridge',
    weather: 'golden_hour',
    difficulty: 3,
    windSpeed: 0.24,
    windAngle: -0.65,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Golden hour illuminates a pair of colossal Giant Sequoias towering high above Old Forest Ridge. Rebalance and drop the massive 36-meter Titan full-length down the sweeping Monarch Skidway, then top-piece its 32.5-meter neighbor cleanly past the Sequoia Grove Lodge and protected sequoia saplings before bucking both monumental stems.',
    tips: [
      'The 36m Giant Sequoia Titan is the biggest tree in the career—trim its 4 high off-balance limbs and send it full-length down the 37.5m Monarch Skidway!',
      'The 32.5m South Ridge Giant Sequoia needs a standing top cut at 21.5m so its spar fits cleanly into South Monarch Pocket without hitting the Grove Lodge.',
    ],
    basePayout: 1850,
    hazards: [
      { id: 'h-cabin', label: 'Sequoia Grove Lodge', type: 'cabin', x: -16.5, z: 4.0, radius: 5.5, width: 9, depth: 7, rotation: 0.2 },
      { id: 'h-shed', label: 'Timber Scale Shed', type: 'shed', x: 13.5, z: -7.5, radius: 3.5, width: 4.6, depth: 3.8, rotation: -0.3 },
      { id: 'h-sap1', label: 'Protected Giant Sequoia Sapling', type: 'sapling', species: 'giant_sequoia', x: 2.0, z: -11.5, radius: 2.5 },
      { id: 'h-sap2', label: 'Protected Giant Sequoia Sapling', type: 'sapling', species: 'giant_sequoia', x: -2.0, z: 19.0, radius: 2.5 },
      { id: 'h-truck', label: 'Logging Pickup', type: 'truck', x: 15.5, z: 16.5, radius: 2.8, width: 2.4, depth: 5.0, rotation: 0.45 },
    ],
    trees: [
      {
        id: 't18-sequoia-titan',
        species: 'giant_sequoia',
        x: -13.0,
        z: -6.0,
        height: 36.0,
        leanAngle: -2.15,
        leanStrength: 0.34,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.15,
        dropZone: { x: 3.3, z: 1.7, angle: 0.44, length: 37.5, width: 6.8, label: 'Monarch Skidway' },
        requireBucking: true,
        seed: 1801,
      },
      {
        id: 't18-sequoia-ridge',
        species: 'giant_sequoia',
        x: 5.5,
        z: 11.5,
        height: 32.5,
        leanAngle: 0.42,
        leanStrength: 0.36,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 0.42,
        dropZone: { x: -5.2, z: 12.8, angle: 3.02, length: 22.8, width: 6.2, label: 'South Monarch Pocket' },
        standingTopCutHeights: [21.5],
        requireBucking: true,
        seed: 1802,
      },
    ],
  },

  {
    id: 'c19-nootka-bluff',
    index: 19,
    title: 'Nootka Bluff Yellow Cedars',
    subtitle: 'Storm-Damaged Bluff · Coastal Rain & Specialty Timber',
    site: 'storm_bluff',
    weather: 'light_rain',
    difficulty: 3,
    windSpeed: 0.36,
    windAngle: -2.2,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Steady coastal rain sweeps a misty Pacific bluff crowned with ancient Yellow Cedars (Callitropsis nootkatensis). Rebalance and wedge the wind-leaning 24.5m bluff cedar away from the Nootka Overlook Gazebo down Inlet Bluff Lane, drop the ridge cedar onto the West Bluff Bench, and preserve the overlook sentinel cedar by trimming only its 3 storm-cracked drooping boughs.',
    tips: [
      'Yellow Cedar heartwood is bright golden-yellow, dense, and high-value—it cuts slower than Western Red Cedar, so take steady control of your notch and hinge!',
      'Use Felling Wedges on the 24.5m bluff cedar to lift it past the coastal wind lean toward the gazebo, and leave the south overlook sentinel standing.',
    ],
    basePayout: 1680,
    hazards: [
      { id: 'h-gazebo', label: 'Nootka Overlook Gazebo', type: 'gazebo', x: -11.5, z: 2.5, radius: 4.5, width: 6, depth: 6 },
      { id: 'h-cabin', label: 'Bluff Watch Cabin', type: 'cabin', x: 11.5, z: -12.5, radius: 5.4, width: 8.5, depth: 6.5, rotation: -0.25 },
      { id: 'h-sap1', label: 'Protected Yellow Cedar Sapling', type: 'sapling', species: 'yellow_cedar', x: 1.5, z: 11.5, radius: 2.4 },
      { id: 'h-fence', label: 'Cliff Rail', type: 'fence', x: 14.0, z: 14.5, radius: 2.4, width: 9, depth: 1.2, rotation: 0.75 },
    ],
    trees: [
      {
        id: 't19-ycedar-bluff',
        species: 'yellow_cedar',
        x: -4.5,
        z: -2.0,
        height: 24.5,
        leanAngle: -2.35,
        leanStrength: 0.42,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.35,
        dropZone: { x: 6.4, z: 3.7, angle: 0.48, length: 25.5, width: 5.8, label: 'Inlet Bluff Lane' },
        requireBucking: true,
        seed: 1901,
      },
      {
        id: 't19-ycedar-ridge',
        species: 'yellow_cedar',
        x: 3.0,
        z: -9.0,
        height: 21.5,
        leanAngle: -0.9,
        leanStrength: 0.32,
        task: 'prune_and_fell',
        hazardBranches: 3,
        hazardBranchAngle: -0.9,
        dropZone: { x: -7.6, z: -7.1, angle: 2.96, length: 22.5, width: 5.6, label: 'West Bluff Bench' },
        requireBucking: true,
        seed: 1902,
      },
      {
        id: 't19-ycedar-overlook',
        species: 'yellow_cedar',
        x: -6.5,
        z: 9.5,
        height: 19.0,
        leanAngle: 1.2,
        leanStrength: 0.18,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 1.2,
        seed: 1903,
      },
    ],
  },

  {
    id: 'c20-kootenay-gold',
    index: 20,
    title: 'Kootenay Gold Circuit',
    subtitle: 'East Kootenay Rockies · Master Fall Timber',
    site: 'kootenay_rockies',
    weather: 'golden_hour',
    difficulty: 5,
    windSpeed: 0.5,
    windAngle: -1.4,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    season: 'autumn',
    briefing:
      'The first job of the fall circuit. A 27m Western Larch in full gold is too tall for the meadow bench, a trembling aspen leans toward the firewood shed, and a blue spruce sentinel stays green beside the pasture fence. Piece the larch, wedge it off the cabin, and drop the aspen clear.',
    tips: [
      'The gold larch reaches the cabin if felled whole—hold the golden ring up the trunk and piece it down to 18m before the face notch.',
      'The blue spruce does not turn. Prune only its flagged limbs and leave it standing.',
    ],
    basePayout: 2680,
    hazards: [
      { id: 'h-aframe', label: 'Alpine A-Frame', type: 'aframe', x: -12.5, z: -7.0, radius: 5.2, rotation: 0.35 },
      { id: 'h-shed', label: 'Firewood Shed', type: 'shed', x: 12.0, z: -6.5, radius: 3.5, width: 4.6, depth: 3.6, rotation: -0.2 },
      { id: 'h-fence', label: 'Pasture Fence', type: 'fence', x: -8.5, z: 11.0, radius: 2.4, width: 8.5, depth: 1.2, rotation: 0.2 },
      { id: 'h-sap', label: 'Young Larch Sapling', type: 'sapling', species: 'western_larch', x: 10.5, z: 9.0, radius: 2.4 },
    ],
    trees: [
      {
        id: 't20-larch',
        species: 'western_larch',
        x: -2.2,
        z: -1.2,
        height: 27,
        leanAngle: -2.4,
        leanStrength: 0.42,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.4,
        dropZone: { x: 1.2, z: 8.4, angle: 1.2, length: 19.2, width: 5.6, label: 'Meadow Bench' },
        standingTopCutHeights: [18],
        requireBucking: true,
        seed: 2001,
      },
      {
        id: 't20-aspen',
        species: 'trembling_aspen',
        x: 5.8,
        z: 1.4,
        height: 18,
        leanAngle: 0.35,
        leanStrength: 0.32,
        task: 'prune_and_fell',
        hazardBranches: 3,
        hazardBranchAngle: 0.35,
        dropZone: { x: 5.2, z: -8.6, angle: -1.7, length: 19.2, width: 5.4, label: 'North Grass Gap' },
        requireBucking: true,
        seed: 2002,
      },
      {
        id: 't20-spruce',
        species: 'blue_spruce',
        x: -6.4,
        z: 7.6,
        height: 16,
        leanAngle: 1.1,
        leanStrength: 0.16,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 1.1,
        seed: 2003,
      },
    ],
  },

  {
    id: 'c21-scarlet-town',
    index: 21,
    title: 'Scarlet Town Lots',
    subtitle: 'Coastal Town · Fall Yard Master',
    site: 'coastal_town',
    weather: 'sunny_morning',
    difficulty: 5,
    windSpeed: 0.42,
    windAngle: 1.15,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    season: 'autumn',
    briefing:
      'October color fills a tight coastal lot. Shape the scarlet Japanese maple by the greenhouse, clear yellow lilac limbs off the picket fence, and piece a gold bigleaf maple down until it fits the center lawn without the house or the station wagon.',
    tips: [
      'The Japanese maple and the lilac stay standing—prune only the flagged limbs.',
      'The maple is too tall for Center Lawn—piece the top down at the golden ring to 14m, then wedge the back cut against the wind.',
    ],
    basePayout: 2860,
    hazards: [
      { id: 'h-house', label: 'Craftsman House', type: 'house', x: -12.2, z: 3.8, radius: 5.5, rotation: 0.12 },
      { id: 'h-greenhouse', label: 'Glass Greenhouse', type: 'greenhouse', x: 11.2, z: -7.2, radius: 3.4, rotation: -0.2 },
      { id: 'h-fence', label: 'White Picket Fence', type: 'picket_fence', x: 1.6, z: 11.2, radius: 2.2, width: 9, rotation: 0 },
      { id: 'h-car', label: 'Station Wagon', type: 'car', x: 8.8, z: 9.6, radius: 2.5, rotation: 0.08 },
    ],
    trees: [
      {
        id: 't21-maple',
        species: 'bigleaf_maple',
        x: -1.4,
        z: -1.6,
        height: 21,
        leanAngle: 2.2,
        leanStrength: 0.38,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 2.2,
        dropZone: { x: 2.4, z: 4.8, angle: 0.85, length: 15.2, width: 5.4, label: 'Center Lawn' },
        standingTopCutHeights: [14],
        requireBucking: true,
        seed: 2101,
      },
      {
        id: 't21-jmaple',
        species: 'japanese_maple',
        x: 7.2,
        z: -4.8,
        height: 8.4,
        leanAngle: -0.55,
        leanStrength: 0.14,
        task: 'prune_only',
        hazardBranches: 4,
        hazardBranchAngle: -0.55,
        seed: 2102,
      },
      {
        id: 't21-lilac',
        species: 'lilac',
        x: -4.6,
        z: 6.8,
        height: 7.2,
        leanAngle: 1.35,
        leanStrength: 0.18,
        task: 'prune_only',
        hazardBranches: 3,
        hazardBranchAngle: 1.35,
        seed: 2103,
      },
    ],
  },

  {
    id: 'c22-valley-color',
    index: 22,
    title: 'Valley Color Cut',
    subtitle: 'Misty Valley Creek · Fall Master',
    site: 'misty_creek',
    weather: 'golden_hour',
    difficulty: 5,
    windSpeed: 0.4,
    windAngle: 0.85,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    season: 'autumn',
    briefing:
      'The last fall-circuit job. Yellow alder, gold willow curtains, and a russet Garry oak crowd a valley barn and the pasture fence. Piece the oak so its spar clears the barn, wedge the willow off the fence, and drop the alder into the meadow.',
    tips: [
      'The Garry oak is too tall for Orchard Lane—piece it down to 16m before felling, or the barn takes the top.',
      'Willow wood cuts fast. Trim the fence-side curtains, then stop the back cut while the hinge still holds.',
    ],
    basePayout: 3040,
    hazards: [
      { id: 'h-barn', label: 'Valley Barn', type: 'barn', x: -14.5, z: -6.5, radius: 6.2, width: 10, depth: 7, rotation: 0.22 },
      { id: 'h-fence', label: 'Pasture Fence', type: 'fence', x: 8.5, z: 11.2, radius: 2.6, width: 9, depth: 1.2, rotation: -0.15 },
      { id: 'h-shed', label: 'Orchard Shed', type: 'shed', x: 12.5, z: -6.0, radius: 3.4, width: 4.6, depth: 3.6, rotation: -0.3 },
    ],
    trees: [
      {
        id: 't22-oak',
        species: 'garry_oak',
        x: -3.2,
        z: -1.4,
        height: 18.5,
        leanAngle: -2.15,
        leanStrength: 0.36,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: -2.15,
        dropZone: { x: 4.6, z: 6.2, angle: 0.7, length: 17.2, width: 5.6, label: 'Orchard Lane' },
        standingTopCutHeights: [16],
        requireBucking: true,
        seed: 2201,
      },
      {
        id: 't22-willow',
        species: 'weeping_willow',
        x: 4.8,
        z: 3.6,
        height: 16.5,
        leanAngle: 1.15,
        leanStrength: 0.34,
        task: 'prune_and_fell',
        hazardBranches: 4,
        hazardBranchAngle: 1.15,
        dropZone: { x: -2.4, z: -8.2, angle: -2.1, length: 18, width: 5.6, label: 'South Pasture' },
        requireBucking: true,
        seed: 2202,
      },
      {
        id: 't22-alder',
        species: 'red_alder',
        x: 2.2,
        z: -6.4,
        height: 16,
        leanAngle: 0.4,
        leanStrength: 0.22,
        task: 'fell',
        hazardBranches: 0,
        dropZone: { x: 10.4, z: -2.2, angle: 0.45, length: 17.2, width: 5.8, label: 'East Meadow' },
        requireBucking: true,
        seed: 2203,
      },
    ],
  },
];

/** Campaign order: ascending difficulty, then base payout. `index` is renumbered 1–N. */
export const CAMPAIGN_CONTRACTS: ContractSpec[] = [...CAMPAIGN_CONTRACTS_UNSORTED]
  .sort((a, b) =>
    a.difficulty !== b.difficulty ? a.difficulty - b.difficulty : a.basePayout - b.basePayout
  )
  .map((c, i) => ({ ...c, index: i + 1 }));

/** First campaign job at each difficulty tier — finishing it raises arborist level to that tier. */
export const LEVEL_GATE_CONTRACT_IDS: Record<number, string> = (() => {
  const gates: Record<number, string> = {};
  for (const c of CAMPAIGN_CONTRACTS) {
    if (gates[c.difficulty] === undefined) gates[c.difficulty] = c.id;
  }
  return gates;
})();

export type CampaignCompletionMap = Record<string, { stars: number; score: number; earnings: number }>;

export function derivePlayerLevel(
  completed: CampaignCompletionMap,
  savedLevel: number | undefined = undefined
): number {
  let derived = 1;
  for (let d = 1; d <= 5; d++) {
    const gateId = LEVEL_GATE_CONTRACT_IDS[d];
    if (gateId && completed[gateId]) derived = Math.max(derived, d);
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
  'california_red_oak',
  'swedish_columnar_aspen',
];
export const ALWAYS_UNLOCKED_SITES: readonly SiteId[] = ['coastal_town', 'pacific_headland'];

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

/** Species the Free Cut setup and randomizer may use. */
export function sandboxAvailableSpecies(encountered: readonly SpeciesId[]): SpeciesId[] {
  if (sandboxUnlockAllSpecies) return SPECIES_LIST.map((s) => s.id);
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
    encounteredSites.includes(site)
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
    western_red_cedar: { site: 'coastal_homestead', weather: 'golden_hour', windSpeed: 0.18 },
    yellow_cedar: { site: 'storm_bluff', weather: 'misty_fog', windSpeed: 0.34 },
    sitka_spruce: { site: 'coastal_homestead', weather: 'sunny_morning', windSpeed: 0.08 },
    bigleaf_maple: { site: 'misty_creek', weather: 'sunny_morning', windSpeed: 0.14 },
    red_alder: { site: 'misty_creek', weather: 'misty_fog', windSpeed: 0.12 },
    western_hemlock: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.22 },
    weeping_willow: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    weeping_birch: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.18 },
    japanese_maple: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.16 },
    lilac: { site: 'coastal_town', weather: 'golden_hour', windSpeed: 0.24 },
    smoke_tree: { site: 'coastal_town', weather: 'golden_hour', windSpeed: 0.24 },
    white_poplar: { site: 'coastal_town', weather: 'coastal_gale', windSpeed: 0.44 },
    windmill_palm: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.2 },
    arbutus: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.2 },
    garry_oak: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.2 },
    california_red_oak: { site: 'pacific_headland', weather: 'sunny_morning', windSpeed: 0.22 },
    rhododendron: { site: 'pacific_headland', weather: 'misty_fog', windSpeed: 0.28 },
    california_redwood: { site: 'pacific_headland', weather: 'misty_fog', windSpeed: 0.28 },
    giant_sequoia: { site: 'timber_ridge', weather: 'golden_hour', windSpeed: 0.22 },
    eucalyptus: { site: 'pacific_headland', weather: 'golden_hour', windSpeed: 0.46 },
    ponderosa_pine: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    western_larch: { site: 'kootenay_rockies', weather: 'golden_hour', windSpeed: 0.28 },
    blue_spruce: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    western_white_pine: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.36 },
    chokecherry: { site: 'kootenay_rockies', weather: 'sunny_morning', windSpeed: 0.16 },
    trembling_aspen: { site: 'kootenay_rockies', weather: 'golden_hour', windSpeed: 0.28 },
    swedish_columnar_aspen: { site: 'coastal_town', weather: 'sunny_morning', windSpeed: 0.18 },
  };
  return defaults[species];
}

export function createRandomSandboxContract(opts: {
  encounteredSpecies: readonly SpeciesId[];
  encounteredSites: readonly SiteId[];
}): ContractSpec | null {
  const speciesPool = sandboxAvailableSpecies(opts.encounteredSpecies);
  if (speciesPool.length === 0 || opts.encounteredSites.length === 0) return null;
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!;
  const treeCount = 1 + Math.floor(Math.random() * 3);
  const treeSpecies = Array.from({ length: treeCount }, () => pick(speciesPool));
  const site = pick(opts.encounteredSites);
  const weather = pick(SANDBOX_WEATHER_OPTIONS);
  const windSpeed = Math.floor(Math.random() * 17) * 0.05;
  const season = Math.random() < 0.5 ? 'autumn' : 'summer';
  return createSandboxContract({ treeSpecies, site, weather, windSpeed, season });
}

export function createSandboxContract(opts: {
  species?: SpeciesId;
  treeSpecies?: SpeciesId[];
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
      ? opts.treeSpecies
      : Array.from(
          { length: 1 + Math.floor(Math.random() * 3) },
          () => opts.species ?? 'douglas_fir'
        );
  const treeCount = speciesList.length;
  const positions = pickSandboxTreePositions(treeCount, opts.site, rand);
  const trees = speciesList.map((species, i) => {
    const { x, z } = positions[i]!;
    const h = SANDBOX_HEIGHT_BY_SPECIES[species];
    const leanAngle = -2.2 + (rand() - 0.5) * 1.2;
    const treeSeed = seed + i * 137;
    const dropAngle = rand() * Math.PI * 2;
    const dropDist = h * (0.38 + rand() * 0.22);
    return {
      id: `sb-tree-${i + 1}`,
      species,
      x,
      z,
      height: h,
      leanAngle,
      leanStrength: 0.28 + opts.windSpeed * 0.2 + (rand() - 0.5) * 0.08,
      task: 'prune_and_fell' as const,
      hazardBranches: 4,
      hazardBranchAngle: leanAngle,
      dropZone: (() => {
        const zone: DropZoneSpec = {
          x: x + Math.cos(dropAngle) * dropDist,
          z: z + Math.sin(dropAngle) * dropDist,
          angle: dropAngle,
          length: Math.max(10, h + 1.5),
          width: 6.0,
          label: treeCount > 1 ? `Drop Zone ${i + 1}` : 'Target Drop Zone',
        };
        settleDropZoneOffWater(opts.site, x, z, h, zone);
        return zone;
      })(),
      requireBucking: h >= 10,
      autumnFoliage: season === 'autumn' && speciesTurnsInAutumn(species) ? true : undefined,
      seed: treeSeed,
    };
  });
  const idKey = speciesList.length === 1 ? speciesList[0] : 'mix';
  const hazards = sandboxHazardsForSite(opts.site);
  return {
    id: `sandbox-${idKey}-${seed}`,
    index: 0,
    title: 'Free Cut',
    subtitle: 'Practice pruning, felling, wedges & bucking',
    site: opts.site,
    weather: opts.weather,
    difficulty: 2,
    windSpeed: opts.windSpeed,
    windAngle: 0.7,
    unlockedTools: ['prune', 'fell', 'wedge', 'buck'],
    briefing:
      'Practice freely with all tools unlocked! Prune hazard limbs to shift lean, cut face notches and back cuts, use wedges, aim the drop zone, and buck sawlogs.',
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
