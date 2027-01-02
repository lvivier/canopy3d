import * as THREE from 'three';

export type SpeciesId =
  | 'douglas_fir'
  | 'grand_fir'
  | 'western_red_cedar'
  | 'yellow_cedar'
  | 'eastern_white_cedar'
  | 'sitka_spruce'
  | 'bigleaf_maple'
  | 'red_alder'
  | 'western_hemlock'
  | 'western_yew'
  | 'weeping_willow'
  | 'weeping_birch'
  | 'paper_birch'
  | 'japanese_maple'
  | 'lilac'
  | 'crabapple'
  | 'smoke_tree'
  | 'white_poplar'
  | 'black_cottonwood'
  | 'green_ash'
  | 'japanese_elm'
  | 'arbutus'
  | 'garry_oak'
  | 'california_red_oak'
  | 'california_redwood'
  | 'giant_sequoia'
  | 'rhododendron'
  | 'english_holly'
  | 'eucalyptus'
  | 'ponderosa_pine'
  | 'western_larch'
  | 'blue_spruce'
  | 'engelmann_spruce'
  | 'black_spruce'
  | 'norfolk_island_pine'
  | 'western_white_pine'
  | 'lodgepole_pine'
  | 'rocky_mountain_juniper'
  | 'chokecherry'
  | 'trembling_aspen'
  | 'swedish_columnar_aspen'
  | 'windmill_palm'
  | 'coconut_palm'
  | 'dragon_tree'
  | 'bottle_tree';

export type SiteId =
  | 'coastal_homestead'
  | 'misty_creek'
  | 'timber_ridge'
  | 'storm_bluff'
  | 'coastal_town'
  | 'pacific_headland'
  | 'kootenay_rockies'
  | 'socotra_island';

export type ToolId = 'prune' | 'fell' | 'wedge' | 'buck';

export type WeatherId = 'sunny_morning' | 'misty_fog' | 'light_rain' | 'golden_hour' | 'coastal_gale';

export type GraphicsQuality = 'standard' | 'high';
export type ToneMappingLook = 'aces' | 'agx';
export type SawHand = 'left' | 'right';

export interface SpeciesSpec {
  id: SpeciesId;
  name: string;
  latinName: string;
  category: 'conifer' | 'deciduous';
  description: string;
  arboristTip: string;
  barkPrimary: string;
  barkSecondary: string;
  barkStyle:
    | 'furrowed'
    | 'fibrous'
    | 'yellow_cedar_flaky'
    | 'eastern_cedar_shred'
    | 'scaly'
    | 'mossy'
    | 'smooth_lichen'
    | 'plated'
    | 'smooth_bronze'
    | 'white_diamond'
    | 'cottonwood_furrow'
    | 'ash_diamond'
    | 'crabapple_flake'
    | 'elm_ridge'
    | 'peeling_terracotta'
    | 'pale_checkered'
    | 'live_oak_furrowed'
    | 'redwood_fluted'
    | 'sequoia_fluted'
    | 'peeling_eucalyptus'
    | 'ponderosa_puzzle'
    | 'larch_flaky'
    | 'white_pine_checkered'
    | 'lodgepole_scaly'
    | 'cherry_lenticel'
    | 'aspen_eye'
    | 'birch_peeling_white'
    | 'palm_fibrous'
    | 'dragon_ringed'
    | 'bottle_succulent';
  heartwoodColor: string;
  sapwoodColor: string;
  foliageColors: string[];
  /** Cut resistance multiplier: <1 cuts faster, >1 tougher hardwood */
  woodDensity: number;
  /** Value per meter of prime trunk timber */
  timberValuePerMeter: number;
  /** Typical height range in meters */
  heightRange: [number, number];
  /** Trunk base radius factor relative to height */
  radiusRatio: number;
  /** Buttress flare multiplier at base */
  buttressFlare: number;
  /** Drooping leader tip (characteristic of Western Hemlock) */
  droopingLeader?: boolean;
  /** Crown shape silhouette */
  crownShape:
    | 'spire'
    | 'sweeping_cone'
    | 'weeping_cedar_spire'
    | 'arborvitae_column'
    | 'tiered_spruce'
    | 'broad_dome'
    | 'oval_upright'
    | 'graceful_feathery'
    | 'weeping_curtain'
    | 'weeping_birch_cascade'
    | 'layered_garden'
    | 'blooming_hedge'
    | 'smoky_plume'
    | 'silver_poplar'
    | 'cottonwood_open'
    | 'gnarled_madrone'
    | 'spreading_oak'
    | 'live_oak_dome'
    | 'redwood_spire'
    | 'sequoia_monarch'
    | 'rhody_bloom'
    | 'eucalyptus_plume'
    | 'ponderosa_tuft'
    | 'larch_spire'
    | 'blue_spruce_cone'
    | 'engelmann_spire'
    | 'black_spruce_club'
    | 'norfolk_tier'
    | 'white_pine_tiered'
    | 'lodgepole_column'
    | 'chokecherry_thicket'
    | 'aspen_shimmer'
    | 'columnar_aspen'
    | 'elm_vase'
    | 'palm_rosette'
    | 'dragon_umbrella'
    | 'bottle_pachycaul';
}

export interface HazardSpec {
  id: string;
  label: string;
  type:
    | 'cabin'
    | 'aframe'
    | 'shed'
    | 'barn'
    | 'fence'
    | 'truck'
    | 'gazebo'
    | 'powerline'
    | 'sapling'
    | 'house'
    | 'greenhouse'
    | 'picket_fence'
    | 'car';
  x: number;
  z: number;
  radius: number;
  width?: number;
  depth?: number;
  rotation?: number;
  /** Species used by protected saplings so each young tree matches its stand */
  species?: SpeciesId;
}

export interface DropZoneSpec {
  /** Center position of the preferred drop landing strip */
  x: number;
  z: number;
  /** Direction angle in radians from tree base or standalone orientation */
  angle: number;
  length: number;
  width: number;
  label?: string;
}

export interface TreePlacementSpec {
  id: string;
  species: SpeciesId;
  x: number;
  z: number;
  height: number;
  /** Natural lean in radians (direction the tree leans toward) */
  leanAngle: number;
  /** Natural lean magnitude 0..1 (0 = dead plumb, 0.3 = noticeable lean, 0.7 = heavy hazard lean) */
  leanStrength: number;
  /** Primary task for this tree. Hazard-limb pruning is required only for `prune_only`. */
  task: 'prune_only' | 'fell' | 'prune_and_fell';
  /** Number of target hazard/deadwood branches to prune. Required on pruning jobs; fell targets use 0. */
  hazardBranches: number;
  /** Direction where hazard/overhanging branches should bias toward (radians), optional */
  hazardBranchAngle?: number;
  /** Target safe drop zone for this tree (if task includes felling) */
  dropZone?: DropZoneSpec;
  /** Require bucking into mill logs after felling */
  requireBucking?: boolean;
  /** Optional autumn foliage. Set from the contract season for species that turn. */
  autumnFoliage?: boolean;
  /** Optional standing top-down piecing cuts (descending total heights in meters, e.g. [21, 15]) */
  standingTopCutHeights?: number[];
  /** Seed for deterministic procedural tree generation */
  seed: number;
}

export interface ContractSpec {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  site: SiteId;
  weather: WeatherId;
  difficulty: 1 | 2 | 3 | 4 | 5;
  windSpeed: number; // 0..1
  windAngle: number; // radians
  unlockedTools: ToolId[];
  briefing: string;
  tips: string[];
  trees: TreePlacementSpec[];
  hazards: HazardSpec[];
  basePayout: number;
  isSandbox?: boolean;
  /** One tree, one landing. No career scoring, required pruning, or cleanup. */
  isQuickFell?: boolean;
  /** Omitted means summer. Autumn recolors only species that turn. */
  season?: 'summer' | 'autumn';
}

export interface BranchData {
  id: string;
  treeId: string;
  meshGroup: THREE.Group;
  colliderMesh: THREE.Mesh;
  collarRing: THREE.Mesh;
  /** Amber forestry ribbon on a hazard limb. Shown only while this tree is selected. */
  hazardFlag?: THREE.Group;
  attachLocalPos: THREE.Vector3;
  worldDirection: THREE.Vector3;
  radius: number;
  length: number;
  weight: number; // contributes to lean/center-of-gravity
  isTarget: boolean; // deadwood, overhanging, or hazard limb
  isHealthy: boolean;
  /** Crown boughs only interactive for limbing once the tree is on the ground */
  groundLimbOnly?: boolean;
  reason?: 'deadwood' | 'overhanging' | 'weight_balance' | 'storm_cracked';
  cutProgress: number; // 0..1
  pruned: boolean;
}

export type TreeFellStage =
  | 'standing'       // ready to aim
  | 'aimed'          // drop angle locked, ready for face notch
  | 'notched'        // face notch complete, ready for back cut
  | 'hinge_ready'    // back cut cut enough, needs wedge (if back-leaning) or more cut
  | 'falling'        // active falling physics
  | 'fallen'         // resting on ground, ready for optional/required bucking
  | 'bucked';        // all bucking cuts finished

export interface BuckRingData {
  id: string;
  distanceAlongTrunk: number;
  ringMesh: THREE.Mesh;
  cutProgress: number;
  cutDone: boolean;
}

export interface StandingTopCutData {
  id: string;
  /** Local Y along trunkPivot where this standing top cut slices the stem */
  localY: number;
  /** Remaining total tree height (cutHeight + localY) after this round is removed */
  remainingHeight: number;
  /** First segment index detached by this standing cut */
  startSegmentIndex: number;
  ringMesh: THREE.Mesh;
  colliderMesh: THREE.Mesh;
  cutProgress: number;
  cutDone: boolean;
}

export interface LogSegmentData {
  index: number;
  yStart: number;
  yEnd: number;
  avgRadius: number;
  group: THREE.Group;
  barkMesh: THREE.Mesh;
  bottomCap: THREE.Mesh;
  topCap: THREE.Mesh;
  detached: boolean;
}

export interface TreeRuntime {
  spec: TreePlacementSpec;
  speciesSpec: SpeciesSpec;
  rootGroup: THREE.Group;
  stumpGroup: THREE.Group;
  /** Planted collar from the old stump line up through the face notch and back cut. */
  stumpCollarMesh: THREE.Mesh;
  trunkPivot: THREE.Group; // rotates during felling!
  trunkMesh: THREE.Mesh;
  segments: LogSegmentData[];
  notchCutoutGroup: THREE.Group;
  notchParts: {
    ceiling: THREE.Mesh;
    floor: THREE.Mesh;
  };
  /** Local-space uniforms punching exact Humboldt notch & back-cut kerf in butt-log bark */
  cutShaderUniforms: {
    uSeg0Pos: { value: THREE.Vector3 };
    uCutCenterXZ: { value: THREE.Vector2 };
    uAimDir: { value: THREE.Vector2 };
    uFaceEnabled: { value: number };
    uFaceTopY: { value: number };
    uFaceHingeX: { value: number };
    uFaceSlope: { value: number };
    uBackEnabled: { value: number };
    uBackCenterY: { value: number };
    uBackHalfH: { value: number };
    uBackTipX: { value: number };
    /** Collar only: after the hinge releases, open the stump down to the player's cuts. */
    uCollarOpen: { value: number };
    /** Collar only: height of the back-cut shelf left on the stump after the stem leaves. */
    uCollarBackY: { value: number };
    /** Stem only: after the hinge lets go, keep the fallen butt bark closed. */
    uStemReleased: { value: number };
    /** Fallen-butt stub only: keep face wood above the ceiling and back wood above the back cut. */
    uButtStub: { value: number };
  };
  /** Collar bark uniforms. Shares cut planes with the stem, with its own open flag. */
  collarCutUniforms: TreeRuntime['cutShaderUniforms'];
  /** Height (in trunkPivot local Y) of the horizontal Humboldt ceiling cut */
  cutTopY: number;
  /** Exact trunk centerline XZ offset (in trunkPivot local coords) at cutTopY */
  cutCenterXZ: THREE.Vector2;
  /** Exact trunk radius at cutTopY */
  cutRadius: number;
  /** Linear trunk radius taper slope (dr/dy) in butt log */
  cutRadiusSlope: number;
  backCutGroup: THREE.Group;
  backCutParts: {
    topFace: THREE.Mesh;
    bottomFace: THREE.Mesh;
    hingeWall: THREE.Mesh;
  };
  /** Matching back-cut face that stays on the falling stem butt. */
  buttCutFace: THREE.Mesh;
  /** Fall angle recorded when the stem first came to rest, used so buck settle cannot stand it up. */
  landedFallAngle: number;
  wedgeMeshes: THREE.Mesh[];
  branches: BranchData[];
  buckRings: BuckRingData[];
  standingTopCuts: StandingTopCutData[];
  topCutsCompleted: number;
  /** Live effective height of the tree (decreases as standing top rounds are pieced down) */
  currentHeight: number;
  baseRadius: number;
  cutHeight: number;
  stage: TreeFellStage;
  aimAngle: number; // chosen felling direction (radians in XZ plane: cos(a), sin(a))
  notchDepth: number; // 0..0.55 (ideal 0.25..0.35)
  notchQuality: number; // 0..1
  backCutDepth: number; // 0..0.75 (ideal stops leaving 0.08..0.14 hinge)
  hingeIntegrity: number; // 0..1 (1 = clean hinge, 0 = severed/barber chair)
  wedgesDriven: number; // 0..3
  /** Current computed lean vector in XZ plane (updates dynamically as branches are pruned!) */
  currentLeanVec: THREE.Vector2;
  /** Fall physics state */
  fallAngle: number; // 0 -> PI/2
  fallVelocity: number;
  actualFallDirection: number; // radians
  fallBounce: number;
  /** Seconds the holding wood still carries the stem before the hinge lets go. */
  fallHold: number;
  fallReleased: boolean;
  fallImpacted: boolean;
  fallBounceTime: number;
  /** Extra yaw while a severed hinge loses the fall line. */
  fallTwist: number;
  /** Scoring outcomes */
  landedInDropZone: boolean;
  hitHazards: string[];
  /** Meters from the scored stem midpoint to the drop-zone center, once the stem has landed. */
  landingDistanceM: number | null;
  /** Clean landing, safe miss, or property hit after the stem is scored. */
  landingKind: 'clean' | 'safe_miss' | 'property_hit' | null;
  prunedTargetCount: number;
  prunedHealthyPenaltyCount: number;
  limbedCount: number;
  buckedCount: number;
  totalBuckCuts: number;
  /** Player severed a lower buck before the tip, leaving the stem suspended. */
  buckedOutOfOrder: boolean;
  completed: boolean;
  /** 1 = fully opaque; lerps down when this tree blocks the camera's view of the active subject */
  occlusionFade: number;
  /** Cached MeshStandardMaterials for smooth occlusion fade (excludes UI rings) */
  occlusionMaterials: Array<{ mat: THREE.Material; baseOpacity: number }>;
  /** Selection highlight ring at base */
  selectionRing: THREE.Mesh;
  /** Drop zone visual meshes */
  dropZoneGroup?: THREE.Group;
}

export interface GameHUDState {
  screen: 'title' | 'contracts' | 'playing' | 'debrief' | 'sandbox';
  contract: ContractSpec | null;
  activeTool: ToolId;
  unlockedTools: ToolId[];
  activeTreeId: string | null;
  activeTreeSpecies: SpeciesSpec | null;
  activeTreeStage: TreeFellStage | null;
  activeTreeTask: TreePlacementSpec['task'] | null;
  promptText: string;
  subPromptText: string;
  /** Active cutting gauge */
  gauge: {
    visible: boolean;
    label: string;
    value: number; // 0..1
    sweetMin: number;
    sweetMax: number;
    dangerMin?: number;
    statusText: string;
    statusTone: 'neutral' | 'good' | 'warn' | 'danger';
  };
  /** Lean / Center-of-gravity readout */
  leanInfo: {
    visible: boolean;
    leanMagnitude: number; // 0..1
    helpsAim: number; // -1 (back-lean) .. +1 (forward lean)
    needsWedge: boolean;
    wedgesDriven: number;
  };
  objectives: Array<{
    id: string;
    treeId?: string;
    text: string;
    done: boolean;
    progress?: string;
  }>;
  windSpeed: number;
  windAngle: number;
  muted: boolean;
  graphicsQuality: GraphicsQuality;
  /** Shipping default stays ACES. AgX is a comparison look. */
  toneMappingLook: ToneMappingLook;
  /** Which hand holds the ghost saw. */
  sawHand: SawHand;
  /** Slow side-angle replay of each felling. */
  fallReplayEnabled: boolean;
  /** A felling replay is on screen right now. */
  fallReplayActive: boolean;
  /** A recorded fall is available to play after the debrief or Quick Fell card. */
  canWatchFallAgain: boolean;
  /** Quick Fell session is active. */
  quickFell: boolean;
  /** After-fall Quick Fell actions are on screen. */
  quickFellAfterFall: boolean;
  /** Species picker for Change Species is open. */
  quickFellSpeciesPickerOpen: boolean;
  /** Protected objects struck on this Quick Fell, if any. */
  quickFellHitHazards: string[];
  /** After-fall landing proximity for trees that have a drop zone. */
  landingReadouts: Array<{
    treeId: string;
    speciesName: string;
    zoneLabel: string;
    kind: 'clean' | 'safe_miss' | 'property_hit';
    distanceM: number;
  }>;
  cameraAngleDeg: number;
  /** Contract progress */
  completedContracts: Record<string, { stars: number; score: number; earnings: number }>;
  totalEarnings: number;
  /** Arborist level 1–5: unlocks jobs through completed level-gate contracts */
  playerLevel: number;
  /** Species met by starting or finishing a campaign job */
  encounteredSpecies: SpeciesId[];
  /** Sites met by starting or finishing a campaign job */
  encounteredSites: SiteId[];
  /** Debrief data */
  debrief?: {
    success: boolean;
    /** A felled tree struck a protected object and the job ended at the impact. */
    failed?: boolean;
    /** One-sentence account of what the tree hit, shown on the fail card. */
    failureSummary?: string;
    stars: number;
    accuracyScore: number;
    safetyBonus: number;
    timberValue: number;
    totalEarned: number;
    penalties: string[];
    highlights: string[];
    hasNextContract: boolean;
    landings: Array<{
      speciesName: string;
      zoneLabel: string;
      kind: 'clean' | 'safe_miss' | 'property_hit';
      distanceM: number;
    }>;
  };
  /** Live floating toast notifications */
  toast?: {
    text: string;
    tone: 'info' | 'good' | 'warn' | 'danger';
    id: number;
  };
}
