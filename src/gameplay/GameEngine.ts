import * as THREE from 'three';
import {
  BranchData,
  BuckRingData,
  ContractSpec,
  GameHUDState,
  GraphicsQuality,
  ToneMappingLook,
  SawHand,
  SiteId,
  SpeciesId,
  StandingTopCutData,
  ToolId,
  TreeRuntime,
} from '../types';
import {
  ALWAYS_UNLOCKED_SITES,
  ALWAYS_UNLOCKED_SPECIES,
  CAMPAIGN_CONTRACTS,
  derivePlayerLevel,
  encountersFromCompleted,
  findNextUnlockedJob,
  isCampaignJobUnlocked,
  isSandboxSelectionAllowed,
  resolveContractFoliage,
  protectedStemLabels,
  settleDropZoneOffWater,
  LEVEL_GATE_CONTRACT_IDS,
  mergeEncounterLists,
  createQuickFellContract,
  OPENING_CAREER_JOB_ID,
  CREEK_ALDER_ARRIVAL_LINE,
} from '../data/contracts';
import type { AudioEngine } from '../audio/AudioEngine';
import { createLazyAudio } from '../audio/lazyAudio';
import {
  SILENCE_AFTER_IMPACT_SECONDS,
  fallCrashTailSeconds,
  resultCardHoldAfterImpactSeconds,
} from '../audio/fallAudioScale';
import {
  buildEnvironment,
  BuiltEnvironment,
  disposeSceneResources,
  getMistyCreekCenterZ,
  getMistyCreekHalfWidth,
  getTerrainHeight,
  isInWatercourse,
} from '../graphics/EnvironmentBuilder';
import { buildTreeRuntime, leaveLimbStub, measureHoldingHinge, recomputeTreeLean, syncTrunkCutVisuals } from '../graphics/TreeGenerator';
import { pbrAssets } from '../graphics/PbrAssetManager';
import { SawCursor, SawCursorTarget } from '../graphics/SawCursor';
import { FoliageWindUniforms } from '../graphics/MaterialShaders';
import { CameraController, CameraKeyframe } from './CameraController';
import { ParticleSystem } from './ParticleSystem';
import {
  introSkipHint,
  isTouchUi,
  localizeControlCopy,
  orbitOnlyHint,
} from '../ui/inputHints';
import {
  beginFrameSample,
  endFrameSample,
  markBoot,
  noteDiorama,
  noteJobLoad,
  pushFrameSample,
  setExtraFramePhasesEnabled,
} from './bootPerf';
import { mountTitlePreview, releasePlayableTrees, releaseWorld } from './sceneSession';
import {
  classifyLanding,
  fallFitsDropZone,
  landingReadoutSentence,
  measureFallLanding,
  type LandingKind,
} from './dropZoneAllowance';
import {
  applyFallSample,
  captureFallSample,
  captureTreeSnapshot,
  hideBrokenBranches,
  prepareTreeForRecordedFall,
  restoreTreeSnapshot,
  sampleFallRecording,
  type FallPoseSample,
  type FallRecording,
  type FallTreeSnapshot,
} from './FallRecording';
import { markSkipScreenFx, tagSkipScreenFx } from '../graphics/ScreenFxSkip';
import { installHeightFogChunks, syncHeightFogMaterials } from '../graphics/HeightFog';
import {
  bindPlanarReflection,
  PlanarReflection,
  planarWaterPlaneY,
} from '../graphics/PlanarReflection';
import { CascadedShadowSystem, LEAF_SHADOW_LAYER } from '../graphics/CascadedShadows';
import { atmosphere } from '../graphics/Atmosphere';

/** Hazard-limb pruning is a required objective only on pruning jobs. */
function requiresHazardPrune(task: TreeRuntime['spec']['task']): boolean {
  return task === 'prune_only';
}

type HUDListener = (state: GameHUDState) => void;

export interface GameEngineConfig {
  debugDepth?: boolean;
  /** Sample cut, heavy-fall, and retry frame times. Title sampling stays on either way. */
  measureFrames?: boolean;
  /** Start Quick Fell immediately after boot. Read from launch query params at the app entry. */
  launchQuickFell?: boolean;
  /** Layer recorded chainsaw and fall clips under the synth. Read from launch query params at the app entry. */
  recordedLayers?: boolean;
}

interface LiveFallRecord {
  treeId: string;
  severedHinge: boolean;
  start: FallTreeSnapshot;
  samples: FallPoseSample[];
  simTime: number;
  impactIndex: number;
}

interface RecordedFallPlayback {
  recordings: FallRecording[];
  index: number;
  clock: number;
  holdLeft: number;
  impactFired: boolean;
  returnScreen: GameHUDState['screen'];
  restore: FallTreeSnapshot[];
}

/** How long the camera stays put after a felling cut, and after a tree's last action. */
const CUT_LINGER_SECONDS = 1.8;

const STORAGE_KEY = 'canopy3d_save_v1';
const QUALITY_STORAGE_KEY = 'canopy3d_graphics_quality_v1';
const TONEMAP_STORAGE_KEY = 'canopy3d_tonemap_look_v1';
const ACES_EXPOSURE = { high: 1.14, standard: 1.24 } as const;
/** AgX sits darker than ACES at the same exposure; these keep the comparison fair. */
const AGX_EXPOSURE = { high: 1.32, standard: 1.42 } as const;
const SAW_HAND_STORAGE_KEY = 'canopy3d_saw_hand_v1';
const FALL_REPLAY_STORAGE_KEY = 'canopy3d_fall_replay_v1';
/** Slow the drop so the arc reads as a replay, without stretching a tall stem forever. */
const FALL_REPLAY_TIME_SCALE = 0.34;
const FALL_REPLAY_HOLD_SECONDS = 1.45;

interface LivePostPipeline {
  setSize(width: number, height: number, pixelRatio: number): void;
  render(camera: THREE.Camera, elapsed?: number, windSpeed?: number): void;
  configureEnvironment(site: ContractSpec['site'], weather: ContractSpec['weather'], sunDir: THREE.Vector3): void;
  setCutFocus(amount: number, focusDistance: number): void;
  setDebugDepth(on: boolean): void;
  dispose(): void;
}

interface SavedProgress {
  completedContracts: Record<string, { stars: number; score: number; earnings: number }>;
  totalEarnings: number;
  playerLevel?: number;
  encounteredSpecies?: SpeciesId[];
  encounteredSites?: SiteId[];
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cameraCtrl: CameraController;
  private particles: ParticleSystem;
  public audio: AudioEngine;

  private env: BuiltEnvironment | null = null;
  private cascadedShadows: CascadedShadowSystem | null = null;
  private trees: TreeRuntime[] = [];
  private currentContract: ContractSpec | null = null;
  private graphicsQuality: GraphicsQuality = 'high';
  private toneMappingLook: ToneMappingLook = 'aces';
  private debugDepth = false;
  private measureFrames = false;
  private cutSampleActive = false;
  private fallSampleActive = false;
  private sawHand: SawHand = 'right';
  private fallReplayEnabled = true;
  private fallReplay: {
    treeId: string;
    timeScale: number;
    holdLeft: number;
    sideAzimuth: number;
  } | null = null;
  /** Fall whose kerf linger has not yet handed the camera to the replay. */
  private pendingFallReplay: TreeRuntime | null = null;
  private postPipeline: LivePostPipeline | null = null;
  private postPipelineLoading: Promise<void> | null = null;
  private planarReflection: PlanarReflection | null = null;
  private litContract: ContractSpec | null = null;
  private spawnToken = 0;
  private pendingTreeCount = 0;
  private iblRequestId = 0;
  private foliageWindUniforms: FoliageWindUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.18 },
    uWindDir: { value: new THREE.Vector2(1, 0) },
    uSunDir: { value: new THREE.Vector3(0.6, 0.5, -0.5).normalize() },
    uSunColor: { value: new THREE.Color('#fff4cf') },
  };

  private screen: GameHUDState['screen'] = 'title';
  private overlayBackScreen: GameHUDState['screen'] = 'title';
  private activeTool: ToolId = 'prune';
  private activeTreeId: string | null = null;

  // Pointer & raycasting
  private raycaster = new THREE.Raycaster();
  private pointerNDC = new THREE.Vector2();
  private pointerScreen = { x: 0, y: 0 };
  /** False until the pointer actually moves, so the saw doesn't appear at screen center. */
  private pointerActive = false;
  private sawCursor: SawCursor;
  private sawPickList: THREE.Object3D[] = [];
  private _sawPoint = new THREE.Vector3();
  private _sawGrain = new THREE.Vector3();
  private _sawAimAt = new THREE.Vector3();
  private isLeftDown = false;
  /**
   * Left press starts undecided: a drag orbits, a still hold uses the tool.
   * Quick clicks (aim lock, wedge, tree select) fire on release if it never dragged.
   */
  private leftGesture: {
    pointerId: number;
    pointerType: string;
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    t: number;
    lastMove: number;
    mode: 'undecided' | 'tool' | 'orbit';
  } | null = null;
  /** Previous tap while aiming a standing fell, so a second tap can lock it. */
  private lastFellAimTapAt = 0;
  private hoveredBranch: BranchData | null = null;
  private hoveredBuckRing: { tree: TreeRuntime; ring: BuckRingData } | null = null;
  private hoveredTopCut: { tree: TreeRuntime; cut: StandingTopCutData } | null = null;
  private cuttingBranch: BranchData | null = null;
  private cuttingBuck: { tree: TreeRuntime; ring: BuckRingData } | null = null;
  private cuttingTopCut: { tree: TreeRuntime; cut: StandingTopCutData } | null = null;
  private cuttingTrunkStage: 'none' | 'notch' | 'backcut' = 'none';
  /** Held-H amber wash on the next hazard limb, so it reads through a dense crown. */
  private hazardHighlight = false;
  private hazardHighlightBranchId: string | null = null;
  private hazardHighlightRestore: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
  private hazardHighlightClones = new Map<THREE.Material, THREE.Material>();
  /** 0..1 aperture of the trunk-cut background blur. Eases open on the kerf and shut again after. */
  private cutFocusAmount = 0;
  private cutFocusShielded = false;
  /** Camera move waiting out a finished face notch or back cut. */
  private cutAdmire: { due: number; run: () => void } | null = null;
  /**
   * Remaining fallen stem settling after a buck removes its support.
   * `lever` tips a stem still hinged on the stump. `drop` then `pitch`
   * lowers a stem whose butt log has been cut free. The holder keeps it rigid.
   */
  private settlingStems: {
    tree: TreeRuntime;
    holder: THREE.Group;
    vel: number;
    remaining: number;
    phase: 'drop' | 'pitch' | 'lever';
    pitchVel: number;
  }[] = [];
  private _stemShift = new THREE.Vector3();
  private _stemAxis = new THREE.Vector3();
  private _stemPivot = new THREE.Vector3();
  private _stemFar = new THREE.Vector3();
  private _stemQuat = new THREE.Quaternion();
  private _stemQuat2 = new THREE.Quaternion();
  private _stemPoint = new THREE.Vector3();
  private _stemSavedPos = new THREE.Vector3();
  private _stemSavedQuat = new THREE.Quaternion();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private _occBox = new THREE.Box3();
  private _occCenter = new THREE.Vector3();
  private _occSize = new THREE.Vector3();
  private _boundsInv = new THREE.Matrix4();
  private _fallAxis = new THREE.Vector3();
  private treeOcclusionBounds = new WeakMap<
    TreeRuntime,
    { local: THREE.Box3; world: THREE.Box3; height: number; stage: TreeRuntime['stage'] }
  >();
  private scratchObstructingIds = new Set<string>();
  private scratchBlockedRingIds = new Set<string>();
  private shadowLight: THREE.DirectionalLight | null = null;
  private shadowRefreshAccum = 1;
  private standardShadowKey = '';
  private shadowFitPoints = Array.from({ length: 80 }, () => new THREE.Vector3());
  private shadowFitCenter = new THREE.Vector3();
  private shadowFitLocal = new THREE.Vector3();
  private shadowFitInv = new THREE.Matrix4();
  private titleDioramaStarted = false;

  // 3D Diegetic Visual Guides
  private aimGuideGroup: THREE.Group;
  private aimShadowMesh: THREE.Mesh;
  private aimCenterLine: THREE.Mesh;
  private aimArrowHead: THREE.Mesh;
  private leanArrowGroup: THREE.Group;
  private leanShaft: THREE.Mesh;
  private leanTip: THREE.Mesh;
  private trunkCutHighlight: THREE.Mesh;

  // Dynamic cursor progress callback
  private cursorProgressCb?: (visible: boolean, x: number, y: number, progress: number, label: string, tone: string) => void;

  // Loop & state
  private timer = new THREE.Timer();
  private elapsed = 0;
  private animFrameId = 0;
  private hudListener: HUDListener;
  private hudEmitTimer = 0;
  private toastCounter = 0;
  private currentToast: GameHUDState['toast'] = undefined;
  private toastExpireAt = 0;

  // Animated 3-blow ("tok-tok-tok") ghostly orange felling wedge insertion
  private activeWedgeAnim: {
    tree: TreeRuntime;
    wedgeIndex: number;
    elapsed: number;
    blowsFired: number;
    startDist: number;
    endDist: number;
    currentProgress: number;
    targetProgress: number;
    flashIntensity: number;
  } | null = null;

  // Persistent progression
  private completedContracts: Record<string, { stars: number; score: number; earnings: number }> = {};
  private totalEarnings = 0;
  private playerLevel = 1;
  private encounteredSpecies: SpeciesId[] = [...ALWAYS_UNLOCKED_SPECIES];
  private encounteredSites: SiteId[] = [...ALWAYS_UNLOCKED_SITES];
  private gameplayPaused = false;
  private debriefData: GameHUDState['debrief'] = undefined;
  private contractFinished = false;
  private completionDelay = 0;
  /** A felled tree struck protected property; the fail card is pending or showing. */
  private jobFailed = false;
  private failureDelay = 0;
  private skipContractIntro = false;
  private silentContractStart = false;
  private quickFellAfterFall = false;
  private quickFellSpeciesPickerOpen = false;
  private fallRecordings: FallRecording[] = [];
  private liveFallRecord: LiveFallRecord | null = null;
  private recordedPlayback: RecordedFallPlayback | null = null;
  /** Ground marks from each scored stem midpoint to its drop-zone center. */
  private landingMarkerGroups: THREE.Group[] = [];

  constructor(canvas: HTMLCanvasElement, hudListener: HUDListener, config: GameEngineConfig = {}) {
    this.canvas = canvas;
    this.hudListener = hudListener;

    this.loadProgress();
    this.graphicsQuality = this.loadGraphicsQuality();
    this.toneMappingLook = this.loadToneMappingLook();
    this.sawHand = this.loadSawHand();
    this.fallReplayEnabled = this.loadFallReplayEnabled();
    this.debugDepth = config.debugDepth === true;
    this.measureFrames = config.measureFrames === true;
    setExtraFramePhasesEnabled(this.measureFrames);

    // Renderer setup with rich filmic tone mapping & crisp shadows
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const initDpr = Math.min(window.devicePixelRatio, this.graphicsQuality === 'high' ? 2 : 1.5);
    this.renderer.setPixelRatio(initDpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.applyToneMapping();

    installHeightFogChunks();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c4b49a');
    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.25, 400);
    this.camera.layers.enable(LEAF_SHADOW_LAYER);
    this.raycaster.layers.enable(LEAF_SHADOW_LAYER);
    pbrAssets.configureRenderer(this.renderer, this.graphicsQuality);
    this.cameraCtrl = new CameraController(this.camera, canvas);
    this.particles = new ParticleSystem(this.scene);
    this.audio = createLazyAudio({ recordedLayers: config.recordedLayers !== false });
    this.timer.connect(document);

    // Build reusable 3D aiming & cutting guides
    this.aimGuideGroup = new THREE.Group();
    this.aimGuideGroup.visible = false;

    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.translate(0.5, 0.09, 0);
    this.aimShadowMesh = new THREE.Mesh(
      shadowGeo,
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.aimGuideGroup.add(this.aimShadowMesh);

    const lineGeo = new THREE.PlaneGeometry(1, 0.22);
    lineGeo.rotateX(-Math.PI / 2);
    lineGeo.translate(0.5, 0.11, 0);
    this.aimCenterLine = new THREE.Mesh(
      lineGeo,
      new THREE.MeshBasicMaterial({
        color: '#86efac',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.aimGuideGroup.add(this.aimCenterLine);

    const headGeo = new THREE.ConeGeometry(0.65, 1.3, 4);
    headGeo.rotateZ(-Math.PI / 2);
    headGeo.rotateX(Math.PI / 4);
    this.aimArrowHead = new THREE.Mesh(
      headGeo,
      new THREE.MeshBasicMaterial({
        color: '#86efac',
        transparent: true,
        opacity: 0.92,
      })
    );
    this.aimArrowHead.position.y = 0.22;
    this.aimGuideGroup.add(this.aimArrowHead);
    markSkipScreenFx(this.aimGuideGroup, { isOverlay: true });
    this.scene.add(this.aimGuideGroup);

    // Lean + Wind vector indicator arrow near base of tree
    this.leanArrowGroup = new THREE.Group();
    this.leanArrowGroup.visible = false;
    const shaftGeo = new THREE.BoxGeometry(1, 0.1, 0.18);
    shaftGeo.translate(0.5, 0.18, 0);
    const leanMat = new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.85 });
    this.leanShaft = new THREE.Mesh(shaftGeo, leanMat);
    const tipGeo = new THREE.ConeGeometry(0.32, 0.7, 6);
    tipGeo.rotateZ(-Math.PI / 2);
    this.leanTip = new THREE.Mesh(tipGeo, leanMat);
    this.leanTip.position.y = 0.18;
    this.leanArrowGroup.add(this.leanShaft, this.leanTip);
    markSkipScreenFx(this.leanArrowGroup, { isOverlay: true });
    this.scene.add(this.leanArrowGroup);

    // Glowing trunk cut guide ring (shows where to hold click for notch/backcut/wedge)
    this.trunkCutHighlight = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.08, 10, 28),
      new THREE.MeshBasicMaterial({
        color: '#fbbf24',
        transparent: true,
        opacity: 0.88,
      })
    );
    this.trunkCutHighlight.rotation.x = Math.PI / 2;
    this.trunkCutHighlight.visible = false;
    markSkipScreenFx(this.trunkCutHighlight, { isOverlay: true });
    this.scene.add(this.trunkCutHighlight);

    this.sawCursor = new SawCursor();
    markSkipScreenFx(this.sawCursor.group, { isOverlay: true });
    this.scene.add(this.sawCursor.group);

    this.bindInputEvents();
    this.loop();
  }

  /**
   * Build the title world on a frame after the title HUD has painted.
   * The preview is one cedar and keeps a 2048 shadow map. HDRI starts only once that frame has been requested.
   */
  public startTitleDiorama(): void {
    if (this.titleDioramaStarted) return;
    if (this.currentContract && this.screen === 'playing') return;
    this.titleDioramaStarted = true;
    this.preparePlayWorld();
    this.audio.init();
    markBoot('canopy:diorama-start');
    this.loadDioramaScene();
    markBoot('canopy:diorama-end');
    noteDiorama();
    beginFrameSample();
  }

  public setCursorProgressCallback(
    cb: (visible: boolean, x: number, y: number, progress: number, label: string, tone: string) => void
  ): void {
    this.cursorProgressCb = cb;
  }

  private loadProgress(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SavedProgress;
      this.completedContracts = parsed.completedContracts ?? {};
      this.totalEarnings = parsed.totalEarnings ?? 0;
      this.playerLevel = derivePlayerLevel(this.completedContracts, parsed.playerLevel);
      const merged = mergeEncounterLists(
        parsed.encounteredSpecies,
        parsed.encounteredSites,
        encountersFromCompleted(this.completedContracts)
      );
      this.encounteredSpecies = merged.species;
      this.encounteredSites = merged.sites;
      const storedSpecies = JSON.stringify(parsed.encounteredSpecies ?? []);
      const storedSites = JSON.stringify(parsed.encounteredSites ?? []);
      if (
        storedSpecies !== JSON.stringify(merged.species) ||
        storedSites !== JSON.stringify(merged.sites)
      ) {
        this.saveProgress();
      }
    } catch {
      // ignore
    }
  }

  private saveProgress(): void {
    try {
      const data: SavedProgress = {
        completedContracts: this.completedContracts,
        totalEarnings: this.totalEarnings,
        playerLevel: this.playerLevel,
        encounteredSpecies: this.encounteredSpecies,
        encounteredSites: this.encounteredSites,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }

  /** Remember trees and the site from a campaign job the player has actually opened. */
  private rememberCampaignEncounter(contract: ContractSpec): void {
    if (contract.isSandbox || contract.isQuickFell) return;
    let changed = false;
    for (const tree of contract.trees) {
      if (!this.encounteredSpecies.includes(tree.species)) {
        this.encounteredSpecies.push(tree.species);
        changed = true;
      }
    }
    if (!this.encounteredSites.includes(contract.site)) {
      this.encounteredSites.push(contract.site);
      changed = true;
    }
    if (changed) this.saveProgress();
  }

  private loadGraphicsQuality(): GraphicsQuality {
    try {
      const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
      if (saved === 'standard' || saved === 'high') return saved;
    } catch {
      // ignore
    }
    return isTouchUi() ? 'standard' : 'high';
  }

  private loadToneMappingLook(): ToneMappingLook {
    try {
      const saved = localStorage.getItem(TONEMAP_STORAGE_KEY);
      if (saved === 'agx' || saved === 'aces') return saved;
    } catch {
      // ignore
    }
    return 'aces';
  }

  private applyToneMapping(): void {
    this.renderer.toneMapping =
      this.toneMappingLook === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    const table = this.toneMappingLook === 'agx' ? AGX_EXPOSURE : ACES_EXPOSURE;
    this.renderer.toneMappingExposure = table[this.graphicsQuality];
  }

  private loadFallReplayEnabled(): boolean {
    try {
      const saved = localStorage.getItem(FALL_REPLAY_STORAGE_KEY);
      if (saved === 'off') return false;
      if (saved === 'on') return true;
    } catch {
      // ignore
    }
    return true;
  }

  public setFallReplayEnabled(enabled: boolean): void {
    if (this.fallReplayEnabled === enabled) return;
    this.audio.init();
    this.audio.playClick();
    this.fallReplayEnabled = enabled;
    try {
      localStorage.setItem(FALL_REPLAY_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
      // ignore
    }
    this.emitHUD();
  }

  private loadSawHand(): SawHand {
    try {
      const saved = localStorage.getItem(SAW_HAND_STORAGE_KEY);
      if (saved === 'left' || saved === 'right') return saved;
    } catch {
      // ignore
    }
    return 'right';
  }

  public setSawHand(hand: SawHand): void {
    if (this.sawHand === hand) return;
    this.audio.init();
    this.audio.playClick();
    this.sawHand = hand;
    try {
      localStorage.setItem(SAW_HAND_STORAGE_KEY, hand);
    } catch {
      // ignore
    }
    this.emitHUD();
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  public getToneMappingLook(): ToneMappingLook {
    return this.toneMappingLook;
  }

  public setToneMappingLook(look: ToneMappingLook): void {
    if (this.toneMappingLook === look) return;
    this.audio.init();
    this.audio.playClick();
    this.toneMappingLook = look;
    try {
      localStorage.setItem(TONEMAP_STORAGE_KEY, look);
    } catch {
      // ignore
    }
    this.applyToneMapping();
    this.emitHUD();
  }

  public setDebugDepth(on: boolean): void {
    this.debugDepth = on;
    this.postPipeline?.setDebugDepth(on);
  }

  /** Look-dev recapture helpers. They only move the audit camera. */
  public debugCancelIntro(): void {
    this.cameraCtrl.cancelIntro(false);
    this.cameraCtrl.applyImmediate();
  }

  public debugOrbit(deltaAzimuth: number): void {
    this.cameraCtrl.orbitStep(deltaAzimuth);
    this.cameraCtrl.applyImmediate();
  }

  public debugLookAt(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void {
    this.cameraCtrl.debugLookAt(px, py, pz, tx, ty, tz);
  }

  public debugSetAuditView(
    view:
      | 'establishing'
      | 'closeup'
      | 'grazing'
      | 'contact'
      | 'lawn'
      | 'creekbank'
      | 'ridge'
      | 'valley'
      | 'trunkclose'
      | 'trunkmid'
      | 'cedarreflect'
      | 'pond'
      | 'trunkshadow'
      | 'treeline'
      | 'ridgeforest'
      | 'farridge'
      | 'vista'
      | 'skydeck'
      | 'panorama'
  ): void {
    this.cameraCtrl.cancelIntro(false);
    const tree = this.getActiveTree();
    const tx = tree?.spec.x ?? 0;
    const tz = tree?.spec.z ?? 0;
    const height = tree?.currentHeight ?? 14;
    if (view === 'closeup') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 2.15, tz), 7.4, 1.24, 0.52);
    } else if (view === 'trunkclose') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 1.55, tz), 3.15, 1.32, 0.48);
    } else if (view === 'trunkmid') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 2.4, tz), 12.8, 1.22, 0.62);
    } else if (view === 'contact') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 0.42, tz), 4.6, 1.38, 0.58);
    } else if (view === 'grazing') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx * 0.35, 0.55, tz * 0.35), 15.5, 1.42, 1.08);
    } else if (view === 'lawn') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx * 0.22, 0.18, tz * 0.22), 7.8, 1.45, 2.13);
    } else if (view === 'creekbank') {
      const cx = 8.4;
      const cz = getMistyCreekCenterZ(cx);
      const hw = getMistyCreekHalfWidth(cx);
      this.cameraCtrl.focusOn(new THREE.Vector3(cx, -0.05, cz + hw * 0.92), 7.4, 1.42, 3.32);
    } else if (view === 'cedarreflect') {
      const cx = 1.6;
      const cz = getMistyCreekCenterZ(cx);
      this.cameraCtrl.focusOn(new THREE.Vector3(cx, 0.08, cz), 6.2, 1.50, 1.62);
    } else if (view === 'pond') {
      this.cameraCtrl.focusOn(new THREE.Vector3(-11.5, 0.12, -9.5), 7.6, 1.48, 2.18);
    } else if (view === 'valley') {
      const cz = getMistyCreekCenterZ(0);
      this.cameraCtrl.focusOn(new THREE.Vector3(0, 0.35, cz), 26, 1.18, 1.62);
    } else if (view === 'ridge') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 2.6, tz), 24, 1.36, 2.35);
    } else if (view === 'trunkshadow') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 0.55, tz), 5.2, 1.34, 0.42);
    } else if (view === 'treeline') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx * 0.15, 1.4, tz * 0.15), 28, 1.22, 2.55);
    } else if (view === 'ridgeforest') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx, 6.5, tz), 42, 1.08, 2.72);
    } else if (view === 'farridge') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx * 0.1, 8.5, tz * 0.1 - 18), 36, 1.02, 2.85);
    } else if (view === 'vista') {
      this.cameraCtrl.focusOn(new THREE.Vector3(6, 7.2, -22), 28, 1.04, 3.55);
    } else if (view === 'skydeck') {
      this.cameraCtrl.focusOn(new THREE.Vector3(tx * 0.2, 16, tz * 0.2), 18, 0.72, 0.35);
    } else if (view === 'panorama') {
      this.cameraCtrl.focusOn(new THREE.Vector3(4, 6.4, -16), 26, 1.06, 3.42);
    } else {
      this.cameraCtrl.focusOn(
        new THREE.Vector3(tx, height * 0.36, tz),
        Math.max(22, height * 1.18),
        1.16,
        0.72
      );
    }
    this.cameraCtrl.applyImmediate();
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    if (this.graphicsQuality === quality) return;
    this.audio.init();
    this.audio.playClick();
    this.graphicsQuality = quality;
    try {
      localStorage.setItem(QUALITY_STORAGE_KEY, quality);
    } catch {
      // ignore
    }

    const dpr = Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.applyToneMapping();
    pbrAssets.configureRenderer(this.renderer, quality);

    if (quality === 'high') {
      this.ensurePostPipeline();
      this.postPipeline?.setSize(window.innerWidth, window.innerHeight, dpr);
      this.planarReflection?.setSize(window.innerWidth, window.innerHeight, dpr);
    }

    this.applyLeafShadowPolicy();
    this.standardShadowKey = '';
    if (!this.currentContract || this.screen === 'title') {
      // Rebuild title diorama live so the player sees trees + environment switch immediately
      this.loadDioramaScene();
    } else {
      // Live in-place environment upgrade/downgrade without losing active contract progress
      if (this.env) {
        disposeSceneResources(this.env.group);
        this.scene.remove(this.env.group);
      }
      this.env = buildEnvironment(this.scene, this.currentContract, this.graphicsQuality);
      this.applyEnvironmentLighting(this.currentContract, this.env);
      this.syncCascadedShadows();
      this.showToast(
        quality === 'high'
          ? 'Detail: High (2K PBR · HDRI · God Rays · Water)'
          : 'Detail: Standard (Fast mode)',
        'info'
      );
    }
    this.emitHUD();
  }

  private ensurePostPipeline(): void {
    if (this.graphicsQuality !== 'high' || this.postPipeline || this.postPipelineLoading) return;
    this.postPipelineLoading = import('../graphics/PostPipeline').then(({ PostPipeline }) => {
      this.postPipelineLoading = null;
      if (this.graphicsQuality !== 'high' || this.postPipeline) return;
      const dpr = this.renderer.getPixelRatio();
      const pipeline = new PostPipeline(this.renderer, this.scene, this.camera);
      pipeline.setSize(window.innerWidth, window.innerHeight, dpr);
      pipeline.setDebugDepth(this.debugDepth);
      this.postPipeline = pipeline;
      const contract = this.litContract;
      if (contract && this.env) {
        pipeline.configureEnvironment(contract.site, contract.weather, this.env.sunDir);
      }
    });
  }

  private applyEnvironmentLighting(contract: ContractSpec, env: BuiltEnvironment): void {
    this.litContract = contract;
    if (this.graphicsQuality === 'high') {
      atmosphere.configure(this.renderer, contract.weather, contract.site, env.sunDir);
    } else {
      atmosphere.disable();
    }
    this.iblRequestId++;
    const reqId = this.iblRequestId;
    this.foliageWindUniforms.uSunDir.value.copy(env.sunDir);
    this.foliageWindUniforms.uSunColor.value.copy(env.sunLight.color);
    const fog = this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog : null;
    this.particles.setEnvironmentContext({
      site: contract.site,
      weather: contract.weather,
      quality: this.graphicsQuality,
      sunDir: env.sunDir,
      sunColor: env.sunLight.color,
      ambientColor: env.hemiLight.color,
      fogColor: fog ? fog.color : new THREE.Color('#bfcfcc'),
      fogDensity: fog ? fog.density : 0.008,
    });
    if (this.graphicsQuality === 'high') {
      this.postPipeline?.configureEnvironment(contract.site, contract.weather, env.sunDir);
      const envIntensityByWeather: Record<ContractSpec['weather'], number> = {
        sunny_morning:
          contract.site === 'socotra_island' ? 0.9 : contract.site === 'kootenay_rockies' ? 0.86 : 0.78,
        misty_fog: 0.9,
        light_rain: 0.74,
        golden_hour: 0.84,
        coastal_gale: 0.78,
      };
      this.scene.environmentIntensity = envIntensityByWeather[contract.weather];
      pbrAssets.loadWeatherHDRI(contract.weather, this.renderer).then((envTex) => {
        if (reqId !== this.iblRequestId || this.graphicsQuality !== 'high') return;
        this.scene.environment = envTex;
      });
    } else {
      this.scene.environment = null;
    }
  }

  private loadDioramaScene(): void {
    this.clearCurrentScene();
    this.titleDioramaStarted = true;
    const mounted = mountTitlePreview(this.scene, this.graphicsQuality, this.foliageWindUniforms);
    this.env = mounted.env;
    this.trees = mounted.trees;
    this.applyEnvironmentLighting(mounted.contract, this.env);
    this.particles.setWeather(mounted.contract.weather);
    this.audio.setEnvironment(mounted.contract.site, mounted.contract.weather);
    this.audio.setWindLevel(mounted.contract.windSpeed);
    this.cameraCtrl.setGroundHeight((x, z) => getTerrainHeight(x, z, mounted.contract.site));
    this.cameraCtrl.focusOn(new THREE.Vector3(0, 7.2, 0), 30, 1.23, 0.62);
    this.cameraCtrl.applyImmediate();
    this.cameraCtrl.setAutoRotate(0.08);
  }

  /** Stop cuts, falls, and guides so a scene or tree swap can start clean. */
  private resetPlayInteractionState(): void {
    this.spawnToken++;
    this.pendingTreeCount = 0;
    this.hazardHighlight = false;
    this.hazardHighlightBranchId = null;
    this.restoreHazardMaterials();
    this.particles.clearAll();
    this.settlingStems = [];
    this.aimGuideGroup.visible = false;
    this.leanArrowGroup.visible = false;
    this.trunkCutHighlight.visible = false;
    this.hoveredBranch = null;
    this.hoveredBuckRing = null;
    this.hoveredTopCut = null;
    this.cuttingBranch = null;
    this.cuttingBuck = null;
    this.cuttingTopCut = null;
    this.cuttingTrunkStage = 'none';
    this.cutAdmire = null;
    this.pendingFallReplay = null;
    this.recordedPlayback = null;
    this.liveFallRecord = null;
    this.clearLandingMarkers();
    this.particles.setLooseTimberFrozen(false);
    this.endFallReplay(false);
    this.activeWedgeAnim = null;
    this.cutFocusAmount = 0;
    this.isLeftDown = false;
    this.leftGesture = null;
    this.audio.setSawActive('none');
    this.audio.stopTreeFallSound();
    this.cameraCtrl.cancelIntro(false);
  }

  private clearCurrentScene(): void {
    this.resetPlayInteractionState();
    const released = releaseWorld(this.scene, this.env, this.trees);
    this.env = released.env;
    this.trees = released.trees;
    this.cascadedShadows?.dispose();
    this.cascadedShadows = null;
    this.standardShadowKey = '';
  }

  /** Drop the live trees and keep the current site standing. */
  private releaseCurrentTrees(): void {
    this.resetPlayInteractionState();
    this.trees = releasePlayableTrees(this.scene, this.trees);
    this.standardShadowKey = '';
  }

  /** Paint the title HUD without starting audio or the diorama. */
  public showTitle(): void {
    this.screen = 'title';
    this.cameraCtrl.setAutoRotate(0.08);
    this.emitHUD();
  }

  public openScreen(screen: GameHUDState['screen']): void {
    this.audio.init();
    this.audio.playClick();
    this.audio.setSawActive('none');
    this.audio.setChainsawSelected(false);
    this.audio.stopTreeFallSound();
    this.cameraCtrl.cancelIntro(false);
    if (screen === 'contracts' || screen === 'sandbox') {
      this.overlayBackScreen =
        this.screen === 'playing' && this.currentContract ? 'playing' : 'title';
    }
    this.screen = screen;
    if (screen === 'title') {
      this.cameraCtrl.setAutoRotate(0.08);
    }
    this.emitHUD();
  }

  public goBackFromContracts(): void {
    this.goBackFromOverlay();
  }

  public goBackFromSandbox(): void {
    this.goBackFromOverlay();
  }

  private goBackFromOverlay(): void {
    if (this.overlayBackScreen === 'playing' && this.currentContract) {
      this.audio.init();
      this.audio.playClick();
      this.screen = 'playing';
      this.cameraCtrl.setAutoRotate(0);
      this.emitHUD();
      return;
    }
    this.openScreen('title');
  }

  /** Leave the current session and return to the title diorama. */
  public goHome(): void {
    this.audio.init();
    this.audio.playClick();
    this.audio.setSawActive('none');
    this.audio.setChainsawSelected(false);
    this.audio.stopTreeFallSound();
    this.audio.clearImpactSilence();
    if (this.screen === 'playing' || this.screen === 'debrief') {
      this.stopGameplayFrameSamples();
      this.clearCurrentScene();
      this.loadDioramaScene();
      this.currentContract = null;
      this.activeTreeId = null;
      this.contractFinished = false;
      this.jobFailed = false;
      this.failureDelay = 0;
      this.debriefData = undefined;
      this.quickFellAfterFall = false;
      this.quickFellSpeciesPickerOpen = false;
      this.clearFallRecordings();
    }
    this.screen = 'title';
    this.cameraCtrl.setAutoRotate(0.08);
    this.emitHUD();
  }

  public startContract(
    contract: ContractSpec,
    opts: { skipIntro?: boolean; silentStart?: boolean } = {}
  ): void {
    contract = resolveContractFoliage(contract);
    if (!contract.isQuickFell && contract.isSandbox) {
      const allowed = contract.trees.every((tree) =>
        isSandboxSelectionAllowed(
          tree.species,
          contract.site,
          this.encounteredSpecies,
          this.encounteredSites
        )
      );
      if (!allowed) {
        this.audio.init();
        this.showToast('Free Cut only includes trees and places you have met on campaign jobs.', 'warn');
        return;
      }
    } else if (!isCampaignJobUnlocked(contract, this.playerLevel)) {
      this.audio.init();
      this.showToast('This job is locked — finish the level-up job on the Job Board first!', 'warn');
      return;
    }
    this.rememberCampaignEncounter(contract);
    this.audio.init();
    this.audio.playClick();
    this.stopGameplayFrameSamples();
    this.preparePlayWorld();
    markBoot('canopy:job-start');
    this.clearCurrentScene();

    this.currentContract = contract;
    this.skipContractIntro = opts.skipIntro === true;
    this.silentContractStart = opts.silentStart === true;
    this.cameraCtrl.setGroundHeight((x, z) => getTerrainHeight(x, z, contract.site));
    this.screen = 'playing';
    this.contractFinished = false;
    this.jobFailed = false;
    this.failureDelay = 0;
    this.completionDelay = 0;
    this.audio.clearImpactSilence();
    this.debriefData = undefined;
    this.quickFellAfterFall = false;
    this.quickFellSpeciesPickerOpen = false;
    this.clearFallRecordings();
    this.cameraCtrl.setAutoRotate(0);

    this.env = buildEnvironment(this.scene, contract, this.graphicsQuality);
    this.applyEnvironmentLighting(contract, this.env);
    this.syncCascadedShadows();
    this.particles.setWeather(contract.weather);
    this.audio.setEnvironment(contract.site, contract.weather);
    this.audio.setWindLevel(contract.windSpeed);

    if (!this.silentContractStart) {
      this.showToast(
        this.isCreekAlderOpening(contract)
          ? CREEK_ALDER_ARRIVAL_LINE
          : contract.isQuickFell
            ? `Quick Fell: ${contract.subtitle}`
            : `Job Started: ${contract.title}`,
        'info'
      );
    }
    this.emitHUD();
    this.queueContractTrees(contract);
  }

  /** Default Quick Fell: the creek alder on Misty Valley Creek when that job exists. */
  public startQuickFell(opts: { species?: SpeciesId; site?: SiteId; seed?: number } = {}): void {
    this.startContract(createQuickFellContract(opts));
  }

  public replayQuickFellSameTree(): void {
    if (!this.currentContract?.isQuickFell) return;
    this.restoreCurrentContractSetup();
  }

  public startQuickFellNextTree(): void {
    if (!this.currentContract?.isQuickFell) return;
    const tree = this.currentContract.trees[0];
    if (!tree) return;
    this.startContract(
      createQuickFellContract({
        species: tree.species,
        site: this.currentContract.site,
        seed: Math.floor(Math.random() * 90000) + 1000,
      })
    );
  }

  public openQuickFellSpeciesPicker(): void {
    if (!this.currentContract?.isQuickFell) return;
    this.quickFellSpeciesPickerOpen = true;
    this.emitHUD();
  }

  public closeQuickFellSpeciesPicker(): void {
    if (!this.quickFellSpeciesPickerOpen) return;
    this.quickFellSpeciesPickerOpen = false;
    this.emitHUD();
  }

  public changeQuickFellSpecies(species: SpeciesId): void {
    if (!this.currentContract?.isQuickFell) return;
    this.quickFellSpeciesPickerOpen = false;
    this.startQuickFell({ species });
  }

  /** Play the recorded fall after the Quick Fell card or the job debrief. */
  public watchQuickFellAgain(): void {
    this.watchRecordedFalls();
  }

  public watchRecordedFalls(): void {
    if (this.fallRecordings.length === 0 || this.recordedPlayback || this.liveFallRecord) return;
    if (this.screen !== 'playing' && this.screen !== 'debrief') return;
    this.audio.init();
    this.audio.playClick();
    this.quickFellAfterFall = false;
    this.quickFellSpeciesPickerOpen = false;
    this.recordedPlayback = {
      recordings: this.fallRecordings,
      index: 0,
      clock: 0,
      holdLeft: 0,
      impactFired: false,
      returnScreen: this.screen,
      restore: this.trees.map((tree) => captureTreeSnapshot(tree)),
    };
    if (this.screen === 'debrief') this.screen = 'playing';
    this.particles.setLooseTimberFrozen(true);
    this.particles.clearTransientFx();
    this.beginRecordedFallPlayback(0);
  }

  private clearFallRecordings(): void {
    this.liveFallRecord = null;
    this.fallRecordings = [];
    if (this.recordedPlayback) {
      this.recordedPlayback = null;
      this.particles.setLooseTimberFrozen(false);
    }
    this.clearLandingMarkers();
  }

  private preparePlayWorld(): void {
    void import('../graphics/PropModelLoader').then(({ initPropModelLoader }) => {
      initPropModelLoader(this.renderer);
    });
    this.ensurePostPipeline();
  }

  /** Environment is already up. Each playable tree arrives on its own frame, starting with the intro subject. */
  private queueContractTrees(contract: ContractSpec): void {
    const specs = contract.trees;
    const token = this.spawnToken;
    this.pendingTreeCount = specs.length;
    const spawnAt = (index: number) => {
      if (token !== this.spawnToken || this.currentContract !== contract) return;
      if (index >= specs.length) {
        this.pendingTreeCount = 0;
        markBoot('canopy:job-end');
        noteJobLoad();
        this.standardShadowKey = '';
        return;
      }
      this.addContractTree(contract, specs[index]);
      this.pendingTreeCount = specs.length - (index + 1);
      if (index === 0) this.armFirstTree();
      requestAnimationFrame(() => spawnAt(index + 1));
    };
    if (specs.length === 0) {
      markBoot('canopy:job-end');
      noteJobLoad();
      return;
    }
    requestAnimationFrame(() => spawnAt(0));
  }

  private addContractTree(contract: ContractSpec, tSpec: ContractSpec['trees'][number]): void {
    if (tSpec.dropZone && !contract.isSandbox) {
      settleDropZoneOffWater(contract.site, tSpec.x, tSpec.z, tSpec.height, tSpec.dropZone);
    }
    const tree = buildTreeRuntime(tSpec, {
      quality: this.graphicsQuality,
      site: contract.site,
      weather: contract.weather,
      windUniforms: this.foliageWindUniforms,
    });
    this.scene.add(tree.rootGroup);
    this.parkFallPathOffTheLanding(tree);
    if (tSpec.dropZone) {
      const ringParams = (tree.selectionRing.geometry as THREE.RingGeometry).parameters;
      tree.dropZoneGroup = this.buildDropZoneVisual(tSpec.dropZone, contract.site, {
        x: tSpec.x,
        z: tSpec.z,
        radius: (ringParams?.outerRadius ?? 1.5) + 0.28,
      });
      markSkipScreenFx(tree.dropZoneGroup, { isOverlay: true });
      this.scene.add(tree.dropZoneGroup);
    }
    this.trees.push(tree);
    this.cascadedShadows?.setupScene(tree.rootGroup);
    this.applyLeafShadowPolicy();
  }

  private armFirstTree(): void {
    const firstTree = this.trees[0] ?? null;
    this.activeTreeId = firstTree ? firstTree.spec.id : null;
    if (!firstTree) return;
    if (requiresHazardPrune(firstTree.spec.task)) {
      this.activeTool = 'prune';
    } else {
      this.activeTool = 'fell';
    }
    if (this.skipContractIntro) {
      this.skipContractIntro = false;
      this.focusCameraForCurrentState(true);
    } else if (this.currentContract && this.isCreekAlderOpening(this.currentContract)) {
      this.playCreekAlderArrival();
    } else {
      this.playContractIntro();
    }
    this.emitHUD();
  }

  public startNextContract(): void {
    if (!this.currentContract) return;
    const next = findNextUnlockedJob(
      this.completedContracts,
      this.playerLevel,
      this.currentContract.isSandbox ? undefined : this.currentContract.id
    );
    if (next) {
      this.startContract(next);
    } else {
      this.openScreen('contracts');
    }
  }

  /**
   * Put the current job back to its opening setup without rebuilding the site.
   * Try Again, Restart, and Same Tree all land here.
   */
  private restoreCurrentContractSetup(): void {
    const contract = this.currentContract;
    if (!contract) return;
    if (!this.env || this.screen === 'title') {
      this.startContract(contract, { skipIntro: true, silentStart: true });
      return;
    }

    this.audio.init();
    this.audio.playClick();
    this.stopGameplayFrameSamples();
    this.releaseCurrentTrees();

    this.skipContractIntro = true;
    this.silentContractStart = true;
    this.screen = 'playing';
    this.contractFinished = false;
    this.jobFailed = false;
    this.failureDelay = 0;
    this.completionDelay = 0;
    this.audio.clearImpactSilence();
    this.debriefData = undefined;
    this.quickFellAfterFall = false;
    this.quickFellSpeciesPickerOpen = false;
    this.clearFallRecordings();
    this.cameraCtrl.setAutoRotate(0);
    this.cameraCtrl.setGroundHeight((x, z) => getTerrainHeight(x, z, contract.site));

    markBoot('canopy:job-start');
    for (const spec of contract.trees) {
      this.addContractTree(contract, spec);
    }
    this.pendingTreeCount = 0;
    markBoot('canopy:job-end');
    noteJobLoad();
    this.standardShadowKey = '';
    this.armFirstTree();
    if (this.trees.length === 0) this.emitHUD();
  }

  public replayContract(): void {
    if (this.currentContract) {
      this.stopGameplayFrameSamples();
      this.restoreCurrentContractSetup();
      // Trees are already standing. Sample the frames that follow Try Again.
      if (this.measureFrames) beginFrameSample('retry');
    }
  }

  public setTool(tool: ToolId): void {
    if (!this.currentContract || this.jobFailed) return;
    if (!this.currentContract.unlockedTools.includes(tool)) return;
    this.audio.init();
    this.audio.playClick();
    this.activeTool = tool;
    this.cuttingBranch = null;
    this.cuttingBuck = null;
    this.cuttingTrunkStage = 'none';
    this.audio.setSawActive('none');
    this.focusCameraForCurrentState(false);
    this.emitHUD();
  }

  public selectTree(treeId: string, silent = false): void {
    if (this.jobFailed) return;
    const found = this.trees.find((t) => t.spec.id === treeId);
    if (!found) return;
    if (!silent) this.audio.playClick();
    this.activeTreeId = treeId;

    // Auto-select smart tool for newly clicked tree
    if (found.stage === 'fallen' && this.treeRequiresBuck(found)) {
      this.activeTool = 'buck';
    } else if (requiresHazardPrune(found.spec.task)) {
      this.activeTool = 'prune';
    } else if (found.stage === 'hinge_ready' && this.currentContract?.unlockedTools.includes('wedge')) {
      this.activeTool = 'wedge';
    } else if (this.currentContract?.unlockedTools.includes('fell') && found.stage !== 'fallen' && found.stage !== 'bucked') {
      this.activeTool = 'fell';
    }

    this.focusCameraForCurrentState(false);
    this.emitHUD();
  }

  private focusNextIncompleteTree(excludeId?: string): void {
    if (this.contractFinished) return;
    const next = this.trees.find((t) => !t.completed && t.spec.id !== excludeId);
    if (next) {
      this.selectTree(next.spec.id, true);
    }
  }

  /** Stay on a finished tree, then carry the camera to whatever is left. */
  private lingerOnFinishedTree(treeId: string): void {
    if (this.contractFinished || this.jobFailed) return;
    if (this.fallReplay || this.pendingFallReplay || this.recordedPlayback) return;
    const hasNext = this.trees.some((t) => !t.completed && t.spec.id !== treeId);
    if (!hasNext) return;
    this.holdCutViewThen(() => this.focusNextIncompleteTree(treeId), CUT_LINGER_SECONDS);
  }

  public resetAim(): void {
    const tree = this.getActiveTree();
    if (!tree || tree.stage !== 'aimed') return;
    tree.stage = 'standing';
    this.audio.playClick();
    this.focusCameraForCurrentState(false);
    this.emitHUD();
  }

  public orbitCameraStep(dir: -1 | 1): void {
    this.cameraCtrl.orbitStep(dir * 0.52);
  }

  public toggleMute(): void {
    this.audio.init();
    this.audio.toggleMute();
    this.emitHUD();
  }

  public setGameplayPaused(paused: boolean): void {
    if (this.gameplayPaused === paused) return;
    this.gameplayPaused = paused;
    if (paused) {
      this.audio.setSawActive('none');
    }
    this.cameraCtrl.setKeyboardEnabled(this.screen === 'playing' && !paused);
  }

  public resetPlayerProgress(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    this.completedContracts = {};
    this.totalEarnings = 0;
    this.playerLevel = 1;
    this.encounteredSpecies = [...ALWAYS_UNLOCKED_SPECIES];
    this.encounteredSites = [...ALWAYS_UNLOCKED_SITES];
    this.currentContract = null;
    this.contractFinished = false;
    this.jobFailed = false;
    this.failureDelay = 0;
    this.debriefData = undefined;
    this.quickFellAfterFall = false;
    this.quickFellSpeciesPickerOpen = false;
    this.clearFallRecordings();
    this.clearCurrentScene();
    this.loadDioramaScene();
    this.openScreen('title');
  }

  private getActiveTree(): TreeRuntime | null {
    if (!this.activeTreeId) return this.trees[0] ?? null;
    return this.trees.find((t) => t.spec.id === this.activeTreeId) ?? this.trees[0] ?? null;
  }

  /**
   * Horizontal gap between the camera→target ground segment and an AABB footprint.
   * Returns 0 when the sight line passes through the footprint, plus the segment
   * parameter (0 at the camera, 1 at the target) of the closest approach.
   */
  private sightlineFootprintGap(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number
  ): { gap: number; t: number } {
    const dx = bx - ax;
    const dz = bz - az;
    let t0 = 0;
    let t1 = 1;
    let hits = true;
    const clip = (p: number, q: number) => {
      if (!hits) return;
      if (Math.abs(p) < 1e-8) {
        if (q < 0) hits = false;
        return;
      }
      const t = q / p;
      if (p < 0) {
        if (t > t1) hits = false;
        else if (t > t0) t0 = t;
      } else if (t < t0) hits = false;
      else if (t < t1) t1 = t;
    };
    clip(-dx, ax - minX);
    clip(dx, maxX - ax);
    clip(-dz, az - minZ);
    clip(dz, maxZ - az);
    if (hits && t0 <= t1) return { gap: 0, t: t0 };

    const segDist = (
      cx: number,
      cz: number,
      ex: number,
      ez: number
    ): { dist: number; t: number } => {
      const abx = dx;
      const abz = dz;
      const cdx = ex - cx;
      const cdz = ez - cz;
      const acx = ax - cx;
      const acz = az - cz;
      const a = abx * abx + abz * abz;
      const b = abx * cdx + abz * cdz;
      const c = cdx * cdx + cdz * cdz;
      const d = abx * acx + abz * acz;
      const e = cdx * acx + cdz * acz;
      const denom = a * c - b * b;
      let t = denom > 1e-8 ? (b * e - c * d) / denom : 0;
      t = Math.min(1, Math.max(0, t));
      let s = c > 1e-8 ? (b * t + e) / c : 0;
      if (s < 0 || s > 1) {
        s = Math.min(1, Math.max(0, s));
        t = a > 1e-8 ? (b * s - d) / a : 0;
        t = Math.min(1, Math.max(0, t));
      }
      const px = ax + abx * t;
      const pz = az + abz * t;
      const qx = cx + cdx * s;
      const qz = cz + cdz * s;
      return { dist: Math.hypot(px - qx, pz - qz), t };
    };

    let bestGap = Infinity;
    let bestT = 0;
    const edges: Array<[number, number, number, number]> = [
      [minX, minZ, maxX, minZ],
      [maxX, minZ, maxX, maxZ],
      [maxX, maxZ, minX, maxZ],
      [minX, maxZ, minX, minZ],
    ];
    for (const [cx, cz, ex, ez] of edges) {
      const hit = segDist(cx, cz, ex, ez);
      if (hit.dist < bestGap) {
        bestGap = hit.dist;
        bestT = hit.t;
      }
    }
    return { gap: bestGap, t: bestT };
  }

  /**
   * World AABB of a playable crown. The local box is captured once per height/stage
   * and then transformed by trunkPivot, instead of walking every limb mesh each frame.
   */
  private syncTreeOcclusionBox(tree: TreeRuntime): THREE.Box3 {
    let entry = this.treeOcclusionBounds.get(tree);
    if (!entry || entry.height !== tree.currentHeight || entry.stage !== tree.stage) {
      tree.trunkPivot.updateWorldMatrix(true, true);
      const worldNow = new THREE.Box3().setFromObject(tree.trunkPivot);
      this._boundsInv.copy(tree.trunkPivot.matrixWorld).invert();
      const local = worldNow.clone().applyMatrix4(this._boundsInv);
      entry = { local, world: new THREE.Box3(), height: tree.currentHeight, stage: tree.stage };
      this.treeOcclusionBounds.set(tree, entry);
    } else {
      tree.trunkPivot.updateWorldMatrix(true, false);
    }
    entry.world.copy(entry.local).applyMatrix4(tree.trunkPivot.matrixWorld);
    return entry.world;
  }

  /**
   * Standard fits the 2048 map to the active tree, its drop zone, and nearby
   * hazards, and opens that box up for the whole fall. High reuses that fit on
   * the 4096 map, expanded to the camera target and nearby yard, and refreshes
   * at 12 Hz so the followed frustum stays locked to the shadow update.
   */
  private refreshShadows(dt: number): void {
    const sun = this.env?.sunLight;
    if (!sun) return;
    if (sun !== this.shadowLight) {
      this.shadowLight = sun;
      sun.shadow.autoUpdate = false;
      sun.shadow.needsUpdate = true;
      this.shadowRefreshAccum = 0;
      this.standardShadowKey = '';
    }
    if (this.graphicsQuality === 'standard' && this.screen === 'playing') {
      this.updateStandardShadowFit(sun);
    }
    const falling = this.trees.some((tree) => tree.stage === 'falling');
    if (this.cascadedShadows?.enabled) {
      this.cascadedShadows.setupScene(this.scene);
      this.cascadedShadows.update(dt, falling);
      return;
    }
    for (const tree of this.trees) {
      if (tree.stage === 'falling') {
        if (this.graphicsQuality === 'high') this.fitHighShadow(sun);
        sun.shadow.needsUpdate = true;
        return;
      }
    }
    this.shadowRefreshAccum += dt;
    if (this.shadowRefreshAccum >= 1 / 12) {
      this.shadowRefreshAccum = 0;
      if (this.graphicsQuality === 'high') this.fitHighShadow(sun);
      sun.shadow.needsUpdate = true;
    }
  }

  private applyLeafShadowPolicy(): void {
    const cast = this.graphicsQuality === 'high';
    const csm = this.cascadedShadows?.enabled === true;
    for (const tree of this.trees) {
      tree.rootGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || mesh.userData?.leafShadowCard !== true) return;
        mesh.castShadow = cast;
        mesh.layers.set(csm ? LEAF_SHADOW_LAYER : 0);
      });
    }
  }

  private syncCascadedShadows(): void {
    const playHigh = this.graphicsQuality === 'high' && this.screen === 'playing' && !!this.env;
    if (!playHigh || !this.env) {
      this.cascadedShadows?.disable();
      this.applyLeafShadowPolicy();
      return;
    }
    if (this.cascadedShadows && !this.cascadedShadows.ownsSun(this.env.sunLight)) {
      this.cascadedShadows.dispose();
      this.cascadedShadows = null;
    }
    if (!this.cascadedShadows) {
      this.cascadedShadows = new CascadedShadowSystem(this.camera, this.scene, this.env.sunLight);
    }
    this.cascadedShadows.setSunDirection(this.env.sunDir);
    this.cascadedShadows.enable();
    this.cascadedShadows.setupScene(this.scene);
    this.applyLeafShadowPolicy();
  }

  private updateStandardShadowFit(sun: THREE.DirectionalLight): void {
    const tree = this.getActiveTree();
    if (!tree) return;
    const falling = tree.stage === 'falling' || tree.stage === 'fallen' || tree.stage === 'bucked';
    const key = [
      tree.spec.id,
      tree.stage,
      Math.round(tree.currentHeight * 10),
      falling ? Math.round(tree.actualFallDirection * 20) : 0,
    ].join('|');
    if (key === this.standardShadowKey) return;
    this.standardShadowKey = key;
    this.fitStandardShadow(sun, tree, falling);
    sun.shadow.needsUpdate = true;
  }

  private fitStandardShadow(sun: THREE.DirectionalLight, tree: TreeRuntime, falling: boolean): void {
    const points = this.shadowFitPoints;
    let n = 0;
    const push = (x: number, y: number, z: number) => {
      if (n >= points.length) return;
      points[n].set(x, y, z);
      n++;
    };

    const worldBox = this.syncTreeOcclusionBox(tree);
    if (!worldBox.isEmpty()) {
      const { min, max } = worldBox;
      push(min.x, min.y, min.z);
      push(min.x, min.y, max.z);
      push(min.x, max.y, min.z);
      push(min.x, max.y, max.z);
      push(max.x, min.y, min.z);
      push(max.x, min.y, max.z);
      push(max.x, max.y, min.z);
      push(max.x, max.y, max.z);
    } else {
      const y = getTerrainHeight(tree.spec.x, tree.spec.z, this.currentContract?.site ?? 'coastal_homestead');
      push(tree.spec.x, y, tree.spec.z);
      push(tree.spec.x, y + tree.currentHeight, tree.spec.z);
    }

    if (falling) {
      const dir = tree.actualFallDirection;
      const reach = tree.currentHeight;
      const side = Math.max(4, reach * (tree.speciesSpec.category === 'conifer' ? 0.22 : 0.4));
      const tipX = tree.spec.x + Math.cos(dir) * reach;
      const tipZ = tree.spec.z + Math.sin(dir) * reach;
      const px = -Math.sin(dir);
      const pz = Math.cos(dir);
      const y = getTerrainHeight(tipX, tipZ, this.currentContract?.site ?? 'coastal_homestead');
      push(tipX, y + 1.5, tipZ);
      push(tipX + px * side, y + reach * 0.35, tipZ + pz * side);
      push(tipX - px * side, y + 2, tipZ - pz * side);
    }

    const zone = tree.spec.dropZone;
    if (zone) {
      const cos = Math.cos(zone.angle);
      const sin = Math.sin(zone.angle);
      const px = -sin;
      const pz = cos;
      const y = getTerrainHeight(zone.x, zone.z, this.currentContract?.site ?? 'coastal_homestead');
      for (const su of [-0.5, 0.5]) {
        for (const sv of [-0.5, 0.5]) {
          push(
            zone.x + cos * su * zone.length + px * sv * zone.width,
            y + 2,
            zone.z + sin * su * zone.length + pz * sv * zone.width
          );
        }
      }
    }

    const reach = tree.currentHeight + 8;
    const reachSq = reach * reach;
    for (const hazard of this.currentContract?.hazards ?? []) {
      const dx = hazard.x - tree.spec.x;
      const dz = hazard.z - tree.spec.z;
      const nearZone = zone
        ? Math.hypot(hazard.x - zone.x, hazard.z - zone.z) < Math.max(hazard.radius, 8) + 10
        : false;
      if (dx * dx + dz * dz > reachSq && !nearZone) continue;
      const y = getTerrainHeight(hazard.x, hazard.z, this.currentContract?.site ?? 'coastal_homestead');
      const hx = Math.max(hazard.radius, (hazard.width ?? 0) * 0.5);
      const hz = Math.max(hazard.radius, (hazard.depth ?? 0) * 0.5);
      push(hazard.x - hx, y + 4, hazard.z - hz);
      push(hazard.x + hx, y + 6, hazard.z + hz);
    }

    if (n === 0) return;
    this.shadowFitCenter.set(0, 0, 0);
    for (let i = 0; i < n; i++) this.shadowFitCenter.add(points[i]);
    this.shadowFitCenter.multiplyScalar(1 / n);

    const sunDir = this.env?.sunDir;
    if (!sunDir) return;
    sun.position.copy(sunDir).multiplyScalar(72).add(this.shadowFitCenter);
    sun.target.position.copy(this.shadowFitCenter);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();

    const cam = sun.shadow.camera as THREE.OrthographicCamera;
    cam.position.copy(sun.position);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.shadowFitCenter);
    cam.updateMatrixWorld();
    this.shadowFitInv.copy(cam.matrixWorld).invert();

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minDist = Infinity;
    let maxDist = -Infinity;
    for (let i = 0; i < n; i++) {
      this.shadowFitLocal.copy(points[i]).applyMatrix4(this.shadowFitInv);
      minX = Math.min(minX, this.shadowFitLocal.x);
      maxX = Math.max(maxX, this.shadowFitLocal.x);
      minY = Math.min(minY, this.shadowFitLocal.y);
      maxY = Math.max(maxY, this.shadowFitLocal.y);
      const dist = -this.shadowFitLocal.z;
      minDist = Math.min(minDist, dist);
      maxDist = Math.max(maxDist, dist);
    }
    const pad = 3.5;
    cam.left = minX - pad;
    cam.right = maxX + pad;
    cam.bottom = minY - pad;
    cam.top = maxY + pad;
    cam.near = Math.max(1, minDist - 12);
    cam.far = maxDist + 24;
    cam.updateProjectionMatrix();
  }

  /**
   * High keeps the 4096 map and the Standard fit, then grows the box to the
   * camera target and the nearby yard. Texel snapping holds the shade still
   * while the orbit camera moves between 12 Hz updates.
   */
  private fitHighShadow(sun: THREE.DirectionalLight): void {
    const tree = this.getActiveTree();
    const falling = !!tree && (tree.stage === 'falling' || tree.stage === 'fallen' || tree.stage === 'bucked');
    const n = this.collectShadowFitPoints(tree, falling, true);
    if (n === 0) return;
    this.projectShadowFit(sun, n, 4.5, true);
  }

  private collectShadowFitPoints(tree: TreeRuntime | null, falling: boolean, includeYard: boolean): number {
    const points = this.shadowFitPoints;
    let n = 0;
    const push = (x: number, y: number, z: number) => {
      if (n >= points.length) return;
      points[n].set(x, y, z);
      n++;
    };
    const site = this.currentContract?.site ?? 'coastal_homestead';

    if (tree) {
      const worldBox = this.syncTreeOcclusionBox(tree);
      if (!worldBox.isEmpty()) {
        const { min, max } = worldBox;
        push(min.x, min.y, min.z);
        push(min.x, min.y, max.z);
        push(min.x, max.y, min.z);
        push(min.x, max.y, max.z);
        push(max.x, min.y, min.z);
        push(max.x, min.y, max.z);
        push(max.x, max.y, min.z);
        push(max.x, max.y, max.z);
      } else {
        const y = getTerrainHeight(tree.spec.x, tree.spec.z, site);
        push(tree.spec.x, y, tree.spec.z);
        push(tree.spec.x, y + tree.currentHeight, tree.spec.z);
      }

      if (falling) {
        const dir = tree.actualFallDirection;
        const reach = tree.currentHeight;
        const side = Math.max(4, reach * (tree.speciesSpec.category === 'conifer' ? 0.22 : 0.4));
        const tipX = tree.spec.x + Math.cos(dir) * reach;
        const tipZ = tree.spec.z + Math.sin(dir) * reach;
        const px = -Math.sin(dir);
        const pz = Math.cos(dir);
        const y = getTerrainHeight(tipX, tipZ, site);
        push(tipX, y + 1.5, tipZ);
        push(tipX + px * side, y + reach * 0.35, tipZ + pz * side);
        push(tipX - px * side, y + 2, tipZ - pz * side);
      }

      const zone = tree.spec.dropZone;
      if (zone) {
        const cos = Math.cos(zone.angle);
        const sin = Math.sin(zone.angle);
        const px = -sin;
        const pz = cos;
        const y = getTerrainHeight(zone.x, zone.z, site);
        for (const su of [-0.5, 0.5]) {
          for (const sv of [-0.5, 0.5]) {
            push(
              zone.x + cos * su * zone.length + px * sv * zone.width,
              y + 2,
              zone.z + sin * su * zone.length + pz * sv * zone.width
            );
          }
        }
      }

      const reach = tree.currentHeight + 8;
      const reachSq = reach * reach;
      for (const hazard of this.currentContract?.hazards ?? []) {
        const dx = hazard.x - tree.spec.x;
        const dz = hazard.z - tree.spec.z;
        const nearZone = zone
          ? Math.hypot(hazard.x - zone.x, hazard.z - zone.z) < Math.max(hazard.radius, 8) + 10
          : false;
        if (dx * dx + dz * dz > reachSq && !nearZone) continue;
        const y = getTerrainHeight(hazard.x, hazard.z, site);
        const hx = Math.max(hazard.radius, (hazard.width ?? 0) * 0.5);
        const hz = Math.max(hazard.radius, (hazard.depth ?? 0) * 0.5);
        push(hazard.x - hx, y + 4, hazard.z - hz);
        push(hazard.x + hx, y + 6, hazard.z + hz);
      }
    }

    if (includeYard) {
      const target = this.cameraCtrl.getTarget();
      const yard = 18;
      const y = getTerrainHeight(target.x, target.z, site);
      push(target.x, target.y, target.z);
      push(target.x, y, target.z);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x = target.x + sx * yard;
          const z = target.z + sz * yard;
          const gy = getTerrainHeight(x, z, site);
          push(x, gy, z);
          push(x, gy + 8, z);
        }
      }
      for (const other of this.trees) {
        if (tree && other.spec.id === tree.spec.id) continue;
        const dx = other.spec.x - target.x;
        const dz = other.spec.z - target.z;
        if (dx * dx + dz * dz > 32 * 32) continue;
        const gy = getTerrainHeight(other.spec.x, other.spec.z, site);
        push(other.spec.x, gy, other.spec.z);
        push(other.spec.x, gy + Math.min(other.currentHeight, 18), other.spec.z);
      }
      for (const hazard of this.currentContract?.hazards ?? []) {
        const dx = hazard.x - target.x;
        const dz = hazard.z - target.z;
        if (dx * dx + dz * dz > 28 * 28) continue;
        const gy = getTerrainHeight(hazard.x, hazard.z, site);
        const hx = Math.max(hazard.radius, (hazard.width ?? 0) * 0.5);
        const hz = Math.max(hazard.radius, (hazard.depth ?? 0) * 0.5);
        push(hazard.x - hx, gy + 4, hazard.z - hz);
        push(hazard.x + hx, gy + 6, hazard.z + hz);
      }
    }

    return n;
  }

  private projectShadowFit(
    sun: THREE.DirectionalLight,
    n: number,
    pad: number,
    snapTexels: boolean
  ): void {
    const points = this.shadowFitPoints;
    this.shadowFitCenter.set(0, 0, 0);
    for (let i = 0; i < n; i++) this.shadowFitCenter.add(points[i]);
    this.shadowFitCenter.multiplyScalar(1 / n);

    const sunDir = this.env?.sunDir;
    if (!sunDir) return;
    sun.position.copy(sunDir).multiplyScalar(72).add(this.shadowFitCenter);
    sun.target.position.copy(this.shadowFitCenter);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();

    const cam = sun.shadow.camera as THREE.OrthographicCamera;
    cam.position.copy(sun.position);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.shadowFitCenter);
    cam.updateMatrixWorld();
    this.shadowFitInv.copy(cam.matrixWorld).invert();

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minDist = Infinity;
    let maxDist = -Infinity;
    for (let i = 0; i < n; i++) {
      this.shadowFitLocal.copy(points[i]).applyMatrix4(this.shadowFitInv);
      minX = Math.min(minX, this.shadowFitLocal.x);
      maxX = Math.max(maxX, this.shadowFitLocal.x);
      minY = Math.min(minY, this.shadowFitLocal.y);
      maxY = Math.max(maxY, this.shadowFitLocal.y);
      const dist = -this.shadowFitLocal.z;
      minDist = Math.min(minDist, dist);
      maxDist = Math.max(maxDist, dist);
    }
    cam.left = minX - pad;
    cam.right = maxX + pad;
    cam.bottom = minY - pad;
    cam.top = maxY + pad;
    cam.near = Math.max(1, minDist - 12);
    cam.far = maxDist + 24;

    if (snapTexels) {
      const mapSize = Math.max(1, sun.shadow.mapSize.x);
      const width = Math.max(1e-3, cam.right - cam.left);
      const height = Math.max(1e-3, cam.top - cam.bottom);
      const texelX = width / mapSize;
      const texelY = height / mapSize;
      this.shadowFitLocal.copy(this.shadowFitCenter).applyMatrix4(this.shadowFitInv);
      const snappedX = Math.round(this.shadowFitLocal.x / texelX) * texelX;
      const snappedY = Math.round(this.shadowFitLocal.y / texelY) * texelY;
      const dx = snappedX - this.shadowFitLocal.x;
      const dy = snappedY - this.shadowFitLocal.y;
      cam.left += dx;
      cam.right += dx;
      cam.bottom += dy;
      cam.top += dy;
      cam.left = Math.round(cam.left / texelX) * texelX;
      cam.bottom = Math.round(cam.bottom / texelY) * texelY;
      cam.right = cam.left + Math.ceil(width / texelX) * texelX;
      cam.top = cam.bottom + Math.ceil(height / texelY) * texelY;
    }

    cam.updateProjectionMatrix();
  }

  /**
   * Softly fade non-active playable trees that sit between the camera and the
   * current subject / action focus, so the working tree stays readable.
   * Fallen / bucked trees use a slightly wider footprint test (no strict height gate)
   * so a downed crown lying across the view still dissolves.
   */
  private updatePlayableTreeOcclusion(
    cameraPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    dt: number
  ): void {
    const activeId = this.getActiveTree()?.spec.id ?? null;
    const dx = targetPos.x - cameraPos.x;
    const dy = targetPos.y - cameraPos.y;
    const dz = targetPos.z - cameraPos.z;
    const horizLenSq = dx * dx + dz * dz;
    const lerpRate = Math.min(1, 8.5 * dt);
    const playing = this.screen === 'playing';

    for (const tree of this.trees) {
      let targetFade = 1;
      const isDowned =
        tree.stage === 'fallen' || tree.stage === 'bucked' || tree.stage === 'falling';
      const minFade = isDowned ? 0.08 : 0.14;

      if (playing && activeId && tree.spec.id !== activeId) {
        const worldBox = this.syncTreeOcclusionBox(tree);
        this._occBox.copy(worldBox);
        if (!this._occBox.isEmpty()) {
          this._occBox.getCenter(this._occCenter);
          this._occBox.getSize(this._occSize);
          const rMax = Math.max(this._occSize.x, this._occSize.z) * 0.55;
          const yMin = this._occBox.min.y - 1.5;
          const yMax = this._occBox.max.y + (isDowned ? 6.0 : 2.0);

          // Near-camera dissolve (lens inside / beside another tree's crown or downed canopy)
          const camHoriz = Math.hypot(this._occCenter.x - cameraPos.x, this._occCenter.z - cameraPos.z);
          const nearPad = isDowned ? rMax + 7.5 : rMax + 5.8;
          if (camHoriz < nearPad && cameraPos.y >= yMin && cameraPos.y <= yMax + (isDowned ? 8 : 2)) {
            const nearFactor = THREE.MathUtils.clamp(
              (camHoriz - (rMax * (isDowned ? 0.35 : 0.65) + 1.2)) / (isDowned ? 5.5 : 4.2),
              minFade,
              1
            );
            targetFade = Math.min(targetFade, nearFactor);
          }

          // Also fade when the camera is simply close to any part of a downed canopy AABB
          if (isDowned && this._occBox.distanceToPoint(cameraPos) < 6.5) {
            const d = this._occBox.distanceToPoint(cameraPos);
            targetFade = Math.min(
              targetFade,
              THREE.MathUtils.clamp(d / 6.5, minFade, 1)
            );
          }

          // Fade only when this tree stands between the camera and the subject and
          // the sight line crosses its footprint. A spreading crown's box can reach
          // past a neighbor; that background tree is not blocking the work.
          if (horizLenSq > 0.001) {
            const along =
              ((this._occCenter.x - cameraPos.x) * dx + (this._occCenter.z - cameraPos.z) * dz) /
              horizLenSq;
            const standsInFront = isDowned || (along > 0.04 && along < 0.9);
            if (standsInFront) {
              const { gap, t } = this.sightlineFootprintGap(
                cameraPos.x,
                cameraPos.z,
                targetPos.x,
                targetPos.z,
                this._occBox.min.x,
                this._occBox.max.x,
                this._occBox.min.z,
                this._occBox.max.z
              );
              const py = cameraPos.y + dy * t;
              const heightOk = isDowned || (py >= yMin && py <= yMax);
              if (heightOk) {
                const softBand = isDowned ? 2.4 : 1.05;
                if (gap < softBand) {
                  const sightFactor = THREE.MathUtils.clamp(gap / softBand, minFade, 1);
                  targetFade = Math.min(targetFade, sightFactor);
                }
              }
            }
          }
        }
      }

      const nextFade = tree.occlusionFade + (targetFade - tree.occlusionFade) * lerpRate;
      const snapped =
        Math.abs(nextFade - targetFade) < 0.004 ? targetFade : nextFade;
      if (Math.abs(snapped - tree.occlusionFade) < 0.001) continue;
      tree.occlusionFade = snapped;

      this.applyOcclusionMaterials(tree.occlusionMaterials, snapped);
    }
  }

  /**
   * Fade buildings / hazards between the camera and the working tree (same corridor test as trees).
   */
  private updateSceneStructureOcclusion(
    cameraPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    dt: number
  ): void {
    const occluders = this.env?.sceneOccluders;
    if (!occluders?.length || this.screen !== 'playing' || !this.getActiveTree()) return;

    const dx = targetPos.x - cameraPos.x;
    const dy = targetPos.y - cameraPos.y;
    const dz = targetPos.z - cameraPos.z;
    const horizLenSq = dx * dx + dz * dz;
    const invHorizLenSq = horizLenSq > 0.001 ? 1 / horizLenSq : 0;
    const lerpRate = Math.min(1, 8.5 * dt);
    const minFade = 0.1;

    for (const occ of occluders) {
      let targetFade = 1;
      if (!occ.worldBox) {
        occ.rootGroup.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(occ.rootGroup);
        if (box.isEmpty()) continue;
        occ.worldBox = box;
      }
      this._occBox.copy(occ.worldBox);
      if (this._occBox.isEmpty()) continue;

      this._occBox.getCenter(this._occCenter);
      this._occBox.getSize(this._occSize);
      const rMax = Math.max(this._occSize.x, this._occSize.z) * 0.58;
      const yMin = this._occBox.min.y - 1.2;
      const yMax = this._occBox.max.y + 2.5;

      const camHoriz = Math.hypot(this._occCenter.x - cameraPos.x, this._occCenter.z - cameraPos.z);
      const nearPad = rMax + 6.5;
      if (camHoriz < nearPad + 2.5 && cameraPos.y >= yMin - 1 && cameraPos.y <= yMax + 3) {
        const nearFactor = THREE.MathUtils.clamp((camHoriz - (rMax * 0.4 + 1.0)) / 5.0, minFade, 1);
        targetFade = Math.min(targetFade, nearFactor);
      }

      if (this._occBox.distanceToPoint(cameraPos) < 7.5) {
        const d = this._occBox.distanceToPoint(cameraPos);
        targetFade = Math.min(targetFade, THREE.MathUtils.clamp(d / 7.5, minFade, 1));
      }

      if (invHorizLenSq > 0) {
        const uRaw =
          ((this._occCenter.x - cameraPos.x) * dx + (this._occCenter.z - cameraPos.z) * dz) * invHorizLenSq;
        if (uRaw > -0.18 && uRaw < 1.02) {
          const u = THREE.MathUtils.clamp(uRaw, 0, 1);
          const px = cameraPos.x + dx * u;
          const py = cameraPos.y + dy * u;
          const pz = cameraPos.z + dz * u;

          if (py >= yMin && py <= yMax + 1.5) {
            const perpDist = Math.hypot(this._occCenter.x - px, this._occCenter.z - pz);
            const clearRadius = rMax * 0.9 + 2.0 + (1 - u) * 3.2;
            const softBand = 5.0;
            if (perpDist < clearRadius + softBand) {
              const sightFactor = THREE.MathUtils.clamp(
                (perpDist - clearRadius) / softBand,
                minFade,
                1
              );
              targetFade = Math.min(targetFade, sightFactor);
            }
          }
        }
      }

      const nextFade = occ.occlusionFade + (targetFade - occ.occlusionFade) * lerpRate;
      const snapped = Math.abs(nextFade - targetFade) < 0.004 ? targetFade : nextFade;
      if (Math.abs(snapped - occ.occlusionFade) < 0.001) continue;
      occ.occlusionFade = snapped;
      this.applyOcclusionMaterials(occ.occlusionMaterials, snapped);
    }
  }

  private applyOcclusionMaterials(
    occlusionMaterials: Array<{ mat: THREE.Material; baseOpacity: number }>,
    snapped: number
  ): void {
    for (const entry of occlusionMaterials) {
      if (snapped >= 0.995) {
        const nextTransparent = entry.baseOpacity < 0.999;
        entry.mat.opacity = entry.baseOpacity;
        entry.mat.depthWrite = true;
        if (entry.mat.transparent !== nextTransparent) {
          entry.mat.transparent = nextTransparent;
          entry.mat.needsUpdate = true;
        }
      } else {
        entry.mat.opacity = entry.baseOpacity * snapped;
        entry.mat.depthWrite = snapped > 0.72;
        if (!entry.mat.transparent) {
          entry.mat.transparent = true;
          entry.mat.needsUpdate = true;
        }
      }
    }
  }

  private getNextStandingTopCut(tree: TreeRuntime): StandingTopCutData | null {
    if (tree.stage !== 'standing' && tree.stage !== 'aimed') return null;
    for (const cut of tree.standingTopCuts) {
      if (!cut.cutDone) return cut;
    }
    return null;
  }

  private findStandingTopCutUnderRay(maxRayDist = 2.6): { tree: TreeRuntime; cut: StandingTopCutData } | null {
    const targets: THREE.Object3D[] = [];
    const candidates: Array<{ tree: TreeRuntime; cut: StandingTopCutData }> = [];
    for (const t of this.trees) {
      const nextCut = this.getNextStandingTopCut(t);
      if (nextCut) {
        targets.push(nextCut.colliderMesh, nextCut.ringMesh);
        candidates.push({ tree: t, cut: nextCut });
      }
    }
    if (candidates.length === 0) return null;

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length > 0) {
      const { treeId, topCutId } = hits[0].object.userData;
      const match = candidates.find(
        (c) => c.tree.spec.id === treeId && c.cut.id === topCutId
      );
      if (match) return match;
    }

    // Forgiving proximity snap to the glowing golden ring from wide bird's-eye camera angles
    let best: { tree: TreeRuntime; cut: StandingTopCutData } | null = null;
    let bestDist = maxRayDist;
    const wp = new THREE.Vector3();
    for (const cand of candidates) {
      cand.cut.ringMesh.getWorldPosition(wp);
      const d = this.raycaster.ray.distanceToPoint(wp);
      if (d < bestDist) {
        bestDist = d;
        best = cand;
      }
    }
    return best;
  }

  private scoreAzimuthObstruction(
    tree: TreeRuntime,
    az: number,
    distance: number,
    polar: number,
    focusX: number = tree.spec.x,
    focusZ: number = tree.spec.z
  ): number {
    const camHoriz = distance * Math.sin(polar);
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const camX = focusX + dirX * camHoriz;
    const camZ = focusZ + dirZ * camHoriz;
    let penalty = 0;

    // 1. Penalize tall buildings / structures between camera and target
    const hazards = this.currentContract?.hazards ?? [];
    for (const hz of hazards) {
      if (
        hz.type !== 'cabin' &&
        hz.type !== 'aframe' &&
        hz.type !== 'house' &&
        hz.type !== 'barn' &&
        hz.type !== 'shed' &&
        hz.type !== 'greenhouse' &&
        hz.type !== 'gazebo'
      ) {
        continue;
      }
      const rx = hz.x - focusX;
      const rz = hz.z - focusZ;
      const proj = rx * dirX + rz * dirZ;
      const perp = Math.abs(rx * -dirZ + rz * dirX);
      const clearMargin = hz.radius + 2.4;
      const tallWeight =
        hz.type === 'cabin' || hz.type === 'aframe' || hz.type === 'house' || hz.type === 'barn'
          ? 14
          : 6;

      if (proj > 1.0 && proj < camHoriz + hz.radius && perp < clearMargin) {
        penalty += tallWeight * (1 - perp / clearMargin);
      }
      const camDist = Math.hypot(hz.x - camX, hz.z - camZ);
      if (camDist < hz.radius + 3.5) {
        penalty += tallWeight * 0.75 * (1 - camDist / (hz.radius + 3.5));
      }
    }

    // 2. Penalize other standing playable trees between camera and target (or crowding the lens!)
    for (const other of this.trees) {
      if (other.spec.id === tree.spec.id) continue;
      if (other.stage === 'fallen' || other.stage === 'bucked') continue;

      const crownR = Math.max(3.6, other.currentHeight * 0.28);
      const rx = other.spec.x - focusX;
      const rz = other.spec.z - focusZ;
      const proj = rx * dirX + rz * dirZ;
      const perp = Math.abs(rx * -dirZ + rz * dirX);
      const clearMargin = crownR + 2.8;

      if (proj > 0.8 && proj < camHoriz + crownR + 2.0 && perp < clearMargin) {
        penalty += 18 * (1 - perp / clearMargin);
      }
      const camDist = Math.hypot(other.spec.x - camX, other.spec.z - camZ);
      if (camDist < crownR + 4.5) {
        penalty += 14 * (1 - camDist / (crownR + 4.5));
      }
    }

    return penalty;
  }

  private pickClearPruneAzimuth(
    tree: TreeRuntime,
    tagAngle: number,
    distance: number,
    polar: number
  ): number {
    // ~45° oblique 3/4 view keeps branch-tip foliage off to the side so yellow collar ribbons
    // & tags are completely unobstructed and viewed broadside!
    const offsets = [0.78, -0.78, 0.58, -0.58, 1.02, -1.02];
    let bestAz = tagAngle + 0.78;
    let bestScore = Infinity;

    for (let i = 0; i < offsets.length; i++) {
      const off = offsets[i];
      const az = tagAngle + off;
      // Slight preference for the ~0.78 rad (45°) 3/4 angle when clear of trees & buildings
      const penalty =
        Math.abs(Math.abs(off) - 0.78) * 1.2 +
        (i % 2) * 0.02 +
        this.scoreAzimuthObstruction(tree, az, distance, polar);

      if (penalty < bestScore) {
        bestScore = penalty;
        bestAz = az;
      }
    }

    return bestAz;
  }

  private computeFocusPoseForTree(
    tree: TreeRuntime,
    tool: ToolId
  ): { target: THREE.Vector3; distance: number; polar: number; azimuth?: number } | null {
    const tx = tree.spec.x;
    const tz = tree.spec.z;
    const h = tree.currentHeight;

    if (tool === 'prune') {
      const targetBranches = tree.branches.filter((b) => b.isTarget && !b.pruned);
      let sumX = 0;
      let sumZ = 0;
      let sumY = 0;
      for (const b of targetBranches) {
        sumX += b.worldDirection.x;
        sumZ += b.worldDirection.z;
        sumY += b.attachLocalPos.y;
      }

      const distance = Math.max(13.0, Math.min(38, h * 1.24));
      const polar = 1.28;
      const avgTagY = targetBranches.length > 0 ? sumY / targetBranches.length : h * 0.44;
      const focusY = THREE.MathUtils.clamp(
        avgTagY * 0.6 + h * 0.44 * 0.4,
        Math.max(1.8, h * 0.25),
        h * 0.62
      );

      let azimuth: number | undefined;
      if (Math.hypot(sumX, sumZ) > 0.15) {
        azimuth = this.pickClearPruneAzimuth(tree, Math.atan2(sumZ, sumX), distance, polar);
      } else if (tree.spec.hazardBranchAngle !== undefined) {
        azimuth = this.pickClearPruneAzimuth(tree, tree.spec.hazardBranchAngle, distance, polar);
      }

      return {
        target: new THREE.Vector3(tx, focusY, tz),
        distance,
        polar,
        azimuth,
      };
    } else if (tool === 'fell') {
      if (tree.stage === 'standing') {
        // High bird's-eye slanted view so player clearly sees tree + drop zone + hazards!
        const aimAngle = tree.spec.dropZone ? tree.spec.dropZone.angle : tree.aimAngle;
        const fx = tx + Math.cos(aimAngle) * h * 0.22;
        const fz = tz + Math.sin(aimAngle) * h * 0.22;
        const dist = Math.max(24, h * 1.45);
        const polar = 0.96;
        const azA = aimAngle + Math.PI * 0.72;
        const azB = aimAngle - Math.PI * 0.72;
        const bestAz =
          this.scoreAzimuthObstruction(tree, azB, dist, polar, fx, fz) + 0.5 <
          this.scoreAzimuthObstruction(tree, azA, dist, polar, fx, fz)
            ? azB
            : azA;
        return {
          target: new THREE.Vector3(fx, h * 0.3, fz),
          distance: dist,
          polar,
          azimuth: bestAz,
        };
      } else if (tree.stage === 'aimed') {
        // Focus nicely on the face-notch side of the trunk
        return {
          target: new THREE.Vector3(tx, tree.cutHeight + 0.55, tz),
          distance: Math.max(8.5, tree.baseRadius * 16),
          polar: 1.25,
          azimuth: tree.aimAngle + 0.55,
        };
      } else if (tree.stage === 'notched' || tree.stage === 'hinge_ready') {
        // Pivot cleanly to see the back-cut side AND down the drop direction
        return {
          target: new THREE.Vector3(tx, tree.cutHeight + 0.6, tz),
          distance: Math.max(9.2, tree.baseRadius * 17),
          polar: 1.22,
          azimuth: tree.aimAngle + Math.PI - 0.58,
        };
      }
    } else if (tool === 'wedge') {
      return {
        target: new THREE.Vector3(tx, tree.cutHeight + 0.5, tz),
        distance: Math.max(8.5, tree.baseRadius * 15),
        polar: 1.24,
        azimuth: tree.aimAngle + Math.PI - 0.45,
      };
    } else if (tool === 'buck') {
      const topCut = this.getNextStandingTopCut(tree);
      if (topCut) {
        // Frame the active standing top-down ring AND the Prime Landing / shed shadow below!
        const aimAngle = tree.spec.dropZone ? tree.spec.dropZone.angle : tree.aimAngle;
        return {
          target: new THREE.Vector3(
            tx + Math.cos(aimAngle) * h * 0.14,
            Math.max(h * 0.42, tree.cutHeight + topCut.localY * 0.72),
            tz + Math.sin(aimAngle) * h * 0.14
          ),
          distance: Math.max(25, h * 1.32),
          polar: 1.02,
          azimuth: aimAngle + Math.PI * 0.72,
        };
      } else {
        const midDist = h * 0.36;
        return {
          target: new THREE.Vector3(
            tx + Math.cos(tree.actualFallDirection) * midDist,
            1.2,
            tz + Math.sin(tree.actualFallDirection) * midDist
          ),
          distance: Math.max(15, h * 0.85),
          polar: 0.95,
        };
      }
    }

    return null;
  }

  /** Close notch, back cut, and wedge framing. The wide drop-zone aim stays sharp. */
  private trunkCutFocusActive(): boolean {
    if (this.screen !== 'playing' || this.cameraCtrl.isIntroPlaying()) return false;
    const tree = this.getActiveTree();
    if (!tree) return false;
    const atKerf = tree.stage === 'aimed' || tree.stage === 'notched' || tree.stage === 'hinge_ready';
    if (!atKerf) return false;
    return this.activeTool === 'fell' || this.activeTool === 'wedge';
  }

  private updateCutFocus(dt: number): void {
    if (!this.postPipeline || this.graphicsQuality !== 'high') {
      this.cutFocusAmount = 0;
      this.setCutFocusShield(false);
      return;
    }
    if (this.screen !== 'playing') {
      this.cutFocusAmount = 0;
    } else {
      const want = this.trunkCutFocusActive() ? 1 : 0;
      const lambda = want > this.cutFocusAmount ? 2.5 : 4.4;
      this.cutFocusAmount = THREE.MathUtils.damp(this.cutFocusAmount, want, lambda, dt);
    }
    const focusDistance = Math.max(0.4, this.camera.position.distanceTo(this.cameraCtrl.getTarget()));
    this.postPipeline.setCutFocus(this.cutFocusAmount, focusDistance);
    this.setCutFocusShield(this.cutFocusAmount > 0.004);
  }

  /**
   * Park the saw, the cut ring, and the lean arrow on layer 1 so the depth
   * blur cannot smear them, then the cut-focus pass draws them sharp again.
   */
  private setCutFocusShield(on: boolean): void {
    if (this.cutFocusShielded === on) return;
    this.cutFocusShielded = on;
    const layer = on ? 1 : 0;
    const apply = (obj: THREE.Object3D) => {
      obj.layers.set(layer);
    };
    this.sawCursor.group.traverse(apply);
    apply(this.trunkCutHighlight);
    this.leanArrowGroup.traverse(apply);
  }

  private focusCameraForCurrentState(immediate: boolean): void {
    // The felling replay owns the lens from the kerf linger through the landing hold.
    if (this.fallReplay || this.pendingFallReplay || this.recordedPlayback) return;
    this.cutAdmire = null;
    const tree = this.getActiveTree();
    if (!tree) return;

    const pose = this.computeFocusPoseForTree(tree, this.activeTool);
    if (pose) {
      this.cameraCtrl.focusOn(pose.target, pose.distance, pose.polar, pose.azimuth);
    }

    if (immediate) this.cameraCtrl.applyImmediate();
  }

  /**
   * Leave the saw's current framing in place, then run the next camera move.
   * A face notch lingers so the mouth of the cut can be seen; the back cut
   * lingers a little less so the wide timber shot still catches the fall.
   */
  private holdCutViewThen(run: () => void, seconds: number): void {
    this.cutAdmire = { due: this.elapsed + seconds, run };
  }

  private shortestAngleDelta(from: number, to: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  /** Side bearing that keeps the falling stem in profile, preferring the clearer stance. */
  private fallReplaySideAzimuth(tree: TreeRuntime): number {
    const fall = tree.actualFallDirection;
    const sideA = fall + Math.PI * 0.5;
    const sideB = fall - Math.PI * 0.5;
    const current = (this.cameraCtrl.getAzimuthDeg() * Math.PI) / 180;
    const score = (side: number): number => {
      const dist = Math.max(30, tree.currentHeight * 1.7);
      const polar = 1.12;
      const horiz = dist * Math.sin(polar);
      const cx = tree.spec.x + horiz * Math.cos(side);
      const cz = tree.spec.z + horiz * Math.sin(side);
      let nearest = 40;
      for (const other of this.trees) {
        if (other.spec.id === tree.spec.id) continue;
        nearest = Math.min(nearest, Math.hypot(cx - other.spec.x, cz - other.spec.z));
      }
      const turn = Math.abs(this.shortestAngleDelta(current, side));
      return nearest - turn * 3;
    };
    return score(sideA) >= score(sideB) ? sideA : sideB;
  }

  private beginFallReplay(tree: TreeRuntime): void {
    if (tree.stage !== 'falling' && tree.stage !== 'fallen') return;
    this.pendingFallReplay = null;
    this.cutAdmire = null;
    this.fallReplay = {
      treeId: tree.spec.id,
      timeScale: FALL_REPLAY_TIME_SCALE,
      holdLeft: 0,
      sideAzimuth: this.fallReplaySideAzimuth(tree),
    };
    this.cameraCtrl.setInputLocked(true);
    this.applyFallReplayCamera(tree, true);
    this.emitHUD();
  }

  private applyFallReplayCamera(tree: TreeRuntime, immediate: boolean): void {
    const replay = this.fallReplay;
    if (!replay) return;
    const h = tree.currentHeight;
    const fall = tree.actualFallDirection;
    const rest = Math.PI / 2 - 0.02;
    const progress = THREE.MathUtils.clamp(tree.fallAngle / rest, 0, 1);
    const along = THREE.MathUtils.lerp(0.42, 0.55, progress);
    const reach = Math.sin(tree.fallAngle) * h * along;
    const target = new THREE.Vector3(
      tree.spec.x + Math.cos(fall) * reach,
      Math.max(2.4, Math.cos(tree.fallAngle) * h * along * 0.88),
      tree.spec.z + Math.sin(fall) * reach
    );
    // Far enough that the crown stays in front of the lens instead of swallowing it.
    const distance = THREE.MathUtils.lerp(Math.max(30, h * 1.7), Math.max(38, h * 2.05), progress);
    const polar = THREE.MathUtils.lerp(1.12, 0.98, progress);
    const azimuth = replay.sideAzimuth + progress * 0.18;
    this.cameraCtrl.focusOn(target, distance, polar, azimuth);
    if (immediate) this.cameraCtrl.applyImmediate();
  }

  private updateFallReplay(dt: number): void {
    const replay = this.fallReplay;
    if (!replay) return;
    const tree = this.trees.find((t) => t.spec.id === replay.treeId);
    if (!tree) {
      this.endFallReplay(false);
      return;
    }
    if (this.recordedPlayback) {
      this.applyFallReplayCamera(tree, false);
      return;
    }
    if (tree.stage === 'falling') {
      this.applyFallReplayCamera(tree, false);
      return;
    }
    this.applyFallReplayCamera(tree, false);
    replay.holdLeft += dt;
    if (replay.holdLeft >= FALL_REPLAY_HOLD_SECONDS) this.endFallReplay(true);
  }

  private skipFallReplay(): void {
    if (this.recordedPlayback) {
      this.finishRecordedPlayback();
      return;
    }
    if (!this.fallReplay) return;
    const tree = this.trees.find((t) => t.spec.id === this.fallReplay?.treeId);
    this.endFallReplay(false);
    if (tree && tree.stage === 'falling') {
      const fallH = tree.currentHeight;
      this.cameraCtrl.focusOn(
        new THREE.Vector3(
          tree.spec.x + Math.cos(tree.actualFallDirection) * fallH * 0.35,
          fallH * 0.22,
          tree.spec.z + Math.sin(tree.actualFallDirection) * fallH * 0.35
        ),
        Math.max(25, fallH * 1.38),
        1.05,
        tree.actualFallDirection + Math.PI * 0.52
      );
    } else {
      this.focusCameraForCurrentState(false);
    }
    this.emitHUD();
  }

  private endFallReplay(restoreCamera: boolean): void {
    if (!this.fallReplay) {
      this.cameraCtrl.setInputLocked(false);
      return;
    }
    const treeId = this.fallReplay.treeId;
    this.fallReplay = null;
    this.pendingFallReplay = null;
    this.cameraCtrl.setInputLocked(false);
    if (restoreCamera) {
      const tree = this.trees.find((t) => t.spec.id === treeId);
      if (tree && tree.completed && !this.treeRequiresBuck(tree)) {
        this.focusCameraForCurrentState(false);
        this.lingerOnFinishedTree(tree.spec.id);
      } else {
        this.focusCameraForCurrentState(false);
      }
    }
    if (this.jobFailed || this.contractFinished) this.presentAfterFallIfReady();
  }

  private playPendingCutAdmire(): void {
    if (!this.cutAdmire) return;
    const run = this.cutAdmire.run;
    this.cutAdmire = null;
    run();
  }

  private updateCutAdmire(): void {
    if (!this.cutAdmire || this.elapsed < this.cutAdmire.due) return;
    this.playPendingCutAdmire();
  }

  private isCreekAlderOpening(contract: ContractSpec): boolean {
    return !contract.isQuickFell && contract.id === OPENING_CAREER_JOB_ID;
  }

  private contractIntroEndPose(firstTree: TreeRuntime): CameraKeyframe {
    const rawEnd = this.computeFocusPoseForTree(firstTree, this.activeTool);
    const endAzimuth =
      rawEnd?.azimuth ??
      firstTree.spec.hazardBranchAngle ??
      (firstTree.spec.dropZone ? firstTree.spec.dropZone.angle + Math.PI * 0.72 : 0.72);
    return {
      target: rawEnd?.target ?? new THREE.Vector3(firstTree.spec.x, firstTree.currentHeight * 0.44, firstTree.spec.z),
      distance: rawEnd?.distance ?? Math.max(19.5, firstTree.currentHeight * 1.24),
      polar: rawEnd?.polar ?? 1.16,
      azimuth: endAzimuth,
    };
  }

  /**
   * Opening arrival for Creekside Alder Felling: a short look over the creek
   * and the meadow landing, then the work camera. Click still skips to the cut.
   */
  private playCreekAlderArrival(): void {
    const firstTree = this.trees[0];
    if (!firstTree) return;

    const endPose = this.contractIntroEndPose(firstTree);
    const creekX = 3.2;
    const creekZ = getMistyCreekCenterZ(creekX);
    const meadow = firstTree.spec.dropZone;
    const fence = this.currentContract?.hazards.find((hazard) => hazard.type === 'fence');

    const keyframes: CameraKeyframe[] = [
      {
        // Far bank, looking back across the water at the alder and the near meadow.
        target: new THREE.Vector3(creekX, 1.55, creekZ - 1.6),
        distance: 26,
        polar: 1.14,
        azimuth: 1.62,
      },
      {
        // Drift onto the meadow landing, with the pasture fence still in the look.
        target: new THREE.Vector3(
          meadow ? meadow.x * 0.42 + (fence?.x ?? -6) * 0.12 : 4.2,
          2.35,
          meadow ? meadow.z * 0.55 + 2.4 : 4.0
        ),
        distance: 24,
        polar: 1.05,
        azimuth: 1.22,
      },
      endPose,
    ];

    this.cameraCtrl.playIntro(keyframes, 3.3, () => {
      this.emitHUD();
    });
  }

  private playContractIntro(): void {
    const firstTree = this.trees[0];
    if (!firstTree) return;

    const endPose = this.contractIntroEndPose(firstTree);

    // Compute work-site overview center across all contract trees & nearby landmarks
    const treeCentroid = new THREE.Vector3();
    let maxH = 0;
    for (const t of this.trees) {
      treeCentroid.x += t.spec.x;
      treeCentroid.y += t.currentHeight * 0.38;
      treeCentroid.z += t.spec.z;
      maxH = Math.max(maxH, t.currentHeight);
    }
    treeCentroid.divideScalar(this.trees.length);

    const siteCenter = treeCentroid.clone();
    const hazards = this.currentContract?.hazards ?? [];
    if (hazards.length > 0) {
      let hx = 0;
      let hz = 0;
      for (const hzItem of hazards) {
        hx += hzItem.x;
        hz += hzItem.z;
      }
      siteCenter.x = THREE.MathUtils.lerp(treeCentroid.x, hx / hazards.length, 0.22);
      siteCenter.z = THREE.MathUtils.lerp(treeCentroid.z, hz / hazards.length, 0.22);
    }

    let maxSpread = 0;
    for (const t of this.trees) {
      const d = Math.hypot(t.spec.x - siteCenter.x, t.spec.z - siteCenter.z);
      maxSpread = Math.max(maxSpread, d);
    }

    const keyframes: CameraKeyframe[] = [];
    let duration = 2.7;

    if (this.trees.length === 1) {
      const startDist = THREE.MathUtils.clamp(
        Math.max(endPose.distance * 1.65, maxH * 1.85 + 7),
        24,
        54
      );
      const startTarget = endPose.target.clone().lerp(siteCenter, 0.45);
      startTarget.y = Math.max(endPose.target.y + 1.8, maxH * 0.44);

      const k0: CameraKeyframe = {
        target: startTarget,
        distance: startDist,
        polar: 0.78,
        azimuth: endPose.azimuth - 1.15,
      };
      const k1: CameraKeyframe = {
        target: k0.target.clone().lerp(endPose.target, 0.62),
        distance: THREE.MathUtils.lerp(k0.distance, endPose.distance, 0.55),
        polar: THREE.MathUtils.lerp(k0.polar, endPose.polar, 0.52),
        azimuth: endPose.azimuth - 0.48,
      };
      keyframes.push(k0, k1, endPose);
      duration = 2.7;
    } else {
      // Sweep from wide site overview -> secondary involved trees -> smoothly land on Tree #1
      const secondaryTrees = this.trees.slice(1).reverse();
      const totalSweep = Math.min(1.85, 1.15 + secondaryTrees.length * 0.3);
      const startDist = THREE.MathUtils.clamp(
        Math.max(30, maxSpread * 2.05 + maxH * 1.1),
        30,
        56
      );

      keyframes.push({
        target: new THREE.Vector3(siteCenter.x, Math.max(5.5, maxH * 0.38), siteCenter.z),
        distance: startDist,
        polar: 0.73,
        azimuth: endPose.azimuth - totalSweep,
      });

      secondaryTrees.forEach((st, idx) => {
        const frac = (idx + 1) / (secondaryTrees.length + 1);
        keyframes.push({
          target: new THREE.Vector3(st.spec.x, Math.max(2.6, st.currentHeight * 0.44), st.spec.z),
          distance: THREE.MathUtils.clamp(st.currentHeight * 1.35, 16, 34),
          polar: THREE.MathUtils.lerp(0.96, 1.1, frac),
          azimuth: endPose.azimuth - totalSweep * (1 - frac),
        });
      });

      keyframes.push(endPose);
      duration = Math.min(4.2, 2.7 + secondaryTrees.length * 0.75);
    }

    this.cameraCtrl.playIntro(keyframes, duration, () => {
      this.emitHUD();
    });
  }

  private skipIntroToFocus(): void {
    if (!this.cameraCtrl.isIntroPlaying()) return;
    this.cameraCtrl.cancelIntro(true);
  }

  private buildDropZoneVisual(
    dz: NonNullable<TreeRuntime['spec']['dropZone']>,
    site: SiteId,
    treeClearance: { x: number; z: number; radius: number }
  ): THREE.Group {
    const g = new THREE.Group();
    g.position.set(dz.x, 0, dz.z);
    g.rotation.y = -dz.angle;

    // Sit above gravel driveway crowns (~4cm) and the town street so the corridor
    // reads on the road surface instead of showing through underneath it.
    const surfaceLift = 0.09;
    const theta = -dz.angle;
    const cosY = Math.cos(theta);
    const sinY = Math.sin(theta);
    const segsL = Math.max(10, Math.ceil(dz.length / 1.25));
    const segsW = Math.max(4, Math.ceil(dz.width / 1.15));
    const worldXZ = (lx: number, lz: number): { x: number; z: number } => ({
      x: dz.x + lx * cosY + lz * sinY,
      z: dz.z - lx * sinY + lz * cosY,
    });
    const overWater = (lx: number, lz: number): boolean => {
      const p = worldXZ(lx, lz);
      return isInWatercourse(site, p.x, p.z, 0.3);
    };
    const sampleY = (lx: number, lz: number): number => {
      const p = worldXZ(lx, lz);
      return getTerrainHeight(p.x, p.z, site) + surfaceLift;
    };

    const positions: number[] = [];
    const indices: number[] = [];
    for (let iz = 0; iz <= segsW; iz++) {
      const lz = -dz.width / 2 + (iz / segsW) * dz.width;
      for (let ix = 0; ix <= segsL; ix++) {
        const lx = -dz.length / 2 + (ix / segsL) * dz.length;
        positions.push(lx, sampleY(lx, lz), lz);
      }
    }
    const stride = segsL + 1;
    for (let iz = 0; iz < segsW; iz++) {
      for (let ix = 0; ix < segsL; ix++) {
        const lx0 = -dz.length / 2 + (ix / segsL) * dz.length;
        const lx1 = -dz.length / 2 + ((ix + 1) / segsL) * dz.length;
        const lz0 = -dz.width / 2 + (iz / segsW) * dz.width;
        const lz1 = -dz.width / 2 + ((iz + 1) / segsW) * dz.width;
        if (overWater(lx0, lz0) || overWater(lx1, lz0) || overWater(lx0, lz1) || overWater(lx1, lz1)) continue;
        const a = iz * stride + ix;
        indices.push(a, a + stride, a + 1);
        indices.push(a + 1, a + stride, a + stride + 1);
      }
    }
    const stripGeo = new THREE.BufferGeometry();
    stripGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    stripGeo.setIndex(indices);
    stripGeo.computeVertexNormals();
    const stripMat = new THREE.MeshBasicMaterial({
      color: '#10b981',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const strip = new THREE.Mesh(stripGeo, stripMat);
    // Draw after transparent roads so the landing mat composites on top of gravel and asphalt
    strip.renderOrder = 6;
    this.applyDropZoneTreeClearance(stripMat, treeClearance);
    g.add(strip);

    const borderMat = new THREE.MeshBasicMaterial({
      color: '#34d399',
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.applyDropZoneTreeClearance(borderMat, treeClearance);
    const addBorder = (edge: Array<[number, number]>) => {
      const railPos: number[] = [];
      const railIdx: number[] = [];
      const half = 0.08;
      for (let i = 0; i < edge.length; i++) {
        const [lx, lz] = edge[i];
        let tx = 1;
        let tz = 0;
        if (i < edge.length - 1) {
          tx = edge[i + 1][0] - lx;
          tz = edge[i + 1][1] - lz;
        } else {
          tx = lx - edge[i - 1][0];
          tz = lz - edge[i - 1][1];
        }
        const len = Math.hypot(tx, tz) || 1;
        const px = (-tz / len) * half;
        const pz = (tx / len) * half;
        const y = sampleY(lx, lz) + 0.012;
        railPos.push(lx - px, y, lz - pz, lx + px, y, lz + pz);
        if (i < edge.length - 1 && !overWater(lx, lz) && !overWater(edge[i + 1][0], edge[i + 1][1])) {
          const b = i * 2;
          railIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      }
      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
      railGeo.setIndex(railIdx);
      const rail = new THREE.Mesh(railGeo, borderMat);
      rail.renderOrder = 6;
      g.add(rail);
    };
    const along = (fixedZ: number | null, fixedX: number | null): Array<[number, number]> => {
      const pts: Array<[number, number]> = [];
      const n = fixedZ !== null ? segsL : segsW;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const lx = fixedX !== null ? fixedX : -dz.length / 2 + t * dz.length;
        const lz = fixedZ !== null ? fixedZ : -dz.width / 2 + t * dz.width;
        pts.push([lx, lz]);
      }
      return pts;
    };
    addBorder(along(-dz.width / 2, null));
    addBorder(along(dz.width / 2, null));
    addBorder(along(null, -dz.length / 2));
    addBorder(along(null, dz.length / 2));

    // 4 Corner Forestry Stakes with green surveyor flags
    const stakeMat = new THREE.MeshStandardMaterial({
      color: '#d4d4d8',
      roughness: 0.7,
      transparent: true,
      opacity: 1,
    });
    const flagMat = new THREE.MeshBasicMaterial({
      color: '#10b981',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    });
    for (const sx of [-dz.length / 2, dz.length / 2]) {
      for (const sz of [-dz.width / 2, dz.width / 2]) {
        if (overWater(sx, sz)) continue;
        const groundY = sampleY(sx, sz) - surfaceLift;
        const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.15, 6), stakeMat);
        stake.position.set(sx, groundY + 0.55, sz);
        g.add(stake);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.24), flagMat);
        flag.position.set(sx + 0.18, groundY + 0.98, sz);
        g.add(flag);
      }
    }

    g.userData = {
      fade: 1,
      materials: [
        { mat: stripMat, baseOpacity: 0.22 },
        { mat: borderMat, baseOpacity: 0.75 },
        { mat: stakeMat, baseOpacity: 1.0 },
        { mat: flagMat, baseOpacity: 1.0 },
      ],
    };

    return g;
  }

  /** Fade the landing mat out around the trunk so it doesn't cover the selection ring. */
  private applyDropZoneTreeClearance(
    mat: THREE.MeshBasicMaterial,
    tree: { x: number; z: number; radius: number }
  ): void {
    mat.customProgramCacheKey = () => 'drop-zone-tree-clear-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTreeXZ = { value: new THREE.Vector2(tree.x, tree.z) };
      shader.uniforms.uClear = { value: tree.radius };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vDropWorld;')
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvDropWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform vec2 uTreeXZ;\nuniform float uClear;\nvarying vec3 vDropWorld;'
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          diffuseColor.a *= smoothstep(uClear, uClear + 0.55, distance(vDropWorld.xz, uTreeXZ));
          if (diffuseColor.a < 0.012) discard;`
        );
    };
  }

  private bindInputEvents(): void {
    this.cameraCtrl.setMultiTouchBeginListener(() => {
      this.leftGesture = null;
      if (this.isLeftDown) {
        this.isLeftDown = false;
        this.handlePrimaryUp();
      }
    });

    window.addEventListener('resize', () => {
      const dpr = Math.min(window.devicePixelRatio, this.graphicsQuality === 'high' ? 2 : 1.5);
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.postPipeline?.setSize(window.innerWidth, window.innerHeight, dpr);
      this.planarReflection?.setSize(window.innerWidth, window.innerHeight, dpr);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      this.updatePointerCoords(e);
      this.updateLeftGesture(e);
      if (
        this.screen === 'playing' &&
        !this.cameraCtrl.isUserOrbiting() &&
        !this.cameraCtrl.isIntroPlaying() &&
        this.leftGesture?.mode !== 'undecided'
      ) {
        this.handlePointerHover();
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.leftGesture || this.leftGesture.mode !== 'undecided') return;
      if (e.pointerId !== this.leftGesture.pointerId) return;
      this.updatePointerCoords(e);
      this.updateLeftGesture(e);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.screen !== 'playing') return;
      if (e.pointerType === 'touch' && this.cameraCtrl.getActiveTouchCount() >= 2) return;
      if (e.button !== 0 || e.shiftKey) return;
      this.audio.init();
      this.updatePointerCoords(e);
      if (this.cameraCtrl.isIntroPlaying()) {
        this.skipIntroToFocus();
        return;
      }
      if (this.fallReplay || this.recordedPlayback) {
        this.skipFallReplay();
        return;
      }
      const now = performance.now();
      this.leftGesture = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        x: e.clientX,
        y: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        t: now,
        lastMove: now,
        mode: 'undecided',
      };
    });

    const endLeftGesture = (e: PointerEvent): void => {
      if (e.type === 'pointercancel') {
        const gesture = this.leftGesture;
        this.leftGesture = null;
        if (gesture?.mode === 'tool' && this.isLeftDown) {
          this.isLeftDown = false;
          this.handlePrimaryUp();
        }
        return;
      }
      if (e.button !== 0) return;
      const gesture = this.leftGesture;
      if (!gesture || e.pointerId !== gesture.pointerId) return;
      this.leftGesture = null;
      if (gesture.mode === 'orbit') return;
      if (gesture.mode === 'undecided') {
        this.updatePointerCoords(e);
        this.handlePointerHover();
        if (this.isTouchStandingAim(gesture.pointerType) && !this.hoveredTopCut) {
          this.applyTouchFellAimTap();
          return;
        }
        this.isLeftDown = true;
        this.handlePrimaryDown();
        this.isLeftDown = false;
        this.handlePrimaryUp();
        return;
      }
      if (this.isLeftDown) {
        this.isLeftDown = false;
        this.handlePrimaryUp();
      }
    };

    window.addEventListener('pointerup', endLeftGesture);
    window.addEventListener('pointercancel', endLeftGesture);

    // Optional keyboard shortcuts for power users (never required!)
    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'playing') return;
      if (
        this.cameraCtrl.isIntroPlaying() &&
        (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter')
      ) {
        e.preventDefault();
        this.skipIntroToFocus();
        return;
      }
      if ((this.fallReplay || this.recordedPlayback) && (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        this.skipFallReplay();
        return;
      }
      if (this.fallReplay || this.pendingFallReplay || this.recordedPlayback) return;
      if (e.key === '1') this.setTool('prune');
      else if (e.key === '2') this.setTool('fell');
      else if (e.key === '3') this.setTool('wedge');
      else if (e.key === '4') this.setTool('buck');
      else if ((e.key === 'h' || e.key === 'H') && !e.repeat) {
        e.preventDefault();
        this.hazardHighlight = true;
        this.applyHazardHighlight();
        this.emitHUD();
      } else if (e.key === 'q' || e.key === 'Q') this.orbitCameraStep(-1);
      else if (e.key === 'e' || e.key === 'E') this.orbitCameraStep(1);
      else if (e.key === 'Escape' && this.getActiveTree()?.stage === 'aimed') this.resetAim();
    });

    const releaseHazardHighlight = () => {
      if (!this.hazardHighlight) return;
      this.hazardHighlight = false;
      this.hazardHighlightBranchId = null;
      this.restoreHazardMaterials();
      this.emitHUD();
    };
    window.addEventListener('keyup', (e) => {
      if (e.key === 'h' || e.key === 'H') releaseHazardHighlight();
    });
    window.addEventListener('blur', releaseHazardHighlight);
  }

  private updateLeftGesture(e: PointerEvent): void {
    const gesture = this.leftGesture;
    if (!gesture || gesture.mode !== 'undecided' || e.pointerId !== gesture.pointerId) return;
    const dist = Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y);
    const dragSlop = gesture.pointerType === 'touch' ? 16 : 7;
    if (dist >= dragSlop) {
      gesture.mode = 'orbit';
      this.cameraCtrl.beginDragOrbit(e.clientX, e.clientY);
      return;
    }
    if (Math.hypot(e.clientX - gesture.lastX, e.clientY - gesture.lastY) > 1) {
      gesture.lastX = e.clientX;
      gesture.lastY = e.clientY;
      gesture.lastMove = performance.now();
    }
  }

  /** A press that stays still becomes the tool; a moving press keeps waiting so it can orbit. */
  private commitStationaryLeftHold(): void {
    const gesture = this.leftGesture;
    if (!gesture || gesture.mode !== 'undecided') return;
    const now = performance.now();
    const touchAim = this.isTouchStandingAim(gesture.pointerType);
    const holdMs = touchAim ? 420 : 100;
    if (now - gesture.t < holdMs || now - gesture.lastMove < 50) return;
    if (this.jobFailed) {
      gesture.mode = 'orbit';
      return;
    }
    gesture.mode = 'tool';
    this.handlePointerHover();
    if (touchAim && !this.hoveredTopCut) {
      const tree = this.getActiveTree();
      if (tree && tree.stage === 'standing') this.lockStandingFellAim(tree);
      return;
    }
    this.isLeftDown = true;
    this.handlePrimaryDown();
  }

  /** Phone has no hover, so a standing fell is aimed by tapping the ground. */
  private isTouchStandingAim(pointerType: string | undefined): boolean {
    if (pointerType !== 'touch' || this.activeTool !== 'fell') return false;
    const tree = this.getActiveTree();
    return !!tree && tree.stage === 'standing' && tree.spec.task !== 'prune_only';
  }

  /**
   * One tap points the fall path. A second tap in the same place locks it.
   * Tapping a different tree still switches to that tree.
   */
  private applyTouchFellAimTap(): void {
    const active = this.getActiveTree();
    if (!active || active.stage !== 'standing') return;

    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const trunkMeshes = this.trees
      .filter((t) => t.spec.id === this.activeTreeId || t.occlusionFade >= 0.55)
      .flatMap((t) => [...t.segments.map((s) => s.barkMesh), t.stumpCollarMesh]);
    const trunkHits = this.raycaster.intersectObjects(trunkMeshes, false);
    if (trunkHits.length > 0) {
      const clickedId = trunkHits[0].object.userData.treeId as string;
      const clickedTree = this.trees.find((t) => t.spec.id === clickedId);
      if (
        clickedTree &&
        clickedId !== this.activeTreeId &&
        clickedTree.stage !== 'fallen' &&
        clickedTree.stage !== 'bucked'
      ) {
        this.lastFellAimTapAt = 0;
        this.selectTree(clickedId);
        return;
      }
    }

    const now = performance.now();
    const doubleTap = now - this.lastFellAimTapAt < 360;
    this.lastFellAimTapAt = doubleTap ? 0 : now;
    if (doubleTap) this.lockStandingFellAim(active);
  }

  private lockStandingFellAim(tree: TreeRuntime): void {
    this.lastFellAimTapAt = 0;
    tree.stage = 'aimed';
    this.positionTrunkCutsForAim(tree);
    this.audio.playClick();
    this.focusCameraForCurrentState(false);
    this.showToast('Felling angle locked! Hold Left-Click to saw the Face Notch.', 'info');
    this.emitHUD();
  }

  private updatePointerCoords(e: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerScreen.x = e.clientX;
    this.pointerScreen.y = e.clientY;
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerActive = true;
  }

  private getObstructingLimbsForRing(tree: TreeRuntime, ring: BuckRingData): BranchData[] {
    return tree.branches.filter((b) => {
      if (b.pruned) return false;
      // Keep lower bare butt-log cut snappy; require limbing overhanging crown boughs further up
      const reach = b.groundLimbOnly ? 3.2 : ring.distanceAlongTrunk < 5.0 ? 1.15 : 1.85;
      return Math.abs(b.attachLocalPos.y - ring.distanceAlongTrunk) < reach;
    });
  }

  /** Limb & Buck is part of this tree's job, and the contract actually unlocks the tool. */
  private treeRequiresBuck(tree: TreeRuntime): boolean {
    return Boolean(tree.spec.requireBucking) && (this.currentContract?.unlockedTools.includes('buck') ?? false);
  }

  private getFallenObstructingLimbs(tree: TreeRuntime): BranchData[] {
    if (tree.stage !== 'fallen') return [];
    const seen = new Set<string>();
    const out: BranchData[] = [];
    for (const r of tree.buckRings) {
      if (r.cutDone) continue;
      for (const b of this.getObstructingLimbsForRing(tree, r)) {
        if (!seen.has(b.id)) {
          seen.add(b.id);
          out.push(b);
        }
      }
    }
    return out;
  }

  private handlePointerHover(): void {
    const activeTree = this.getActiveTree();
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 1. Prune Mode Hover: raycast standing prunable limbs AND fallen tree limbs
    if (this.activeTool === 'prune') {
      const colliders: THREE.Object3D[] = [];
      for (const t of this.trees) {
        if (t.stage === 'falling' || t.stage === 'bucked') continue;
        // Click & hover right through foreground trees that are ghosted out of the way
        if (t.spec.id !== this.activeTreeId && t.occlusionFade < 0.55) continue;
        const isFallen = t.stage === 'fallen';
        if (isFallen && !this.treeRequiresBuck(t)) continue;
        for (const b of t.branches) {
          if (b.pruned) continue;
          if (!isFallen && b.groundLimbOnly) continue;
          colliders.push(b.colliderMesh);
        }
      }
      const hits = this.raycaster.intersectObjects(colliders, false);
      if (hits.length > 0) {
        const { treeId, branchId } = hits[0].object.userData;
        const tree = this.trees.find((t) => t.spec.id === treeId);
        const branch = tree?.branches.find((b) => b.id === branchId) ?? null;
        this.hoveredBranch = branch;
        this.canvas.style.cursor = 'crosshair';
      } else {
        this.hoveredBranch = null;
        this.canvas.style.cursor = '';
      }
      return;
    }

    this.hoveredBranch = null;
    this.hoveredTopCut = null;

    // 1b. Standing Top-Down Piecing Ring Hover (works with EITHER Chainsaw #2 or Limb & Buck #4!)
    if (this.activeTool === 'fell' || this.activeTool === 'buck') {
      const topHit = this.findStandingTopCutUnderRay(2.6);
      if (topHit) {
        this.hoveredTopCut = topHit;
        this.hoveredBuckRing = null;
        this.canvas.style.cursor = 'crosshair';
        return;
      }
    }

    // 2. Fell Mode Aiming: project cursor onto ground plane around active tree
    if (this.activeTool === 'fell' && activeTree && activeTree.stage === 'standing') {
      const hitPt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.groundPlane, hitPt)) {
        const dx = hitPt.x - activeTree.spec.x;
        const dz = hitPt.z - activeTree.spec.z;
        if (Math.hypot(dx, dz) > 0.6) {
          activeTree.aimAngle = Math.atan2(dz, dx);
        }
      }
      this.canvas.style.cursor = 'crosshair';
      return;
    }

    // 3. Limb & Buck Mode Hover: raycast clear golden buck rings AND fallen limbs covering the trunk
    if (this.activeTool === 'buck') {
      const clearRings: THREE.Object3D[] = [];
      const fallenBranchColliders: THREE.Object3D[] = [];
      for (const t of this.trees) {
        if (t.stage !== 'fallen' || !this.treeRequiresBuck(t)) continue;
        for (const r of t.buckRings) {
          if (!r.cutDone && this.getObstructingLimbsForRing(t, r).length === 0) {
            clearRings.push(r.ringMesh);
          }
        }
        for (const b of t.branches) {
          if (!b.pruned) fallenBranchColliders.push(b.colliderMesh);
        }
      }

      const ringHits = this.raycaster.intersectObjects(clearRings, false);
      if (ringHits.length > 0) {
        const { treeId, buckId } = ringHits[0].object.userData;
        const tree = this.trees.find((t) => t.spec.id === treeId);
        const ring = tree?.buckRings.find((r) => r.id === buckId);
        this.hoveredBuckRing = tree && ring ? { tree, ring } : null;
        this.hoveredBranch = null;
        this.canvas.style.cursor = 'crosshair';
        return;
      }

      const branchHits = this.raycaster.intersectObjects(fallenBranchColliders, false);
      if (branchHits.length > 0) {
        const { treeId, branchId } = branchHits[0].object.userData;
        const tree = this.trees.find((t) => t.spec.id === treeId);
        const branch = tree?.branches.find((b) => b.id === branchId) ?? null;
        this.hoveredBranch = branch;
        this.hoveredBuckRing = null;
        this.canvas.style.cursor = 'crosshair';
        return;
      }

      this.hoveredBuckRing = null;
      this.hoveredBranch = null;
      this.canvas.style.cursor = '';
      return;
    }

    this.hoveredBuckRing = null;
    this.canvas.style.cursor =
      this.activeTool === 'fell' || this.activeTool === 'wedge' ? 'pointer' : '';
  }

  private handlePrimaryDown(): void {
    if (this.jobFailed) return;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const activeTree = this.getActiveTree();

    // Check if user clicked a DIFFERENT tree trunk to switch focus (when not aiming/cutting active tree)
    const trunkMeshes = this.trees
      .filter((t) => t.spec.id === this.activeTreeId || t.occlusionFade >= 0.55)
      .flatMap((t) => [...t.segments.map((s) => s.barkMesh), t.stumpCollarMesh]);
    const trunkHits = this.raycaster.intersectObjects(trunkMeshes, false);

    // 1. PRUNE TOOL
    if (this.activeTool === 'prune') {
      if (this.hoveredBranch && !this.hoveredBranch.pruned) {
        this.cuttingBranch = this.hoveredBranch;
        if (this.hoveredBranch.treeId !== this.activeTreeId) {
          this.activeTreeId = this.hoveredBranch.treeId;
          this.focusCameraForCurrentState(false);
          this.emitHUD();
        }
        this.audio.setSawActive('prune', 1.0);
        return;
      }
      // Clicking another tree's trunk selects it
      if (trunkHits.length > 0) {
        const clickedId = trunkHits[0].object.userData.treeId as string;
        if (clickedId && clickedId !== this.activeTreeId) {
          this.selectTree(clickedId);
          return;
        }
      }
      return;
    }

    // 2. FELL TOOL
    if (this.activeTool === 'fell') {
      if (!activeTree) return;

      // Standing top-down piecing ring takes priority over locking aim or base cut!
      const topHit = this.hoveredTopCut ?? this.findStandingTopCutUnderRay(2.8);
      if (topHit && !topHit.cut.cutDone) {
        this.cuttingTopCut = topHit;
        if (topHit.tree.spec.id !== this.activeTreeId) {
          this.activeTreeId = topHit.tree.spec.id;
          this.focusCameraForCurrentState(false);
          this.emitHUD();
        }
        this.audio.setSawActive('chainsaw', 1.12, topHit.tree.speciesSpec.woodDensity);
        return;
      }

      // Allow switching to another standing tree if clicked directly while current tree is standing or already fallen
      if (trunkHits.length > 0) {
        const clickedId = trunkHits[0].object.userData.treeId as string;
        const clickedTree = this.trees.find((t) => t.spec.id === clickedId);
        if (clickedTree && clickedId !== this.activeTreeId && clickedTree.stage !== 'fallen' && clickedTree.stage !== 'bucked') {
          this.selectTree(clickedId);
          return;
        }
      }

      if (activeTree.spec.task === 'prune_only') {
        this.showToast('This tree is protected—prune hazard branches only!', 'warn');
        this.audio.playWarningBuzz();
        return;
      }

      if (activeTree.stage === 'standing') {
        this.lockStandingFellAim(activeTree);
        return;
      }

      if (activeTree.stage === 'aimed') {
        // Start sawing the Face Notch!
        this.cuttingTrunkStage = 'notch';
        this.audio.setSawActive('chainsaw', 1.0, activeTree.speciesSpec.woodDensity);
        return;
      }

      if (activeTree.stage === 'notched' || activeTree.stage === 'hinge_ready') {
        // They've looked long enough — swing around so the back cut is in frame.
        this.playPendingCutAdmire();
        this.cuttingTrunkStage = 'backcut';
        this.audio.setSawActive('chainsaw', 1.15, activeTree.speciesSpec.woodDensity);
        return;
      }
      return;
    }

    // 3. FELLING WEDGE TOOL
    if (this.activeTool === 'wedge') {
      if (!activeTree) return;
      if (activeTree.stage !== 'notched' && activeTree.stage !== 'hinge_ready') {
        this.showToast('Cut the Face Notch and Back Cut before driving wedges!', 'warn');
        this.audio.playWarningBuzz();
        return;
      }
      if (activeTree.backCutDepth < 0.35) {
        this.showToast('Saw deeper into the Back Cut first so a wedge can fit!', 'warn');
        this.audio.playWarningBuzz();
        return;
      }
      this.driveWedge(activeTree);
      return;
    }

    // 4. LIMB & BUCK TOOL
    if (this.activeTool === 'buck') {
      // Standing top-down piecing ring!
      const topHit = this.hoveredTopCut ?? this.findStandingTopCutUnderRay(2.8);
      if (topHit && !topHit.cut.cutDone) {
        this.cuttingTopCut = topHit;
        if (topHit.tree.spec.id !== this.activeTreeId) {
          this.activeTreeId = topHit.tree.spec.id;
          this.focusCameraForCurrentState(false);
          this.emitHUD();
        }
        this.audio.setSawActive('chainsaw', 1.12, topHit.tree.speciesSpec.woodDensity);
        return;
      }
      // Directly hovered clear sawlog ring
      if (this.hoveredBuckRing && !this.hoveredBuckRing.ring.cutDone) {
        this.cuttingBuck = this.hoveredBuckRing;
        if (this.hoveredBuckRing.tree.spec.id !== this.activeTreeId) {
          this.activeTreeId = this.hoveredBuckRing.tree.spec.id;
          this.focusCameraForCurrentState(false);
          this.emitHUD();
        }
        this.audio.setSawActive('chainsaw', 1.1, this.hoveredBuckRing.tree.speciesSpec.woodDensity);
        return;
      }
      // Directly hovered fallen branch/crown bough -> zip it off to limb the log!
      if (this.hoveredBranch && !this.hoveredBranch.pruned) {
        const branchTree = this.trees.find((t) => t.spec.id === this.hoveredBranch?.treeId);
        if (branchTree?.stage === 'fallen' && this.treeRequiresBuck(branchTree)) {
          this.cuttingBranch = this.hoveredBranch;
          if (branchTree.spec.id !== this.activeTreeId) {
            this.activeTreeId = branchTree.spec.id;
            this.focusCameraForCurrentState(false);
            this.emitHUD();
          }
          this.audio.setSawActive('chainsaw', 1.02, branchTree.speciesSpec.woodDensity * 0.85);
          return;
        }
      }
      // Forgiving proximity check near any uncut bucking ring:
      // if clear -> buck it; if buried under crown limbs -> auto-limb the nearest covering bough!
      for (const t of this.trees) {
        if (t.stage !== 'fallen' || !this.treeRequiresBuck(t)) continue;
        for (const r of t.buckRings) {
          if (r.cutDone) continue;
          const worldP = new THREE.Vector3();
          r.ringMesh.getWorldPosition(worldP);
          const distToRay = this.raycaster.ray.distanceToPoint(worldP);
          if (distToRay < 1.5) {
            const blockers = this.getObstructingLimbsForRing(t, r);
            if (blockers.length === 0) {
              this.cuttingBuck = { tree: t, ring: r };
              this.audio.setSawActive('chainsaw', 1.1, t.speciesSpec.woodDensity);
            } else {
              this.cuttingBranch = blockers[0];
              this.activeTreeId = t.spec.id;
              this.audio.setSawActive('chainsaw', 1.02, t.speciesSpec.woodDensity * 0.85);
            }
            return;
          }
        }
      }
      // Clicking a standing tree switches focus so players can continue multi-tree jobs seamlessly
      if (trunkHits.length > 0) {
        const clickedId = trunkHits[0].object.userData.treeId as string;
        if (clickedId && clickedId !== this.activeTreeId) {
          this.selectTree(clickedId);
          return;
        }
      }
    }
  }

  private handlePrimaryUp(): void {
    this.audio.setSawActive('none');
    const activeTree = this.getActiveTree();

    if (this.cuttingTrunkStage === 'notch' && activeTree && activeTree.stage === 'aimed') {
      if (activeTree.notchDepth >= 0.2) {
        // Evaluate notch quality (sweet spot 0.25..0.37)
        const distFromIdeal = Math.abs(activeTree.notchDepth - 0.31);
        activeTree.notchQuality = Math.max(0.25, 1 - distFromIdeal * 4.0);
        activeTree.stage = 'notched';
        if (activeTree.notchQuality > 0.78) {
          this.showToast('Textbook Face Notch! Now cut the Back Cut on the far side.', 'good');
          this.audio.playSuccessChime();
        } else {
          this.showToast('Face Notch complete. Proceed to the Back Cut!', 'info');
        }
        this.holdCutViewThen(() => this.focusCameraForCurrentState(false), CUT_LINGER_SECONDS);
        this.emitHUD();
      } else {
        this.showToast('Notch too shallow—hold Left-Click longer to reach 25–35%!', 'warn');
      }
    }

    this.cuttingBranch = null;
    this.cuttingBuck = null;
    this.cuttingTopCut = null;
    this.cuttingTrunkStage = 'none';
    if (this.cursorProgressCb) {
      this.cursorProgressCb(false, 0, 0, 0, '', '');
    }
  }

  private placeWedgeAtDist(tree: TreeRuntime, wedgeIdx: number, distAlongAim: number): void {
    const wm = tree.wedgeMeshes[wedgeIdx];
    if (!wm) return;
    const yBack = tree.cutTopY + 0.07;
    const rotY = -tree.aimAngle;
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const zOff = (wedgeIdx - 1) * tree.cutRadius * 0.52;
    wm.position.set(
      tree.cutCenterXZ.x + distAlongAim * cosR + zOff * sinR,
      yBack,
      tree.cutCenterXZ.y - distAlongAim * sinR + zOff * cosR
    );
    wm.rotation.set(0, rotY, 0.05);
  }

  private getWedgeRange(tree: TreeRuntime, wedgeIdx: number): { startDist: number; endDist: number } {
    const wm = tree.wedgeMeshes[wedgeIdx];
    const wedgeLen = (wm?.userData?.wedgeLen as number | undefined) ?? Math.max(0.48, tree.baseRadius * 1.12);
    return {
      startDist: -(tree.cutRadius + wedgeLen * 0.56),
      endDist: -(tree.cutRadius - wedgeLen * 0.16),
    };
  }

  private positionTrunkCutsForAim(tree: TreeRuntime): void {
    for (let w = 0; w < tree.wedgeMeshes.length; w++) {
      const { startDist, endDist } = this.getWedgeRange(tree, w);
      this.placeWedgeAtDist(tree, w, w < tree.wedgesDriven ? endDist : startDist);
    }
    syncTrunkCutVisuals(tree);
  }

  private fireWedgeHammerBlow(tree: TreeRuntime, blowIdx: number): void {
    this.audio.playWedgeStrike(blowIdx);
    this.cameraCtrl.triggerShake(0.08 + blowIdx * 0.04);

    // Spawn crisp chips at back cut on each axe-head blow
    const worldBack = new THREE.Vector3(
      tree.spec.x - Math.cos(tree.aimAngle) * tree.baseRadius,
      tree.cutHeight + tree.cutTopY + 0.07,
      tree.spec.z - Math.sin(tree.aimAngle) * tree.baseRadius
    );
    this.particles.spawnSawdust(
      worldBack,
      new THREE.Vector3(-Math.cos(tree.aimAngle), 0.45, -Math.sin(tree.aimAngle)),
      tree.speciesSpec.sapwoodColor,
      6 + blowIdx * 3
    );
  }

  private driveWedge(tree: TreeRuntime): void {
    if (this.activeWedgeAnim) return;
    if (tree.wedgesDriven >= 3) {
      this.showToast('Max wedges driven! Finish the back cut carefully to tip it.', 'info');
      return;
    }

    const idx = tree.wedgesDriven;
    const { startDist, endDist } = this.getWedgeRange(tree, idx);
    const wMesh = tree.wedgeMeshes[idx];
    if (wMesh) {
      wMesh.visible = true;
      this.placeWedgeAtDist(tree, idx, startDist);
      const mat = wMesh.material as THREE.MeshStandardMaterial;
      mat.opacity = 0.72;
      mat.emissive.set('#ff6a00');
      mat.emissiveIntensity = 1.5;
    }

    this.activeWedgeAnim = {
      tree,
      wedgeIndex: idx,
      elapsed: 0,
      blowsFired: 1,
      startDist,
      endDist,
      currentProgress: 0,
      targetProgress: 0.34,
      flashIntensity: 1.0,
    };

    // First axe blow fires immediately on click/tap ("tok!")
    this.fireWedgeHammerBlow(tree, 0);
  }

  private updateWedgeAnimation(dt: number): void {
    const anim = this.activeWedgeAnim;
    if (!anim) return;

    const { tree, wedgeIndex } = anim;
    if (tree.stage === 'falling' || tree.stage === 'fallen' || tree.stage === 'bucked') {
      this.activeWedgeAnim = null;
      return;
    }

    anim.elapsed += dt;

    // 3-blow cadence: 0.00s ("tok"), 0.25s ("tok"), 0.50s ("TOK!")
    if (anim.blowsFired === 1 && anim.elapsed >= 0.25) {
      anim.blowsFired = 2;
      anim.targetProgress = 0.7;
      anim.flashIntensity = 1.0;
      this.fireWedgeHammerBlow(tree, 1);
    } else if (anim.blowsFired === 2 && anim.elapsed >= 0.5) {
      anim.blowsFired = 3;
      anim.targetProgress = 1.0;
      anim.flashIntensity = 1.15;
      this.fireWedgeHammerBlow(tree, 2);
    }

    // Snappy hammered insertion motion on each blow
    const snapLerp = Math.min(1, dt * 22);
    anim.currentProgress += (anim.targetProgress - anim.currentProgress) * snapLerp;
    anim.flashIntensity = Math.max(0, anim.flashIntensity - dt * 3.4);

    const dist = THREE.MathUtils.lerp(anim.startDist, anim.endDist, anim.currentProgress);
    this.placeWedgeAtDist(tree, wedgeIndex, dist);

    const wMesh = tree.wedgeMeshes[wedgeIndex];
    if (wMesh) {
      wMesh.visible = true;
      const mat = wMesh.material as THREE.MeshStandardMaterial;
      // Ghostly glowing orange during insertion, solidifying into seated forestry orange
      mat.opacity = THREE.MathUtils.lerp(0.68, 0.96, anim.currentProgress);
      mat.emissive.set('#ff6a00');
      mat.emissiveIntensity = 0.45 + anim.flashIntensity * 1.35;
    }

    // Complete sequence shortly after the 3rd blow drives the wedge home
    if (anim.elapsed >= 0.72) {
      this.placeWedgeAtDist(tree, wedgeIndex, anim.endDist);
      if (wMesh) {
        const mat = wMesh.material as THREE.MeshStandardMaterial;
        mat.opacity = 1.0;
        mat.emissiveIntensity = 0.2;
      }

      tree.wedgesDriven = Math.min(3, tree.wedgesDriven + 1);
      this.activeWedgeAnim = null;

      // Check if wedge lift now overcomes back-lean!
      if (tree.backCutDepth >= 0.72) {
        const pull = this.computeForwardPull(tree);
        if (pull >= -0.05) {
          this.showToast('Wedge lifted the trunk over center — TIMBER!!', 'good');
          this.initiateTreeFall(tree, false);
          return;
        } else {
          this.showToast(`Wedge #${tree.wedgesDriven} driven! Tap another wedge to lift it further.`, 'info');
        }
      } else {
        this.showToast(`Wedge #${tree.wedgesDriven} set! Now continue the Back Cut to 82%.`, 'info');
      }

      this.emitHUD();
    }
  }

  private computeForwardPull(tree: TreeRuntime): number {
    const aimX = Math.cos(tree.aimAngle);
    const aimZ = Math.sin(tree.aimAngle);

    const windSpeed = this.currentContract?.windSpeed ?? 0;
    const windAngle = this.currentContract?.windAngle ?? 0;
    const windFactor = windSpeed * 0.34;
    const totalX = tree.currentLeanVec.x + Math.cos(windAngle) * windFactor;
    const totalZ = tree.currentLeanVec.y + Math.sin(windAngle) * windFactor;

    const dotForward = totalX * aimX + totalZ * aimZ;
    const wedgeLift = tree.wedgesDriven * 0.34;
    return dotForward + wedgeLift;
  }

  private initiateTreeFall(tree: TreeRuntime, severedHinge: boolean): void {
    if (tree.stage === 'falling' || tree.stage === 'fallen' || tree.stage === 'bucked') return;

    this.cuttingTrunkStage = 'none';
    this.isLeftDown = false;
    this.audio.setSawActive('none');
    this.audio.startTreeFallSound(tree.speciesSpec, tree.currentHeight, severedHinge, tree.baseRadius);

    tree.stage = 'falling';
    tree.fallAngle = 0.02;
    tree.fallVelocity = 0.08;
    tree.fallReleased = false;
    tree.fallImpacted = false;
    tree.fallBounce = 0;
    tree.fallBounceTime = 0;
    tree.fallTwist = 0;
    tree.landedFallAngle = Math.PI / 2 - 0.02;
    // Keep the Humboldt notch, holding wood, and hinge readable while the stem tips.
    tree.notchCutoutGroup.visible = tree.notchDepth > 0.015;
    tree.backCutGroup.visible = tree.backCutDepth > 0.015;
    for (const wm of tree.wedgeMeshes) wm.visible = false;

    const windSpeed = this.currentContract?.windSpeed ?? 0;
    const windAngle = this.currentContract?.windAngle ?? 0;

    if (severedHinge) {
      // Hinge severed! Loss of directional control—tree falls toward natural lean + wind!
      tree.hingeIntegrity = 0;
      const fx = tree.currentLeanVec.x + Math.cos(windAngle) * windSpeed * 0.45;
      const fz = tree.currentLeanVec.y + Math.sin(windAngle) * windSpeed * 0.45;
      if (Math.hypot(fx, fz) > 0.06) {
        tree.actualFallDirection = Math.atan2(fz, fx);
      } else {
        tree.actualFallDirection = tree.aimAngle + (Math.random() > 0.5 ? 0.55 : -0.55);
      }
      tree.fallHold = 0.1;
      tree.fallTwist = (Math.random() > 0.5 ? 1 : -1) * (0.18 + Math.random() * 0.16);
      this.showToast('HINGE SEVERED! Tree is twisting toward its natural lean!', 'danger');
      this.audio.playWarningBuzz();
    } else {
      // Clean hinge guides tree accurately along aimAngle, with tiny realistic wind/notch variance
      const notchErr = (1 - tree.notchQuality) * 0.18;
      const crossWind =
        Math.sin(windAngle - tree.aimAngle) * windSpeed * 0.16 * (1 - tree.notchQuality * 0.5);
      const crossLean =
        (tree.currentLeanVec.x * -Math.sin(tree.aimAngle) +
          tree.currentLeanVec.y * Math.cos(tree.aimAngle)) *
        (0.14 + notchErr);
      tree.actualFallDirection = tree.aimAngle + crossWind + crossLean;
      tree.hingeIntegrity = Math.max(0.65, 1 - Math.abs(tree.backCutDepth - 0.84) * 2.5);
      tree.fallHold = 0.34 + (1 - tree.hingeIntegrity) * 0.12;
      tree.fallTwist = 0;
      this.showToast('TIMBER!! Watch her come down!', 'good');
    }

    syncTrunkCutVisuals(tree);

    this.beginLiveFallRecord(tree, severedHinge);

    // A short look at the open kerf, then the replay camera takes the fall.
    const fallH = tree.currentHeight;
    const tx = tree.spec.x + Math.cos(tree.actualFallDirection) * fallH * 0.35;
    const tz = tree.spec.z + Math.sin(tree.actualFallDirection) * fallH * 0.35;
    this.pendingFallReplay = this.fallReplayEnabled ? tree : null;
    this.holdCutViewThen(() => {
      this.pendingFallReplay = null;
      if (this.fallReplayEnabled && (tree.stage === 'falling' || tree.stage === 'fallen')) {
        this.beginFallReplay(tree);
        return;
      }
      this.cameraCtrl.focusOn(
        new THREE.Vector3(tx, fallH * 0.22, tz),
        Math.max(25, fallH * 1.38),
        1.05,
        tree.actualFallDirection + Math.PI * 0.52
      );
    }, 0.4);

    this.emitHUD();
  }

  /**
   * Boughs driven through the soil on impact are already broken. They are not
   * left as limbing work in front of the bucking cuts.
   * Leaf cards are ignored: their bounds include the clear part of the texture
   * and dip through the ground even when the limb itself is in the air.
   */
  private breakGroundClippedBoughs(tree: TreeRuntime): number {
    const site = this.currentContract?.site;
    if (!site) return 0;
    tree.trunkPivot.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();
    const center = new THREE.Vector3();
    let broken = 0;
    for (const b of tree.branches) {
      if (b.pruned) continue;
      if (!this.boughWoodWorldBox(b, box, corner)) continue;
      box.getCenter(center);
      const groundY = getTerrainHeight(center.x, center.z, site);
      if (box.min.y >= groundY - 0.08) continue;
      b.pruned = true;
      b.cutProgress = 1;
      b.collarRing.visible = false;
      b.colliderMesh.visible = false;
      if (b.hazardFlag) b.hazardFlag.visible = false;
      leaveLimbStub(b, tree);
      b.meshGroup.visible = false;
      broken++;
      if (this.cuttingBranch?.id === b.id) {
        this.cuttingBranch = null;
        this.audio.setSawActive('none');
      }
    }
    return broken;
  }

  /** World bounds of the woody limb, without foliage cards or the saw collider. */
  private boughWoodWorldBox(branch: BranchData, target: THREE.Box3, corner: THREE.Vector3): boolean {
    let any = false;
    branch.meshGroup.updateWorldMatrix(true, true);
    branch.meshGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      if (mesh === branch.colliderMesh) return;
      const data = mesh.userData;
      if (data?.isBotanicalSprig || data?.isBotanicalTwig) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      if (!bounds) return;
      const xs = [bounds.min.x, bounds.max.x];
      const ys = [bounds.min.y, bounds.max.y];
      const zs = [bounds.min.z, bounds.max.z];
      for (const x of xs) {
        for (const y of ys) {
          for (const z of zs) {
            corner.set(x, y, z).applyMatrix4(mesh.matrixWorld);
            if (!any) {
              target.min.copy(corner);
              target.max.copy(corner);
              any = true;
            } else {
              target.expandByPoint(corner);
            }
          }
        }
      }
    });
    return any;
  }

  private collectLandingReadouts(): GameHUDState['landingReadouts'] {
    const rows: GameHUDState['landingReadouts'] = [];
    for (const tree of this.trees) {
      if (tree.landingDistanceM === null || !tree.landingKind || !tree.spec.dropZone) continue;
      rows.push({
        treeId: tree.spec.id,
        speciesName: tree.speciesSpec.name,
        zoneLabel: tree.spec.dropZone.label ?? 'drop zone',
        kind: tree.landingKind,
        distanceM: tree.landingDistanceM,
      });
    }
    return rows;
  }

  private clearLandingMarkers(): void {
    for (const group of this.landingMarkerGroups) {
      disposeSceneResources(group);
      this.scene.remove(group);
    }
    this.landingMarkerGroups = [];
  }

  private landingMarkerColor(kind: LandingKind): string {
    if (kind === 'clean') return '#34d399';
    if (kind === 'safe_miss') return '#fbbf24';
    return '#f87171';
  }

  /** Draw the scored stem midpoint, the drop-zone center, and the gap between them. */
  private showLandingMarkers(
    tree: TreeRuntime,
    midX: number,
    midZ: number,
    kind: LandingKind
  ): void {
    const zone = tree.spec.dropZone;
    const site = this.currentContract?.site;
    if (!zone || !site) return;

    this.landingMarkerGroups = this.landingMarkerGroups.filter((group) => {
      if (group.userData.treeId !== tree.spec.id) return true;
      disposeSceneResources(group);
      this.scene.remove(group);
      return false;
    });

    const color = this.landingMarkerColor(kind);
    const group = new THREE.Group();
    group.userData.treeId = tree.spec.id;
    const groundY = (x: number, z: number) => getTerrainHeight(x, z, site) + 0.12;

    const pip = (x: number, z: number, radius: number) => {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(radius * 0.45, radius, 20),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: false,
        })
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(x, groundY(x, z), z);
      mesh.renderOrder = 12;
      group.add(mesh);
    };
    pip(zone.x, zone.z, 0.42);
    pip(midX, midZ, 0.55);

    const dx = midX - zone.x;
    const dz = midZ - zone.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.08) {
      const line = new THREE.Mesh(
        new THREE.PlaneGeometry(dist, 0.09),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: false,
        })
      );
      line.rotation.x = -Math.PI / 2;
      line.rotation.z = -Math.atan2(dz, dx);
      line.position.set((zone.x + midX) * 0.5, (groundY(zone.x, zone.z) + groundY(midX, midZ)) * 0.5, (zone.z + midZ) * 0.5);
      line.renderOrder = 12;
      group.add(line);
    }

    markSkipScreenFx(group, { isOverlay: true });
    this.scene.add(group);
    this.landingMarkerGroups.push(group);
  }

  private syncLandingMarkerVisibility(): void {
    const hide =
      this.screen !== 'playing' && this.screen !== 'debrief'
        ? true
        : this.fallReplay !== null || this.recordedPlayback !== null;
    for (const group of this.landingMarkerGroups) {
      group.visible = !hide;
    }
  }

  private evaluateFallOutcome(tree: TreeRuntime): void {
    const contract = this.currentContract;
    if (!contract) return;

    const dx = Math.cos(tree.actualFallDirection);
    const dz = Math.sin(tree.actualFallDirection);
    const h = tree.currentHeight;
    const hasTopCrown = tree.topCutsCompleted === 0;

    // 1. Check hazard collisions along the entire fallen trunk + crown footprint!
    const hitHazards: string[] = [];
    for (const haz of contract.hazards) {
      let hit = false;
      for (let s = 2; s <= 12; s++) {
        const dist = (s / 12) * h;
        const px = tree.spec.x + dx * dist;
        const pz = tree.spec.z + dz * dist;
        // Wider canopy radius near upper half of tree (narrower once pieced down to a spar!)
        const treeWidthAtS = s > 6 ? (hasTopCrown ? 2.1 : 1.05) : 0.85;
        if (Math.hypot(px - haz.x, pz - haz.z) < haz.radius + treeWidthAtS * 0.55) {
          hit = true;
          break;
        }
      }
      if (hit) {
        hitHazards.push(haz.label);
      }
    }
    if (contract.isSandbox || contract.isQuickFell) {
      for (const label of protectedStemLabels(
        contract.site,
        contract.hazards,
        tree.spec.x,
        tree.spec.z,
        h,
        tree.actualFallDirection
      )) {
        if (!hitHazards.includes(label)) hitHazards.push(label);
      }
    }
    tree.hitHazards = hitHazards;

    // 2. Check Drop Zone accuracy with the same allowance the aim preview uses.
    if (tree.spec.dropZone) {
      const landing = measureFallLanding(
        tree.spec.x,
        tree.spec.z,
        h,
        tree.actualFallDirection,
        tree.spec.dropZone
      );
      tree.landedInDropZone = landing.fits;
      tree.landingDistanceM = landing.distanceM;
      tree.landingKind = classifyLanding(landing.fits, hitHazards.length > 0);
      this.showLandingMarkers(tree, landing.midX, landing.midZ, tree.landingKind);
    } else {
      tree.landedInDropZone = hitHazards.length === 0;
      tree.landingDistanceM = null;
      tree.landingKind = hitHazards.length > 0 ? 'property_hit' : null;
    }

    if (hitHazards.length > 0) {
      for (const r of tree.buckRings) r.ringMesh.visible = false;
      const proximity =
        tree.landingDistanceM !== null
          ? ` ${landingReadoutSentence('property_hit', tree.landingDistanceM)}`
          : '';
      this.showToast(`Impact! Damaged: ${hitHazards.join(', ')}.${proximity}`, 'danger');
      this.audio.playWarningBuzz();
      this.beginProtectedObjectFailure(tree);
      this.holdResultCardAfterImpact(tree);
      return;
    }

    if (this.jobFailed) return;

    const showBuckRings = this.treeRequiresBuck(tree);
    for (const r of tree.buckRings) {
      r.ringMesh.visible = showBuckRings;
    }

    if (tree.landingKind && tree.landingDistanceM !== null) {
      this.showToast(landingReadoutSentence(tree.landingKind, tree.landingDistanceM), tree.landingKind === 'clean' ? 'good' : 'info');
      if (tree.landingKind === 'clean') this.audio.playSuccessChime();
    } else if (tree.landedInDropZone) {
      this.showToast('Bullseye drop! Right in the drop zone!', 'good');
      this.audio.playSuccessChime();
    } else {
      this.showToast('Safe drop—nothing hit, but a bit outside the drop zone.', 'info');
    }

    // If bucking is required on this tree, prompt & enable bucking
    if (tree.spec.requireBucking && contract.unlockedTools.includes('buck')) {
      this.activeTool = 'buck';
      this.focusCameraForCurrentState(false);
    } else {
      tree.completed = true;
      this.checkContractCompletion();
      this.lingerOnFinishedTree(tree.spec.id);
    }
    if (this.contractFinished) this.holdResultCardAfterImpact(tree);
    this.emitHUD();
  }

  private checkIfAimHitsHazard(tree: TreeRuntime, angle: number): boolean {
    const contract = this.currentContract;
    if (!contract) return false;
    if (
      (contract.isSandbox || contract.isQuickFell) &&
      protectedStemLabels(contract.site, contract.hazards, tree.spec.x, tree.spec.z, tree.currentHeight, angle)
        .length > 0
    ) {
      return true;
    }
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const h = tree.currentHeight;
    const hasTopCrown = tree.topCutsCompleted === 0;
    for (const haz of contract.hazards) {
      for (let s = 2; s <= 12; s++) {
        const dist = (s / 12) * h;
        const px = tree.spec.x + dx * dist;
        const pz = tree.spec.z + dz * dist;
        const w = s > 6 ? (hasTopCrown ? 1.85 : 0.95) : 0.75;
        if (Math.hypot(px - haz.x, pz - haz.z) < haz.radius + w * 0.55) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * The fall path must not open already sitting in the landing. A tree that
   * leans out of the zone starts pointed along that lean. A tree whose lean
   * already matches the landing is parked off to one side, clear of hazards
   * when one side is safe, so the player has to aim it in.
   */
  private parkFallPathOffTheLanding(tree: TreeRuntime): void {
    const zone = tree.spec.dropZone?.angle;
    if (zone === undefined || tree.spec.task === 'prune_only') return;
    const leanOff = Math.atan2(
      Math.sin(tree.spec.leanAngle - zone),
      Math.cos(tree.spec.leanAngle - zone)
    );
    let aim = tree.spec.leanAngle;
    if (Math.abs(leanOff) <= 0.42) {
      const preferred =
        leanOff > 0.08 ? 1 : leanOff < -0.08 ? -1 : tree.spec.seed % 2 === 0 ? 1 : -1;
      // About 50° off the landing, stepping wider or narrower to stay out of hazards.
      const magnitudes = [0.85, 0.7, 1.05, 0.58, 1.25, 1.5];
      let parked: number | null = null;
      for (const mag of magnitudes) {
        for (const sign of [preferred, -preferred]) {
          const candidate = zone + sign * mag;
          if (this.checkIfAimInDropZone(tree, candidate)) continue;
          if (this.checkIfAimHitsHazard(tree, candidate)) continue;
          parked = candidate;
          break;
        }
        if (parked !== null) break;
      }
      aim = parked ?? zone + preferred * 0.85;
    }
    tree.aimAngle = aim;
    tree.actualFallDirection = aim;
  }

  private checkIfAimInDropZone(tree: TreeRuntime, angle: number): boolean {
    if (!tree.spec.dropZone) return true;
    return fallFitsDropZone(tree.spec.x, tree.spec.z, tree.currentHeight, angle, tree.spec.dropZone);
  }

  /** A felled stem crossed a house, fence, gazebo, sapling, or other protected object. */
  private beginProtectedObjectFailure(tree: TreeRuntime): void {
    tree.completed = true;
    if (this.jobFailed) return;
    this.jobFailed = true;
    this.contractFinished = true;
    this.completionDelay = 0;
    // Crash tail plus a short silence, then the fail card replaces the job.
    this.failureDelay = SILENCE_AFTER_IMPACT_SECONDS;
    this.cuttingBranch = null;
    this.cuttingBuck = null;
    this.cuttingTopCut = null;
    this.cuttingTrunkStage = 'none';
    this.isLeftDown = false;
    this.audio.setSawActive('none');
  }

  private joinLabels(labels: string[]): string {
    const named = labels.map((label) => `the ${label}`);
    if (named.length === 0) return 'protected property';
    if (named.length === 1) return named[0];
    if (named.length === 2) return `${named[0]} and ${named[1]}`;
    return `${named.slice(0, -1).join(', ')}, and ${named[named.length - 1]}`;
  }

  private presentJobFailure(): void {
    const contract = this.currentContract;
    if (!contract || this.screen === 'debrief') return;
    this.failureDelay = 0;

    const strikes = this.trees.filter((t) => t.hitHazards.length > 0);
    const failureSummary =
      strikes.length === 0
        ? 'A felled tree struck protected property.'
        : strikes
            .map((t) => `Your ${t.speciesSpec.name} fell across ${this.joinLabels(t.hitHazards)}.`)
            .join(' ');

    this.debriefData = {
      success: false,
      failed: true,
      failureSummary,
      stars: 0,
      accuracyScore: 0,
      safetyBonus: 0,
      timberValue: 0,
      totalEarned: 0,
      penalties: strikes.flatMap((t) => t.hitHazards.map((h) => `${t.speciesSpec.name} struck ${h}`)),
      highlights: [],
      hasNextContract: false,
      landings: this.collectLandingReadouts().map((row) => ({
        speciesName: row.speciesName,
        zoneLabel: row.zoneLabel,
        kind: row.kind,
        distanceM: row.distanceM,
      })),
    };

    this.audio.setSawActive('none');
    this.audio.setChainsawSelected(false);
    this.audio.clearImpactSilence();
    if (contract.isQuickFell) {
      this.presentQuickFellAfterFall();
      return;
    }
    this.screen = 'debrief';
    this.emitHUD();
  }

  /** Keep the result card off until the crash has rung out and a short silence has passed. */
  private holdResultCardAfterImpact(tree: TreeRuntime): void {
    const crashTail = fallCrashTailSeconds(tree.speciesSpec, tree.currentHeight, tree.baseRadius);
    const hold = resultCardHoldAfterImpactSeconds(
      tree.speciesSpec,
      tree.currentHeight,
      tree.baseRadius
    );
    if (this.jobFailed) this.failureDelay = Math.max(this.failureDelay, hold);
    else if (this.contractFinished) this.completionDelay = Math.max(this.completionDelay, hold);
    this.audio.holdSilenceAfterCrash(crashTail, SILENCE_AFTER_IMPACT_SECONDS);
  }

  private presentQuickFellAfterFall(): void {
    if (!this.currentContract?.isQuickFell) return;
    this.quickFellAfterFall = true;
    this.quickFellSpeciesPickerOpen = false;
    this.completionDelay = 0;
    this.failureDelay = 0;
    this.audio.setSawActive('none');
    this.audio.setChainsawSelected(false);
    this.audio.clearImpactSilence();
    this.emitHUD();
  }

  private beginLiveFallRecord(tree: TreeRuntime, severedHinge: boolean): void {
    if (this.recordedPlayback) return;
    if (this.liveFallRecord) this.finishLiveFallRecord();
    const start = captureTreeSnapshot(tree);
    this.liveFallRecord = {
      treeId: tree.spec.id,
      severedHinge,
      start,
      samples: [captureFallSample(tree, 0, [])],
      simTime: 0,
      impactIndex: -1,
    };
  }

  private brokenBranchIdsSinceFallStart(tree: TreeRuntime, start: FallTreeSnapshot): string[] {
    const wasPruned = new Set(start.branches.filter((b) => b.pruned).map((b) => b.id));
    return tree.branches.filter((b) => b.pruned && !wasPruned.has(b.id)).map((b) => b.id);
  }

  private captureLiveFallFrame(simDt: number): void {
    const live = this.liveFallRecord;
    if (!live) return;
    const tree = this.trees.find((t) => t.spec.id === live.treeId);
    if (!tree) {
      this.liveFallRecord = null;
      return;
    }
    live.simTime += simDt;
    const broken = this.brokenBranchIdsSinceFallStart(tree, live.start);
    live.samples.push(captureFallSample(tree, live.simTime, broken));
    if (tree.fallImpacted && live.impactIndex < 0) live.impactIndex = live.samples.length - 1;
    if (tree.stage === 'fallen' || tree.stage === 'bucked') this.finishLiveFallRecord();
  }

  private finishLiveFallRecord(): void {
    const live = this.liveFallRecord;
    this.liveFallRecord = null;
    if (!live || live.samples.length === 0) return;
    const tree = this.trees.find((t) => t.spec.id === live.treeId);
    this.fallRecordings = this.fallRecordings.filter((rec) => rec.treeId !== live.treeId);
    this.fallRecordings.push({
      treeId: live.treeId,
      severedHinge: live.severedHinge,
      currentHeight: tree?.currentHeight ?? live.start.currentHeight,
      start: live.start,
      samples: live.samples,
      impactIndex: live.impactIndex,
    });
    this.presentAfterFallIfReady();
  }

  /** Debrief waits until the fall recording is closed, so Watch Again has the samples. */
  private presentAfterFallIfReady(): void {
    if (this.fallReplay || this.liveFallRecord || this.recordedPlayback) return;
    if (this.screen !== 'playing') return;
    if (this.jobFailed && this.failureDelay <= 0) {
      this.presentJobFailure();
      return;
    }
    if (!this.contractFinished || this.completionDelay > 0) return;
    if (this.currentContract?.isQuickFell) {
      if (!this.quickFellAfterFall) this.presentQuickFellAfterFall();
      return;
    }
    this.finalizeContractDebrief();
  }

  private beginRecordedFallPlayback(index: number): void {
    const playback = this.recordedPlayback;
    if (!playback) return;
    const recording = playback.recordings[index];
    if (!recording || recording.samples.length === 0) {
      this.finishRecordedPlayback();
      return;
    }
    for (const snapshot of playback.restore) {
      const restored = this.trees.find((t) => t.spec.id === snapshot.treeId);
      if (restored) restoreTreeSnapshot(restored, snapshot, this.scene);
    }
    const tree = this.trees.find((t) => t.spec.id === recording.treeId);
    if (!tree) {
      this.finishRecordedPlayback();
      return;
    }
    playback.index = index;
    playback.clock = 0;
    playback.holdLeft = 0;
    playback.impactFired = false;
    prepareTreeForRecordedFall(tree, recording);
    this.activeTreeId = tree.spec.id;
    this.audio.stopTreeFallSound();
    this.audio.startTreeFallSound(
      tree.speciesSpec,
      tree.currentHeight,
      recording.severedHinge,
      tree.baseRadius
    );
    this.cutAdmire = null;
    this.pendingFallReplay = null;
    this.beginFallReplay(tree);
    this.emitHUD();
  }

  private updateRecordedPlayback(dt: number): void {
    const playback = this.recordedPlayback;
    if (!playback) return;
    const recording = playback.recordings[playback.index];
    const tree = recording ? this.trees.find((t) => t.spec.id === recording.treeId) : null;
    if (!recording || !tree || recording.samples.length === 0) {
      this.finishRecordedPlayback();
      return;
    }
    const lastT = recording.samples[recording.samples.length - 1].t;
    if (playback.clock < lastT) {
      playback.clock = Math.min(lastT, playback.clock + dt * FALL_REPLAY_TIME_SCALE);
      const sample = sampleFallRecording(recording, playback.clock);
      applyFallSample(tree, sample);
      hideBrokenBranches(tree, sample.brokenBranchIds);
      if (sample.fallImpacted && !playback.impactFired) {
        playback.impactFired = true;
        this.playRecordedFallImpact(tree);
      } else if (!sample.fallImpacted) {
        this.audio.updateTreeFallSound(sample.fallAngle, sample.fallVelocity, dt * FALL_REPLAY_TIME_SCALE);
      }
      return;
    }
    playback.holdLeft += dt;
    if (playback.holdLeft < FALL_REPLAY_HOLD_SECONDS) return;
    this.audio.stopTreeFallSound();
    this.endFallReplay(false);
    if (playback.index + 1 < playback.recordings.length) {
      this.beginRecordedFallPlayback(playback.index + 1);
      return;
    }
    this.finishRecordedPlayback();
  }

  private playRecordedFallImpact(tree: TreeRuntime): void {
    const fallH = tree.currentHeight;
    const weightScale = fallH / 20;
    this.audio.playTimberCrash(fallH, tree.speciesSpec, tree.baseRadius);
    this.cameraCtrl.triggerShake(0.45 * weightScale);
    this.particles.spawnTimberImpact(
      new THREE.Vector3(tree.spec.x, 0, tree.spec.z),
      tree.actualFallDirection,
      fallH,
      tree.speciesSpec.foliageColors,
      {
        id: tree.speciesSpec.id,
        category: tree.speciesSpec.category,
        autumnFoliage: tree.spec.autumnFoliage,
      }
    );
  }

  private finishRecordedPlayback(): void {
    const playback = this.recordedPlayback;
    if (!playback) return;
    this.recordedPlayback = null;
    this.audio.stopTreeFallSound();
    this.endFallReplay(false);
    for (const snapshot of playback.restore) {
      const tree = this.trees.find((t) => t.spec.id === snapshot.treeId);
      if (tree) restoreTreeSnapshot(tree, snapshot, this.scene);
    }
    this.particles.setLooseTimberFrozen(false);
    this.particles.clearTransientFx();
    this.screen = playback.returnScreen;
    if (this.currentContract?.isQuickFell && playback.returnScreen === 'playing') {
      this.quickFellAfterFall = true;
    }
    this.focusCameraForCurrentState(false);
    this.emitHUD();
  }

  private checkContractCompletion(): void {
    if (!this.currentContract || this.contractFinished || this.pendingTreeCount > 0) return;

    const allDone = this.trees.every((t) => {
      if (requiresHazardPrune(t.spec.task)) {
        return t.prunedTargetCount >= t.spec.hazardBranches;
      }
      if (t.spec.requireBucking) return t.stage === 'bucked';
      // Outcome is scored at impact, while the stem is still bouncing in 'falling'.
      // A no-buck fell is done once that evaluation marks the tree complete.
      return t.completed || t.stage === 'fallen' || t.stage === 'bucked';
    });

    if (allDone) {
      this.contractFinished = true;
      this.completionDelay = this.currentContract.isQuickFell ? 0.85 : 1.65;
    }
  }

  private finalizeContractDebrief(): void {
    const contract = this.currentContract;
    if (!contract) return;

    let accuracyPoints = 100;
    let safetyBonus = 150;
    let timberValue = 0;
    const penalties: string[] = [];
    const highlights: string[] = [];
    let anyHazardHit = false;

    for (const t of this.trees) {
      // Hazard-limb scoring applies only to pruning jobs. Fell targets may be pruned to shift lean.
      if (requiresHazardPrune(t.spec.task) && t.spec.hazardBranches > 0) {
        if (t.prunedTargetCount >= t.spec.hazardBranches) {
          highlights.push(`Cleared all ${t.spec.hazardBranches} hazard limbs on ${t.speciesSpec.name}`);
        } else {
          const missed = t.spec.hazardBranches - t.prunedTargetCount;
          accuracyPoints -= missed * 12;
          penalties.push(`Left ${missed} hazard branch(es) unpruned on ${t.speciesSpec.name}`);
        }
      }
      // Keeping healthy limbs intact is a pruning-job rule. Felling jobs may take any limb that corrects lean.
      if (t.spec.task === 'prune_only' && t.prunedHealthyPenaltyCount > 0) {
        accuracyPoints -= t.prunedHealthyPenaltyCount * 10;
        safetyBonus = Math.max(0, safetyBonus - t.prunedHealthyPenaltyCount * 35);
        penalties.push(`Cut ${t.prunedHealthyPenaltyCount} healthy branch(es) (not hazard limbs)`);
      }
      if (t.buckedOutOfOrder) {
        accuracyPoints -= 12;
        safetyBonus = Math.max(0, safetyBonus - 40);
        penalties.push(`Bucked ${t.speciesSpec.name} from the butt while the stem was still suspended`);
      }

      // Felling evaluation
      if (t.spec.task !== 'prune_only') {
        if (t.hitHazards.length > 0) {
          anyHazardHit = true;
          accuracyPoints -= 40;
          safetyBonus = 0;
          penalties.push(`${t.speciesSpec.name} struck: ${t.hitHazards.join(', ')}`);
        } else if (t.landedInDropZone) {
          const proximity =
            t.landingDistanceM !== null ? ` · stem sat ${t.landingDistanceM.toFixed(1)} m from center` : '';
          highlights.push(
            `Clean landing in ${t.spec.dropZone?.label ?? 'drop zone'} (${t.speciesSpec.name})${proximity}`
          );
        } else {
          accuracyPoints -= 18;
          const proximity =
            t.landingDistanceM !== null ? ` · stem sat ${t.landingDistanceM.toFixed(1)} m from center` : '';
          penalties.push(`${t.speciesSpec.name} safe miss outside the drop zone${proximity}`);
        }

        if (t.hingeIntegrity > 0.75) {
          highlights.push(`Clean hinge control on ${t.speciesSpec.name}`);
        } else if (t.hingeIntegrity === 0) {
          accuracyPoints -= 15;
          penalties.push(`Severed holding hinge on ${t.speciesSpec.name}`);
        }

        if (t.standingTopCuts.length > 0 && t.topCutsCompleted >= t.standingTopCuts.length && t.hitHazards.length === 0) {
          highlights.push(`Pieced down ${t.speciesSpec.name} spar cleanly to fit landing pocket`);
        }

        const logValue = Math.round(
          t.spec.height * t.speciesSpec.timberValuePerMeter * (0.55 + (t.buckedCount / Math.max(1, t.totalBuckCuts)) * 0.45) +
            t.limbedCount * 12
        );
        if (t.limbedCount > 0 && t.buckedCount > 0) {
          highlights.push(`Limbed & bucked clean ${t.speciesSpec.name} sawlogs`);
        }
        timberValue += logValue;
      }
    }

    accuracyPoints = Math.max(0, Math.min(100, Math.round(accuracyPoints)));
    if (anyHazardHit) {
      this.jobFailed = true;
      this.contractFinished = true;
      this.presentJobFailure();
      return;
    }
    const success = true;
    let stars = 1;
    if (accuracyPoints >= 85) stars = 3;
    else if (accuracyPoints >= 65) stars = 2;

    const totalEarned = Math.max(
      100,
      Math.round(contract.basePayout * (accuracyPoints / 100) + safetyBonus + timberValue * 0.25)
    );

    if (!contract.isSandbox && !contract.isQuickFell) {
      const prev = this.completedContracts[contract.id];
      if (!prev || stars > prev.stars || accuracyPoints > prev.score) {
        this.completedContracts[contract.id] = {
          stars: Math.max(stars, prev?.stars ?? 0),
          score: Math.max(accuracyPoints, prev?.score ?? 0),
          earnings: Math.max(totalEarned, prev?.earnings ?? 0),
        };
      }
      this.totalEarnings += totalEarned;

      const gateId = LEVEL_GATE_CONTRACT_IDS[contract.difficulty];
      if (gateId && contract.id === gateId && this.completedContracts[contract.id]) {
        const newLevel = Math.max(this.playerLevel, contract.difficulty);
        if (newLevel > this.playerLevel) {
          this.playerLevel = newLevel;
          highlights.push(
            `Arborist Level ${newLevel} — all Level ${newLevel} jobs unlocked on the Job Board!`
          );
        }
      }

      this.saveProgress();
    }

    const nextUnlocked = findNextUnlockedJob(
      this.completedContracts,
      this.playerLevel,
      contract.isSandbox ? undefined : contract.id
    );
    this.debriefData = {
      success,
      stars,
      accuracyScore: accuracyPoints,
      safetyBonus,
      timberValue,
      totalEarned,
      penalties,
      highlights,
      hasNextContract: !contract.isSandbox && nextUnlocked !== undefined,
      landings: this.collectLandingReadouts().map((row) => ({
        speciesName: row.speciesName,
        zoneLabel: row.zoneLabel,
        kind: row.kind,
        distanceM: row.distanceM,
      })),
    };

    this.screen = 'debrief';
    this.audio.clearImpactSilence();
    if (stars >= 2) this.audio.playSuccessChime();
    this.emitHUD();
  }

  private showToast(text: string, tone: 'info' | 'good' | 'warn' | 'danger'): void {
    this.toastCounter++;
    this.currentToast = { text: localizeControlCopy(text), tone, id: this.toastCounter };
    this.toastExpireAt = this.elapsed + 3.8;
    this.emitHUD();
  }

  private updateCutting(dt: number): void {
    if (this.jobFailed) {
      this.cuttingBranch = null;
      this.cuttingBuck = null;
      this.cuttingTopCut = null;
      this.cuttingTrunkStage = 'none';
      this.audio.setSawActive('none');
      return;
    }
    const activeTree = this.getActiveTree();

    // 1. Active Branch Pruning (standing) OR Ground Limbing (fallen!)
    if (this.cuttingBranch && this.isLeftDown && (this.activeTool === 'prune' || this.activeTool === 'buck')) {
      const b = this.cuttingBranch;
      const tree = this.trees.find((t) => t.spec.id === b.treeId);
      if (!tree || b.pruned) {
        this.cuttingBranch = null;
        this.audio.setSawActive('none');
        return;
      }

      const isGroundLimbing = tree.stage === 'fallen';
      const cutRate = isGroundLimbing
        ? 2.85 / tree.speciesSpec.woodDensity
        : 0.95 / (tree.speciesSpec.woodDensity * (0.7 + b.radius * 2.2));
      b.cutProgress = Math.min(1, b.cutProgress + cutRate * dt);
      this.audio.setSawActive(
        isGroundLimbing ? 'chainsaw' : 'prune',
        (isGroundLimbing ? 1.0 : 0.8) + b.cutProgress * 0.45,
        isGroundLimbing ? tree.speciesSpec.woodDensity * 0.85 : 1
      );

      // Sawdust spray right at branch collar!
      if (Math.random() < 0.65) {
        const collarPos = new THREE.Vector3();
        b.collarRing.getWorldPosition(collarPos);
        this.particles.spawnSawdust(
          collarPos,
          isGroundLimbing
            ? new THREE.Vector3(0, 1.0, 0)
            : b.worldDirection.clone().add(new THREE.Vector3(0, 0.3, 0)),
          tree.speciesSpec.sapwoodColor,
          2
        );
      }

      if (this.cursorProgressCb) {
        this.cursorProgressCb(
          true,
          this.pointerScreen.x,
          this.pointerScreen.y,
          b.cutProgress,
          isGroundLimbing
            ? 'Limbing Fallen Bough...'
            : b.isTarget
              ? 'Pruning Hazard Limb'
              : tree.spec.task === 'prune_only'
                ? 'Caution: Healthy Limb!'
                : 'Pruning Limb',
          isGroundLimbing || b.isTarget || tree.spec.task !== 'prune_only' ? 'good' : 'warn'
        );
      }

      if (b.cutProgress >= 1) {
        const previouslyBlocked = isGroundLimbing
          ? tree.buckRings.filter((r) => !r.cutDone && this.getObstructingLimbsForRing(tree, r).length > 0).length
          : 0;

        b.pruned = true;
        b.collarRing.visible = false;
        b.colliderMesh.visible = false;
        if (b.hazardFlag) b.hazardFlag.visible = false;
        this.releaseHazardBranch(b.meshGroup);
        this.audio.setSawActive('none');
        this.audio.playBranchSnap();

        leaveLimbStub(b, tree);
        this.particles.dissolveLimb(
          b.meshGroup,
          tree.speciesSpec.foliageColors,
          tree.speciesSpec.sapwoodColor,
          {
            id: tree.speciesSpec.id,
            category: tree.speciesSpec.category,
            deadwood: b.reason === 'deadwood' || (b.isTarget && tree.spec.task === 'prune_only'),
            autumnFoliage: tree.spec.autumnFoliage,
          }
        );

        if (isGroundLimbing) {
          tree.limbedCount++;
          const nowBlocked = tree.buckRings.filter(
            (r) => !r.cutDone && this.getObstructingLimbsForRing(tree, r).length > 0
          ).length;
          if (nowBlocked < previouslyBlocked) {
            if (nowBlocked === 0) {
              this.showToast('Crown limbed clean! All sawlog cuts are now clear to buck.', 'good');
              this.audio.playSuccessChime();
            } else {
              this.showToast('Sawlog cut uncovered! Slice the golden ring.', 'good');
            }
          }
        } else {
          recomputeTreeLean(tree);

          if (b.isTarget && requiresHazardPrune(tree.spec.task)) {
            tree.prunedTargetCount++;
            const remaining = Math.max(0, tree.spec.hazardBranches - tree.prunedTargetCount);
            if (remaining === 0) {
              tree.completed = true;
              this.showToast(`${tree.speciesSpec.name} crown cleanly pruned!`, 'good');
              this.audio.playSuccessChime();
              this.checkContractCompletion();
              this.lingerOnFinishedTree(tree.spec.id);
            } else {
              this.showToast(`Clean collar cut! ${remaining} hazard limb(s) left on this tree.`, 'good');
            }
          } else if (requiresHazardPrune(tree.spec.task)) {
            tree.prunedHealthyPenaltyCount++;
            this.showToast('Oops — healthy branch! Prune only hazard limbs with amber flags.', 'warn');
            this.audio.playWarningBuzz();
          } else {
            if (b.isTarget) tree.prunedTargetCount++;
            this.showToast('Limb removed. Lean updated.', 'good');
          }
        }

        this.cuttingBranch = null;
        if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
        // Continuous hold-and-sweep limbing on fallen trunks!
        if (isGroundLimbing && this.isLeftDown && this.activeTool === 'buck') {
          this.handlePointerHover();
          if (this.hoveredBranch && !this.hoveredBranch.pruned) {
            const nextTree = this.trees.find((t) => t.spec.id === this.hoveredBranch?.treeId);
            if (nextTree?.stage === 'fallen') {
              this.cuttingBranch = this.hoveredBranch;
              this.audio.setSawActive('chainsaw', 1.02, nextTree.speciesSpec.woodDensity * 0.85);
            }
          }
        }
        this.emitHUD();
      }
      return;
    }

    // 2. Active Chainsaw Face Notch / Back Cut
    if (this.cuttingTrunkStage !== 'none' && this.isLeftDown && activeTree) {
      const density = activeTree.speciesSpec.woodDensity;
      const radiusFactor = 0.72 + activeTree.baseRadius * 0.85;

      if (this.cuttingTrunkStage === 'notch' && activeTree.stage === 'aimed') {
        const rate = 0.24 / (density * radiusFactor);
        activeTree.notchDepth = Math.min(0.52, activeTree.notchDepth + rate * dt);
        activeTree.notchCutoutGroup.visible = true;
        syncTrunkCutVisuals(activeTree);

        this.audio.setSawActive('chainsaw', 0.85 + activeTree.notchDepth * 1.1, density);

        if (Math.random() < 0.75) {
          const p = new THREE.Vector3(
            activeTree.spec.x + activeTree.cutCenterXZ.x + Math.cos(activeTree.aimAngle) * activeTree.cutRadius * 0.92,
            activeTree.cutHeight + activeTree.cutTopY - 0.12,
            activeTree.spec.z + activeTree.cutCenterXZ.y + Math.sin(activeTree.aimAngle) * activeTree.cutRadius * 0.92
          );
          this.particles.spawnSawdust(
            p,
            new THREE.Vector3(Math.cos(activeTree.aimAngle), 0.35, Math.sin(activeTree.aimAngle)),
            activeTree.speciesSpec.heartwoodColor,
            3
          );
        }

        if (this.cursorProgressCb) {
          const inSweet = activeTree.notchDepth >= 0.24 && activeTree.notchDepth <= 0.38;
          this.cursorProgressCb(
            true,
            this.pointerScreen.x,
            this.pointerScreen.y,
            activeTree.notchDepth / 0.52,
            inSweet ? 'Release Now! (Sweet Spot)' : activeTree.notchDepth > 0.38 ? 'Too Deep!' : 'Cutting Face Notch...',
            inSweet ? 'good' : activeTree.notchDepth > 0.38 ? 'danger' : 'info'
          );
        }
      } else if (
        this.cuttingTrunkStage === 'backcut' &&
        (activeTree.stage === 'notched' || activeTree.stage === 'hinge_ready')
      ) {
        const rate = 0.36 / (density * radiusFactor);
        activeTree.backCutDepth = Math.min(1.0, activeTree.backCutDepth + rate * dt);
        activeTree.backCutGroup.visible = true;
        syncTrunkCutVisuals(activeTree);

        this.audio.setSawActive('chainsaw', 1.05 + activeTree.backCutDepth * 0.6, density);

        if (Math.random() < 0.75) {
          const p = new THREE.Vector3(
            activeTree.spec.x + activeTree.cutCenterXZ.x - Math.cos(activeTree.aimAngle) * activeTree.cutRadius * 0.95,
            activeTree.cutHeight + activeTree.cutTopY + 0.07,
            activeTree.spec.z + activeTree.cutCenterXZ.y - Math.sin(activeTree.aimAngle) * activeTree.cutRadius * 0.95
          );
          this.particles.spawnSawdust(
            p,
            new THREE.Vector3(-Math.cos(activeTree.aimAngle), 0.3, -Math.sin(activeTree.aimAngle)),
            activeTree.speciesSpec.sapwoodColor,
            3
          );
        }

        const forwardPull = this.computeForwardPull(activeTree);
        const hasWedge = this.currentContract?.unlockedTools.includes('wedge') ?? false;
        const tipThreshold = hasWedge ? -0.05 : -0.15;

        if (this.cursorProgressCb) {
          const needsAssist = forwardPull < tipThreshold;
          const label =
            activeTree.backCutDepth > 0.9
              ? 'DANGER: Severing Hinge!'
              : needsAssist && activeTree.backCutDepth > 0.74
                ? hasWedge
                  ? 'Back-Leaning! Use Wedge!'
                  : 'Back-Leaning! Prune Limbs First!'
                : 'Cutting Back Hinge...';
          this.cursorProgressCb(
            true,
            this.pointerScreen.x,
            this.pointerScreen.y,
            activeTree.backCutDepth,
            label,
            activeTree.backCutDepth > 0.9 ? 'danger' : needsAssist && activeTree.backCutDepth > 0.74 ? 'warn' : 'good'
          );
        }

        // Tip threshold around 0.82 (10-15% holding hinge remaining!)
        if (activeTree.backCutDepth >= 0.82 && activeTree.backCutDepth < 0.94) {
          if (forwardPull >= tipThreshold) {
            this.initiateTreeFall(activeTree, false);
            if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
            return;
          } else if (activeTree.stage !== 'hinge_ready') {
            activeTree.stage = 'hinge_ready';
            activeTree.backCutDepth = 0.83;
            this.cuttingTrunkStage = 'none';
            this.isLeftDown = false;
            this.audio.setSawActive('none');
            if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
            if (hasWedge) {
              this.showToast('Tree sits back on the saw! Switch to the Wedge tool and tap to tip it forward!', 'warn');
            } else {
              this.showToast('Tree leans back! Prune back-side limbs first, or hold Left-Click to push through.', 'warn');
            }
            this.emitHUD();
            return;
          }
        }

        // Severed hinge if player forces past 94%!
        if (activeTree.backCutDepth >= 0.94) {
          this.initiateTreeFall(activeTree, true);
          if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
          return;
        }
      }
      return;
    }

    // 2b. Active Standing Top-Down Piecing Cut (works with Chainsaw #2 or Limb & Buck #4)
    if (
      this.cuttingTopCut &&
      this.isLeftDown &&
      (this.activeTool === 'fell' || this.activeTool === 'buck')
    ) {
      const { tree, cut } = this.cuttingTopCut;
      const rate = 0.92 / tree.speciesSpec.woodDensity;
      cut.cutProgress = Math.min(1, cut.cutProgress + rate * dt);
      this.audio.setSawActive(
        'chainsaw',
        1.15,
        tree.speciesSpec.woodDensity
      );

      const cutWorldPos = new THREE.Vector3();
      cut.ringMesh.getWorldPosition(cutWorldPos);
      if (Math.random() < 0.72) {
        this.particles.spawnSawdust(
          cutWorldPos,
          new THREE.Vector3(0, 0.8, 0),
          tree.speciesSpec.heartwoodColor,
          3
        );
      }

      if (this.cursorProgressCb) {
        this.cursorProgressCb(
          true,
          this.pointerScreen.x,
          this.pointerScreen.y,
          cut.cutProgress,
          `Piecing Down (${tree.topCutsCompleted + 1}/${tree.standingTopCuts.length})...`,
          'good'
        );
      }

      if (cut.cutProgress >= 1) {
        cut.cutDone = true;
        cut.ringMesh.visible = false;
        cut.colliderMesh.visible = false;
        tree.topCutsCompleted++;
        this.audio.setSawActive('none');
        this.audio.playBranchSnap();
        this.cameraCtrl.triggerShake(0.16);

        // Reveal clean growth-ring end-grain top cap on the shortened spar!
        const newTopSeg = tree.segments[cut.startSegmentIndex - 1];
        if (newTopSeg) newTopSeg.topCap.visible = true;

        // Collect all upper trunk segments detached by this top cut
        const detachedGroups: THREE.Object3D[] = [];
        const detachedSegSet = new Set<THREE.Object3D>();
        for (let s = cut.startSegmentIndex; s < tree.segments.length; s++) {
          const seg = tree.segments[s];
          if (seg.detached) continue;
          seg.detached = true;
          seg.bottomCap.visible = true;
          detachedGroups.push(seg.group);
          detachedSegSet.add(seg.group);
        }

        // Mark any branches/crown boughs parented onto the removed upper sections as pruned
        for (const b of tree.branches) {
          if (b.pruned) continue;
          if (b.meshGroup.parent && detachedSegSet.has(b.meshGroup.parent)) {
            b.pruned = true;
            b.collarRing.visible = false;
            b.colliderMesh.visible = false;
            if (b.isTarget) tree.prunedTargetCount++;
          }
        }

        // Tip the severed top round slightly into the clear pocket (away from the shed) & dissolve into chips!
        const dropAngle = tree.spec.dropZone ? tree.spec.dropZone.angle : tree.aimAngle;
        const tipAngle = dropAngle - 0.35;
        const tipDir = new THREE.Vector3(Math.cos(tipAngle), 0, Math.sin(tipAngle));
        this.particles.spawnSawdust(
          cutWorldPos,
          new THREE.Vector3(0, 1.3, 0),
          tree.speciesSpec.heartwoodColor,
          16
        );
        this.particles.addFallingTopSection(
          detachedGroups,
          cutWorldPos,
          tipDir,
          tree.speciesSpec.foliageColors,
          tree.speciesSpec.sapwoodColor,
          {
            id: tree.speciesSpec.id,
            category: tree.speciesSpec.category,
            autumnFoliage: tree.spec.autumnFoliage,
          }
        );

        // Shorten effective spar height -> aim shadow & hazard checks shrink immediately!
        tree.currentHeight = cut.remainingHeight;
        recomputeTreeLean(tree);

        const remainingRounds = tree.standingTopCuts.length - tree.topCutsCompleted;
        if (remainingRounds > 0) {
          this.showToast(
            `Topped to ${Math.round(tree.currentHeight)}m — ${remainingRounds} round left to clear the shed!`,
            'info'
          );
        } else {
          this.showToast(
            `Spar pieced down to ${Math.round(tree.currentHeight)}m — aim shadow fits ${tree.spec.dropZone?.label ?? 'drop zone'}!`,
            'good'
          );
          this.audio.playSuccessChime();
          if (this.activeTool === 'buck') {
            this.activeTool = 'fell';
            this.focusCameraForCurrentState(false);
          }
        }

        this.cuttingTopCut = null;
        if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
        this.emitHUD();
      }
      return;
    }

    // 3. Active Bucking Cut on Fallen Log
    if (this.cuttingBuck && this.isLeftDown && this.activeTool === 'buck') {
      const { tree, ring } = this.cuttingBuck;
      const rate = 1.15 / tree.speciesSpec.woodDensity;
      ring.cutProgress = Math.min(1, ring.cutProgress + rate * dt);
      this.audio.setSawActive('chainsaw', 1.12 + ring.cutProgress * 0.35, tree.speciesSpec.woodDensity);

      if (Math.random() < 0.7) {
        const wp = new THREE.Vector3();
        ring.ringMesh.getWorldPosition(wp);
        this.particles.spawnSawdust(wp, new THREE.Vector3(0, 1, 0), tree.speciesSpec.heartwoodColor, 3);
      }

      if (this.cursorProgressCb) {
        this.cursorProgressCb(
          true,
          this.pointerScreen.x,
          this.pointerScreen.y,
          ring.cutProgress,
          'Bucking Sawlog...',
          'good'
        );
      }

      if (ring.cutProgress >= 1) {
        ring.cutDone = true;
        // Remove the guide ring completely — the stem now physically splits into real sawlogs!
        ring.ringMesh.visible = false;
        tree.buckedCount++;
        this.audio.setSawActive('none');
        this.audio.playBranchSnap();
        this.cameraCtrl.triggerShake(0.11);

        // Reveal fresh growth-ring end-grain caps on BOTH newly sliced log faces
        const cutIdx = tree.buckRings.indexOf(ring);
        if (cutIdx >= 0) {
          if (tree.segments[cutIdx]) tree.segments[cutIdx].topCap.visible = true;
          if (tree.segments[cutIdx + 1]) tree.segments[cutIdx + 1].bottomCap.visible = true;
        }

        const cutWorldPos = new THREE.Vector3();
        ring.ringMesh.getWorldPosition(cutWorldPos);
        this.particles.spawnSawdust(cutWorldPos, new THREE.Vector3(0, 1.1, 0), tree.speciesSpec.heartwoodColor, 14);

        // Physically detach & roll any sawlog segment whose both ends are now free!
        const axialDir = new THREE.Vector3(
          Math.cos(tree.actualFallDirection),
          0,
          Math.sin(tree.actualFallDirection)
        );
        let detachedAny = false;
        for (let s = 0; s < tree.segments.length; s++) {
          const seg = tree.segments[s];
          if (seg.detached) continue;
          const bottomFree = s === 0 || Boolean(tree.buckRings[s - 1]?.cutDone);
          const topFree =
            s === tree.segments.length - 1 ||
            Boolean(tree.segments[s + 1]?.detached) ||
            Boolean(tree.buckRings[s]?.cutDone);
          if (bottomFree && topFree) {
            seg.detached = true;
            detachedAny = true;
            const isCrownTip = s === tree.segments.length - 1;
            const axialKick = s <= cutIdx ? -0.72 : 0.72;
            this.particles.addBuckedLogSegment(seg.group, axialDir, seg.avgRadius, axialKick, isCrownTip);
          }
        }

        // The fallen-butt stub and cut faces stay on trunkPivot, so hide them as soon as the butt rolls free.
        syncTrunkCutVisuals(tree);

        // If a middle cut was made first (neither neighbor segment is fully free yet),
        // nudge the upper half slightly forward along the stem so a crisp kerf split & end-grain open up!
        if (!detachedAny && cutIdx >= 0) {
          const kerfGap = 0.09;
          for (let s = cutIdx + 1; s < tree.segments.length; s++) {
            if (!tree.segments[s].detached) {
              tree.segments[s].group.position.y += kerfGap;
            }
          }
          for (let r = cutIdx + 1; r < tree.buckRings.length; r++) {
            if (!tree.buckRings[r].cutDone) {
              tree.buckRings[r].ringMesh.position.y += kerfGap;
            }
          }
        }

        const releasedFromStump = this.queueStemSettle(tree);
        const higherRemain =
          cutIdx >= 0 && tree.buckRings.some((r, i) => i > cutIdx && !r.cutDone);
        const firstBadOrder = higherRemain && !tree.buckedOutOfOrder;
        if (firstBadOrder) tree.buckedOutOfOrder = true;

        if (tree.buckedCount >= tree.totalBuckCuts) {
          tree.stage = 'bucked';
          tree.completed = true;
          this.showToast(`All ${tree.totalBuckCuts} prime sawlogs bucked! (+Timber Bonus)`, 'good');
          this.audio.playSuccessChime();
          this.checkContractCompletion();
          this.lingerOnFinishedTree(tree.spec.id);
        } else if (firstBadOrder) {
          this.showToast(
            releasedFromStump
              ? 'Buck from the tip toward the butt — the suspended stem drops.'
              : 'Buck from the tip toward the butt. The butt cut is the last one.',
            'warn'
          );
        } else {
          this.showToast(`Sawlog sliced free (${tree.buckedCount}/${tree.totalBuckCuts})!`, 'good');
        }

        this.cuttingBuck = null;
        if (this.cursorProgressCb) this.cursorProgressCb(false, 0, 0, 0, '', '');
        this.emitHUD();
      }
    }
  }

  /**
   * After a buck, the still-attached stem levers onto the ground if the cut
   * removed the support under its free end.
   * A stem still hinged on the stump pivots about that hinge. Once the butt
   * log is cut free, the remainder drops and tips until it lies on the ground.
   * Returns true when a settle was queued.
   */
  private queueStemSettle(tree: TreeRuntime): boolean {
    let lowest = -1;
    for (let s = 0; s < tree.segments.length; s++) {
      if (!tree.segments[s].detached) {
        lowest = s;
        break;
      }
    }
    if (lowest < 0) return false;

    // Butt is still on the hinge. If a higher log was bucked off and the new
    // free end is in the air, the uncut stem pivots down around the stump.
    if (lowest === 0) {
      if (!tree.segments.some((s) => s.detached)) return false;
      const lever = this.stemHingeLever(tree);
      if (lever.clearance < 0.14 || lever.angle < 0.02) return false;
      const existing = this.settlingStems.find((s) => s.tree === tree);
      if (existing) {
        existing.phase = 'lever';
        existing.holder = tree.trunkPivot;
        existing.remaining = lever.clearance;
        return true;
      }
      this.settlingStems.push({
        tree,
        holder: tree.trunkPivot,
        vel: 0,
        remaining: lever.clearance,
        phase: 'lever',
        pitchVel: 0.05,
      });
      return true;
    }

    const site = this.currentContract?.site ?? null;
    let drop = Infinity;
    let rise = -Infinity;
    for (let s = lowest; s < tree.segments.length; s++) {
      const seg = tree.segments[s];
      if (seg.detached) continue;
      seg.group.getWorldPosition(this._stemPoint);
      const ground = site ? getTerrainHeight(this._stemPoint.x, this._stemPoint.z, site) : 0;
      const excess = this._stemPoint.y - (ground + Math.max(0.22, seg.avgRadius));
      drop = Math.min(drop, excess);
      rise = Math.max(rise, excess);
    }
    if (!Number.isFinite(drop) || (drop < 0.12 && rise < 0.12)) return false;

    const yCut = tree.segments[lowest].yStart - 0.05;
    let holder = tree.trunkPivot.children.find((c) => c.userData.stemHolder) as THREE.Group | undefined;
    if (!holder) {
      holder = new THREE.Group();
      holder.userData.stemHolder = true;
      tree.trunkPivot.add(holder);
      const kids = tree.trunkPivot.children.slice();
      for (const child of kids) {
        if (child === holder) continue;
        if (child.position.y >= yCut) holder.attach(child);
      }
    }

    const existing = this.settlingStems.find((s) => s.tree === tree);
    if (existing) {
      existing.holder = holder;
      existing.remaining = Math.max(0, drop);
      if (drop < 0.12) existing.phase = 'pitch';
      return true;
    }
    this.settlingStems.push({
      tree,
      holder,
      vel: 0.4,
      remaining: Math.max(0, drop),
      phase: drop >= 0.12 ? 'drop' : 'pitch',
      pitchVel: 0.35,
    });
    return true;
  }

  /**
   * How far the free end of a stump-hinged stem sits above the ground, and the
   * smallest rotation about the hinge that plants some point of it on the terrain.
   */
  private stemHingeLever(tree: TreeRuntime): { clearance: number; angle: number } {
    const site = this.currentContract?.site ?? null;
    tree.trunkPivot.updateWorldMatrix(true, true);
    this.fallHingeWorldPoint(tree, this._stemPivot, true);
    tree.trunkPivot.getWorldQuaternion(this._stemQuat);
    this._stemAxis.set(0, 1, 0).applyQuaternion(this._stemQuat);

    const attached = tree.segments.filter((seg) => !seg.detached);
    const last = attached[attached.length - 1];
    let bestAngle = Infinity;
    let freeClearance = 0;

    for (const seg of attached) {
      seg.group.getWorldPosition(this._stemPoint);
      const half = (seg.yEnd - seg.yStart) * 0.5;
      const rest = Math.max(0.2, seg.avgRadius * 0.92);
      for (const t of [-1, 0, 1]) {
        this._stemFar.copy(this._stemPoint).addScaledVector(this._stemAxis, half * t);
        const ground = site ? getTerrainHeight(this._stemFar.x, this._stemFar.z, site) : 0;
        const clearance = this._stemFar.y - (ground + rest);
        const leverR = Math.hypot(
          this._stemFar.x - this._stemPivot.x,
          this._stemFar.z - this._stemPivot.z
        );
        if (seg === last && t === 1) freeClearance = clearance;
        // The hinge itself barely moves; only the span that can actually fall limits the lever.
        if (leverR < 0.55) continue;
        const angle = clearance <= 0.02 ? 0 : Math.atan2(clearance, leverR);
        if (angle < bestAngle) bestAngle = angle;
      }
    }

    return {
      clearance: freeClearance,
      angle: Number.isFinite(bestAngle) ? bestAngle : 0,
    };
  }

  /** Clearance of a log end above the terrain. Crown and butt are the segment caps, so a curved bole is measured at the wood, not the segment center. */
  private stemEndClearance(
    seg: { bottomCap: THREE.Mesh; topCap: THREE.Mesh; avgRadius: number },
    towardCrown: boolean,
    out: THREE.Vector3
  ): number {
    const site = this.currentContract?.site ?? null;
    (towardCrown ? seg.topCap : seg.bottomCap).getWorldPosition(out);
    const ground = site ? getTerrainHeight(out.x, out.z, site) : 0;
    return out.y - (ground + Math.max(0.22, seg.avgRadius));
  }

  /** How far the free tip of a released stem still sits above the ground. */
  private stemTipExcess(tree: TreeRuntime): number {
    const site = this.currentContract?.site ?? null;
    let rise = -Infinity;
    for (const seg of tree.segments) {
      if (seg.detached) continue;
      seg.group.getWorldPosition(this._stemPoint);
      const ground = site ? getTerrainHeight(this._stemPoint.x, this._stemPoint.z, site) : 0;
      rise = Math.max(rise, this._stemPoint.y - (ground + Math.max(0.22, seg.avgRadius)));
    }
    return rise;
  }

  private rotateAroundWorldPoint(obj: THREE.Object3D, point: THREE.Vector3, axis: THREE.Vector3, angle: number): void {
    const parent = obj.parent;
    if (!parent) return;
    obj.getWorldPosition(this._stemShift);
    obj.getWorldQuaternion(this._stemQuat2);
    this._stemQuat.setFromAxisAngle(axis, angle);
    this._stemShift.sub(point).applyQuaternion(this._stemQuat).add(point);
    this._stemQuat2.premultiply(this._stemQuat);
    parent.worldToLocal(this._stemShift);
    obj.position.copy(this._stemShift);
    parent.getWorldQuaternion(this._stemQuat);
    obj.quaternion.copy(this._stemQuat.invert()).multiply(this._stemQuat2);
  }

  /**
   * A curved bole (Garry Oak, Arbutus) is offset sideways while standing. Tipping
   * that offset below the hinge drives bark through the soil. Lift the whole
   * fallen stem so its lowest point rests on the terrain and nothing is buried.
   * Returns how far below the ground the bark was before the correction.
   */
  private restTrunkOnGround(tree: TreeRuntime): number {
    const pivot = tree.trunkPivot;
    const hingeY =
      typeof pivot.userData.hingeY === 'number' ? pivot.userData.hingeY : pivot.position.y;
    pivot.userData.hingeY = hingeY;
    if (typeof pivot.userData.fallPoseY === 'number') {
      pivot.position.set(
        pivot.userData.fallPoseX as number,
        pivot.userData.fallPoseY as number,
        pivot.userData.fallPoseZ as number
      );
    } else {
      pivot.position.y = hingeY;
    }
    pivot.updateWorldMatrix(true, true);

    const site = this.currentContract?.site ?? null;
    let penetration = 0;
    let clearance = Number.POSITIVE_INFINITY;
    const v = this._stemPoint;
    const released = tree.fallReleased || tree.stage === 'fallen' || tree.stage === 'bucked';
    const hingeAttached =
      Boolean(tree.segments[0] && !tree.segments[0].detached) && !released;
    if (hingeAttached) this.fallHingeWorldPoint(tree, this._stemPivot, false);
    for (const seg of tree.segments) {
      if (seg.detached) continue;
      const mesh = seg.barkMesh;
      const attr = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
      if (!attr) continue;
      mesh.updateWorldMatrix(true, false);
      for (let i = 0; i < attr.count; i++) {
        v.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
        // While the hinge still holds, do not lift the butt off the holding wood.
        if (hingeAttached && seg.index === 0) {
          const dx = v.x - this._stemPivot.x;
          const dz = v.z - this._stemPivot.z;
          if (dx * dx + dz * dz < 1.35 * 1.35) continue;
        }
        const ground = site ? getTerrainHeight(v.x, v.z, site) : 0;
        const pen = ground + 0.045 - v.y;
        if (pen > penetration) penetration = pen;
        const clear = v.y - (ground + 0.045);
        if (clear < clearance) clearance = clear;
      }
    }
    const baseY =
      typeof pivot.userData.fallPoseY === 'number'
        ? (pivot.userData.fallPoseY as number)
        : hingeY;
    if (penetration > 0) {
      // A released stem stays beside the stump. A large lift would park the butt back on the cut.
      const lift = released ? Math.min(penetration, 0.22) : penetration;
      pivot.position.y = baseY + lift;
    } else if (released && Number.isFinite(clearance) && clearance > 0.06) {
      // After the hinge lets go, the stem settles onto the ground beside the stump.
      pivot.position.y = baseY - clearance;
    }
    return penetration;
  }

  private finishStemSettle(index: number): void {
    const s = this.settlingStems[index];
    this.restTrunkOnGround(s.tree);
    this.settlingStems.splice(index, 1);
    const seg = s.tree.segments.find((seg) => !seg.detached);
    if (seg) {
      seg.group.getWorldPosition(this._stemPoint);
      this.particles.spawnSawdust(
        this._stemPoint,
        new THREE.Vector3(0, 0.6, 0),
        s.tree.speciesSpec.heartwoodColor,
        10
      );
    }
    this.breakGroundClippedBoughs(s.tree);
    this.cameraCtrl.triggerShake(0.14);
  }

  /** World +Y of the stem axis. 1 is standing, 0 is a fallen log. */
  private stemUprightness(obj: THREE.Object3D): number {
    obj.updateWorldMatrix(true, false);
    obj.getWorldQuaternion(this._stemQuat);
    this._stemAxis.set(0, 1, 0).applyQuaternion(this._stemQuat);
    return this._stemAxis.y;
  }

  /** A landed stem may settle a little farther onto the ground. It may not stand back up. */
  private clampLandedFallAngle(tree: TreeRuntime): void {
    if (tree.stage !== 'fallen' && tree.stage !== 'bucked') return;
    const rest = tree.landedFallAngle > 0.4 ? tree.landedFallAngle : Math.PI / 2 - 0.02;
    tree.fallAngle = THREE.MathUtils.clamp(tree.fallAngle, rest - 0.03, rest + 0.18);
  }

  private updateStemSettle(dt: number): void {
    for (let i = this.settlingStems.length - 1; i >= 0; i--) {
      const s = this.settlingStems[i];
      if (s.phase === 'lever') {
        this.clampLandedFallAngle(s.tree);
        const rest = s.tree.landedFallAngle > 0.4 ? s.tree.landedFallAngle : Math.PI / 2 - 0.02;
        if (s.tree.fallAngle >= rest + 0.18 - 1e-4) {
          this.finishStemSettle(i);
          continue;
        }
        const lever = this.stemHingeLever(s.tree);
        if (lever.angle < 0.012 || lever.clearance < 0.04) {
          if (lever.angle > 0 && lever.angle < 0.05) {
            const uprightBefore = this.stemUprightness(s.tree.trunkPivot);
            const prevAngle = s.tree.fallAngle;
            s.tree.fallAngle = Math.min(rest + 0.18, s.tree.fallAngle + lever.angle);
            this.applyTreeFallTransform(s.tree);
            this.restTrunkOnGround(s.tree);
            if (this.stemUprightness(s.tree.trunkPivot) > uprightBefore + 0.03) {
              s.tree.fallAngle = prevAngle;
              this.applyTreeFallTransform(s.tree);
              this.restTrunkOnGround(s.tree);
            }
          }
          const tip = [...s.tree.segments].reverse().find((seg) => !seg.detached);
          if (tip) {
            tip.group.getWorldPosition(this._stemPoint);
            this.particles.spawnSmallDustPuff(this._stemPoint, 1.45);
          }
          this.finishStemSettle(i);
          continue;
        }
        // Heavy timber: the free end gathers speed, then plants on the ground.
        s.pitchVel = Math.min(0.48, s.pitchVel + 0.72 * dt);
        const dTheta = Math.min(lever.angle, s.pitchVel * dt, rest + 0.18 - s.tree.fallAngle);
        if (dTheta <= 0.0005) {
          this.finishStemSettle(i);
          continue;
        }
        const hingeY = s.tree.trunkPivot.userData.hingeY as number;
        const liftBefore = s.tree.trunkPivot.position.y - hingeY;
        const uprightBefore = this.stemUprightness(s.tree.trunkPivot);
        const prevAngle = s.tree.fallAngle;
        s.tree.fallAngle += dTheta;
        this.applyTreeFallTransform(s.tree);
        const liftAfter = this.restTrunkOnGround(s.tree);
        const stoodUp = this.stemUprightness(s.tree.trunkPivot) > uprightBefore + 0.03;
        // Further tipping would only bury the bole, or stand the fallen stem up. Keep the planted pose.
        if (stoodUp || liftAfter > liftBefore + 0.03) {
          s.tree.fallAngle = prevAngle;
          this.applyTreeFallTransform(s.tree);
          this.restTrunkOnGround(s.tree);
          this.finishStemSettle(i);
        }
        continue;
      }

      if (s.phase === 'drop') {
        s.vel = Math.min(7.5, s.vel + 16 * dt);
        const step = Math.min(s.remaining, s.vel * dt);
        if (step > 0) {
          this._stemShift
            .set(0, -step, 0)
            .applyQuaternion(this._stemQuat.copy(s.tree.trunkPivot.quaternion).invert());
          s.holder.position.add(this._stemShift);
          s.remaining -= step;
        }
        if (s.remaining <= 0.001) {
          s.phase = 'pitch';
          this.restTrunkOnGround(s.tree);
          if (this.stemTipExcess(s.tree) < 0.1) this.finishStemSettle(i);
        } else {
          this.restTrunkOnGround(s.tree);
        }
        continue;
      }

      const attached = s.tree.segments.filter((seg) => !seg.detached);
      if (attached.length === 0) {
        this.finishStemSettle(i);
        continue;
      }
      // Plant whatever is already buried, then drop whichever end is actually in the air.
      // A butt-first buck leaves the crown in the creek and the fresh cut unsupported.
      // Swinging the crown around that cut stands the bole on its head.
      const liftBefore = this.restTrunkOnGround(s.tree);
      const butt = attached[0];
      const crown = attached[attached.length - 1];
      const buttClear = this.stemEndClearance(butt, false, this._stemPivot);
      const crownClear = this.stemEndClearance(crown, true, this._stemFar);
      const excess = Math.max(buttClear, crownClear);
      if (excess < 0.08) {
        this.finishStemSettle(i);
        continue;
      }
      const crownSupported = crownClear + 0.05 < buttClear;
      const free = crownSupported ? this._stemPivot : this._stemFar;
      this._stemPoint.copy(crownSupported ? this._stemFar : this._stemPivot);
      const dx = free.x - this._stemPoint.x;
      const dz = free.z - this._stemPoint.z;
      const horiz = Math.hypot(dx, dz);
      if (horiz < 0.2) {
        const a = s.tree.actualFallDirection;
        this._stemAxis.set(Math.sin(a), 0, -Math.cos(a));
      } else {
        this._stemAxis.set(-dz, 0, dx).normalize();
      }
      const tangentY = this._stemAxis.x * dz - this._stemAxis.z * dx;
      if (tangentY < 0) this._stemAxis.negate();
      const remainAngle = Math.atan2(excess, Math.max(0.35, horiz));
      s.pitchVel = Math.min(2.4, s.pitchVel + 4 * dt);
      const dTheta = Math.min(remainAngle, s.pitchVel * dt);
      this._stemSavedPos.copy(s.holder.position);
      this._stemSavedQuat.copy(s.holder.quaternion);
      const uprightBefore = this.stemUprightness(s.holder);
      this.rotateAroundWorldPoint(s.holder, this._stemPoint, this._stemAxis, dTheta);
      const liftAfter = this.restTrunkOnGround(s.tree);
      const freeClearAfter = crownSupported
        ? this.stemEndClearance(butt, false, this._stemPivot)
        : this.stemEndClearance(crown, true, this._stemPoint);
      const progress = excess - freeClearAfter;
      const uprightAfter = this.stemUprightness(s.holder);
      // A step that raises the free end, buries the planted end, or stands the log up is rejected.
      // The remaining stem stays a fallen log.
      if (
        progress < 0.004 ||
        liftAfter > liftBefore + Math.max(0.03, progress) ||
        uprightAfter > uprightBefore + 0.03 ||
        uprightAfter > 0.42
      ) {
        s.holder.position.copy(this._stemSavedPos);
        s.holder.quaternion.copy(this._stemSavedQuat);
        this.restTrunkOnGround(s.tree);
        this.finishStemSettle(i);
      }
    }
  }

  private updateFallingPhysics(dt: number): void {
    for (const tree of this.trees) {
      if (tree.stage !== 'falling') continue;

      const fallH = tree.currentHeight;
      const targetRestAngle = Math.PI / 2 - 0.02;

      if (!tree.fallReleased) {
        tree.fallHold -= dt;
        const holdTarget = tree.hingeIntegrity <= 0.05 ? 0.045 : 0.09;
        const tipTarget = tree.hingeIntegrity <= 0.05 ? 0.22 : 0.62;
        if (tree.fallHold > 0) {
          tree.fallAngle = Math.min(holdTarget, tree.fallAngle + 0.16 * dt);
          tree.fallVelocity = 0.07;
        } else {
          // Keep tipping on the holding wood until the hinge is readable, then let go.
          tree.fallVelocity = 0.28;
          tree.fallAngle = Math.min(tipTarget, tree.fallAngle + 0.62 * dt);
        }
        this.audio.updateTreeFallSound(tree.fallAngle, tree.fallVelocity, dt);
        this.applyTreeFallTransform(tree);
        if (tree.fallHold <= 0 && tree.fallAngle >= tipTarget - 1e-4) {
          tree.fallReleased = true;
          tree.trunkPivot.userData.hingeReleaseAngle = tree.fallAngle;
          tree.fallVelocity = tree.hingeIntegrity <= 0.05 ? 0.24 : 0.15;
        }
        continue;
      }

      if (tree.fallImpacted) {
        tree.fallBounceTime += dt;
        const damp = Math.exp(-5.4 * tree.fallBounceTime);
        tree.fallAngle = THREE.MathUtils.clamp(
          targetRestAngle + tree.fallBounce * damp * Math.sin(tree.fallBounceTime * 13.5),
          targetRestAngle - 0.04,
          targetRestAngle + 0.08
        );
        this.applyTreeFallTransform(tree);
        this.restTrunkOnGround(tree);
        if (tree.fallBounceTime >= 0.72 || damp < 0.08) {
          tree.fallAngle = targetRestAngle;
          tree.landedFallAngle = targetRestAngle;
          tree.stage = 'fallen';
          this.resetFallBend(tree);
          this.applyTreeFallTransform(tree);
          this.restTrunkOnGround(tree);
          this.breakGroundClippedBoughs(tree);
          this.checkContractCompletion();
        }
        continue;
      }

      // Realistic rotational gravity acceleration: alpha ~ g * sin(theta) / L
      const gravityTorque = (6.8 / Math.sqrt(fallH * 0.25)) * (0.28 + Math.sin(tree.fallAngle));
      tree.fallVelocity += gravityTorque * dt;
      tree.fallAngle += tree.fallVelocity * dt;
      if (tree.hingeIntegrity <= 0.05) {
        tree.actualFallDirection += tree.fallTwist * dt * 0.55;
      }

      if (tree.fallAngle >= targetRestAngle) {
        tree.fallAngle = targetRestAngle;
        tree.fallImpacted = true;
        tree.fallBounceTime = 0;
        tree.fallBounce = Math.min(0.11, 0.035 + tree.fallVelocity * 0.016);
        this.resetFallBend(tree);
        this.applyTreeFallTransform(tree);
        this.restTrunkOnGround(tree);
        const broken = this.breakGroundClippedBoughs(tree);

        const weightScale = fallH / 20;
        this.audio.playTimberCrash(fallH, tree.speciesSpec, tree.baseRadius);
        if (broken > 0) this.audio.playLimbBreaks(broken, tree.speciesSpec);
        this.cameraCtrl.triggerShake(0.45 * weightScale);
        this.particles.spawnTimberImpact(
          new THREE.Vector3(tree.spec.x, 0, tree.spec.z),
          tree.actualFallDirection,
          fallH,
          tree.speciesSpec.foliageColors,
          {
            id: tree.speciesSpec.id,
            category: tree.speciesSpec.category,
            autumnFoliage: tree.spec.autumnFoliage,
          }
        );
        this.evaluateFallOutcome(tree);
      } else {
        this.audio.updateTreeFallSound(tree.fallAngle, tree.fallVelocity, dt);
        this.applyTreeFallTransform(tree);
      }
    }
  }

  /** World point of the holding hinge created by the face cut and back cut. */
  private fallHingeWorldPoint(tree: TreeRuntime, out: THREE.Vector3, lifted = false): THREE.Vector3 {
    const stored = tree.trunkPivot.userData.hingePoint as THREE.Vector3 | undefined;
    if (stored && (tree.stage === 'falling' || tree.stage === 'fallen' || tree.stage === 'bucked')) {
      const lift =
        lifted && typeof tree.trunkPivot.userData.fallPoseY === 'number'
          ? tree.trunkPivot.position.y - (tree.trunkPivot.userData.fallPoseY as number)
          : 0;
      return out.set(stored.x, stored.y + lift, stored.z);
    }
    const hinge = measureHoldingHinge(tree);
    const ax = Math.cos(tree.aimAngle);
    const az = Math.sin(tree.aimAngle);
    return out.set(
      tree.spec.x + tree.cutCenterXZ.x + ax * hinge.pivotX,
      tree.cutHeight + tree.cutTopY + 0.07,
      tree.spec.z + tree.cutCenterXZ.y + az * hinge.pivotX
    );
  }

  private applyTreeFallTransform(tree: TreeRuntime): void {
    // Rotate trunkPivot so +Y tips directly toward (cos a, 0, sin a).
    // By right-hand rule, axis = (+Y) x (cos a, 0, sin a) = (sin a, 0, -cos a).
    const a = tree.actualFallDirection;
    this._fallAxis.set(Math.sin(a), 0, -Math.cos(a)).normalize();

    this.clampLandedFallAngle(tree);

    const hingeY =
      typeof tree.trunkPivot.userData.hingeY === 'number'
        ? (tree.trunkPivot.userData.hingeY as number)
        : tree.cutHeight;
    tree.trunkPivot.userData.hingeY = hingeY;
    tree.trunkPivot.position.set(0, hingeY, 0);
    tree.trunkPivot.quaternion.identity();
    tree.trunkPivot.updateWorldMatrix(true, false);

    const hinge = this.fallHingeWorldPoint(tree, this._stemPivot, false);
    const hingePoint = tree.trunkPivot.userData.hingePoint as THREE.Vector3 | undefined;
    if (hingePoint) hingePoint.copy(hinge);
    else tree.trunkPivot.userData.hingePoint = hinge.clone();

    this.rotateAroundWorldPoint(tree.trunkPivot, hinge, this._fallAxis, tree.fallAngle);
    if (!tree.fallReleased && tree.stage === 'falling') {
      this.seatStemOnHoldingWood(tree);
      this.updateHingeStrap(tree, true);
    } else if (tree.fallReleased || tree.stage === 'fallen' || tree.stage === 'bucked') {
      this.updateHingeStrap(tree, false);
      this.dropReleasedStemClearOfStump(tree);
    } else {
      this.updateHingeStrap(tree, false);
    }
    tree.trunkPivot.userData.fallPoseX = tree.trunkPivot.position.x;
    tree.trunkPivot.userData.fallPoseY = tree.trunkPivot.position.y;
    tree.trunkPivot.userData.fallPoseZ = tree.trunkPivot.position.z;

    if (tree.stage === 'falling' && tree.fallReleased && !tree.fallImpacted) {
      this.applyFallBend(tree);
    } else {
      this.resetFallBend(tree);
    }

    const separated =
      tree.fallReleased || tree.stage === 'fallen' || tree.stage === 'bucked';
    if (tree.segments[0] && !tree.segments[0].detached) {
      // Matching cut faces replace the plain circle once the hinge lets go.
      tree.segments[0].bottomCap.visible = false;
    }
    // Felling cuts stay on the planted stump after the butt log is bucked free.
    if (tree.notchDepth > 0.015) tree.notchCutoutGroup.visible = true;
    if (tree.backCutDepth > 0.015) tree.backCutGroup.visible = true;
    syncTrunkCutVisuals(tree);
    const buttCutGroup = tree.trunkPivot.userData.buttCutGroup as THREE.Group | undefined;
    if (buttCutGroup) {
      const holdingWoodButt = buttCutGroup.userData.holdingWoodButt as THREE.Mesh | undefined;
      const faceShelfButt = buttCutGroup.userData.faceShelfButt as THREE.Mesh | undefined;
      const notchCeilingButt = buttCutGroup.userData.notchCeilingButt as THREE.Mesh | undefined;
      if (!separated && tree.stage === 'falling') {
        // While tipping, only the holding-wood face stays on the stem so the hinge reads as attached.
        buttCutGroup.visible = tree.backCutDepth > 0.015;
        if (tree.backCutParts.topFace) tree.backCutParts.topFace.visible = false;
        if (faceShelfButt) faceShelfButt.visible = false;
        if (notchCeilingButt) notchCeilingButt.visible = false;
        if (holdingWoodButt) holdingWoodButt.visible = true;
        const hingeStepButt = buttCutGroup.userData.hingeStepButt as THREE.Mesh | undefined;
        const buttBackWall = buttCutGroup.userData.buttBackWall as THREE.Mesh | undefined;
        if (hingeStepButt) hingeStepButt.visible = false;
        if (buttBackWall) buttBackWall.visible = false;
      } else if (separated) {
        const buttGone = Boolean(tree.segments[0]?.detached);
        buttCutGroup.visible =
          !buttGone && (tree.backCutDepth > 0.015 || tree.notchDepth > 0.015);
        if (tree.backCutParts.topFace) tree.backCutParts.topFace.visible = true;
        if (faceShelfButt) faceShelfButt.visible = false;
        if (notchCeilingButt) notchCeilingButt.visible = !buttGone && tree.notchDepth > 0.015;
        if (holdingWoodButt) holdingWoodButt.visible = !buttGone;
        const hingeStepButt = buttCutGroup.userData.hingeStepButt as THREE.Mesh | undefined;
        const buttBackWall = buttCutGroup.userData.buttBackWall as THREE.Mesh | undefined;
        if (hingeStepButt) hingeStepButt.visible = !buttGone && tree.notchDepth > 0.015;
        if (buttBackWall) buttBackWall.visible = !buttGone && tree.backCutDepth > 0.015;
      }
    }
  }

  /** Wood strap that keeps the tipping stem visibly seated on the holding hinge. */
  private updateHingeStrap(tree: TreeRuntime, attached: boolean): void {
    let strap = tree.stumpGroup.userData.hingeStrap as THREE.Mesh | undefined;
    if (!strap) {
      strap = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: '#7a4e2c', roughness: 0.9 })
      );
      strap.frustumCulled = false;
      strap.castShadow = true;
      tree.stumpGroup.add(strap);
      tree.stumpGroup.userData.hingeStrap = strap;
    }
    strap.visible = attached && tree.hingeIntegrity > 0.05 && tree.backCutDepth > 0.015;
    if (!strap.visible) return;
    const hinge = measureHoldingHinge(tree);
    const ax = Math.cos(tree.aimAngle);
    const az = Math.sin(tree.aimAngle);
    const midX = (hinge.xBackTip + hinge.xHinge) * 0.5;
    const width = Math.max(0.07, hinge.holdingWood * 1.15);
    strap.position.set(
      tree.cutCenterXZ.x + ax * midX,
      tree.cutHeight + tree.cutTopY + 0.055,
      tree.cutCenterXZ.y + az * midX
    );
    strap.rotation.set(0, -tree.aimAngle, 0);
    strap.scale.set(width, 0.09 + tree.fallAngle * 0.08, Math.max(0.18, tree.cutRadius * 1.35));
  }

  /** Keep the tipping butt seated on the holding wood until the hinge lets go. */
  private seatStemOnHoldingWood(tree: TreeRuntime): void {
    const hinge = measureHoldingHinge(tree);
    const ax = Math.cos(tree.aimAngle);
    const az = Math.sin(tree.aimAngle);
    this._stemPoint.set(
      tree.cutCenterXZ.x + ax * hinge.pivotX,
      tree.cutTopY + 0.07,
      tree.cutCenterXZ.y + az * hinge.pivotX
    );
    tree.trunkPivot.updateWorldMatrix(true, false);
    tree.trunkPivot.localToWorld(this._stemPoint);
    const target = this.fallHingeWorldPoint(tree, this._stemFar, false);
    tree.trunkPivot.position.x += target.x - this._stemPoint.x;
    tree.trunkPivot.position.y += target.y - this._stemPoint.y;
    tree.trunkPivot.position.z += target.z - this._stemPoint.z;
  }

  /**
   * After the hinge releases, the stem leaves the stump and comes down beside it.
   * The butt does not stay parked on the felling cut.
   */
  private dropReleasedStemClearOfStump(tree: TreeRuntime): void {
    const releaseAngle =
      typeof tree.trunkPivot.userData.hingeReleaseAngle === 'number'
        ? (tree.trunkPivot.userData.hingeReleaseAngle as number)
        : 0.62;
    const rest = Math.PI / 2 - 0.02;
    const t = THREE.MathUtils.clamp(
      (tree.fallAngle - releaseAngle) / Math.max(0.08, rest - releaseAngle),
      0,
      1
    );
    const ease = t * t * (3 - 2 * t);
    if (ease <= 0 || !tree.segments[0]) return;

    const cap = tree.segments[0].bottomCap;
    tree.trunkPivot.updateWorldMatrix(true, true);
    cap.updateWorldMatrix(true, false);
    cap.getWorldPosition(this._stemPoint);

    const ax = Math.cos(tree.actualFallDirection);
    const az = Math.sin(tree.actualFallDirection);
    const clear = Math.max(0.72, tree.cutRadius * 1.4);
    const targetX = tree.spec.x + ax * clear;
    const targetZ = tree.spec.z + az * clear;
    const site = this.currentContract?.site ?? null;
    const ground = site ? getTerrainHeight(targetX, targetZ, site) : 0;
    const targetY = ground + Math.max(0.3, tree.cutRadius * 0.95);

    tree.trunkPivot.position.x += (targetX - this._stemPoint.x) * ease;
    tree.trunkPivot.position.y += (targetY - this._stemPoint.y) * ease;
    tree.trunkPivot.position.z += (targetZ - this._stemPoint.z) * ease;
  }

  /**
   * Cheap crown lag: upper logs trail the butt while the stem is whipping over,
   * then catch up as the fall steepens. Full limb breakage stays out of scope.
   */
  private applyFallBend(tree: TreeRuntime): void {
    const rest = Math.PI / 2 - 0.02;
    const progress = THREE.MathUtils.clamp(tree.fallAngle / rest, 0, 1);
    const whip = Math.sin(progress * Math.PI) * Math.min(1.15, tree.fallVelocity * 0.22);
    const last = Math.max(1, tree.segments.length - 1);
    this._stemQuat.copy(tree.trunkPivot.quaternion).invert();
    this._stemAxis.copy(this._fallAxis).applyQuaternion(this._stemQuat).normalize();
    for (const seg of tree.segments) {
      if (seg.detached) continue;
      const along = seg.index / last;
      const lag = whip * along * along * 0.085;
      seg.group.quaternion.setFromAxisAngle(this._stemAxis, -lag);
    }
  }

  private resetFallBend(tree: TreeRuntime): void {
    for (const seg of tree.segments) {
      if (!seg.detached) seg.group.quaternion.identity();
    }
  }

  /**
   * Ghostly gold saw. While a chainsaw fall direction is still being chosen it
   * lies on the ground beside the bole, outside the landing. It picks up and
   * follows the cursor once a cut is underway.
   */
  private updateSawCursor(dt: number): void {
    const tree = this.getActiveTree();
    const aimingDrop =
      this.activeTool === 'fell' &&
      tree !== null &&
      tree.stage === 'standing' &&
      tree.spec.task !== 'prune_only' &&
      !this.cuttingTopCut &&
      !this.hoveredTopCut;
    const sawing =
      this.screen === 'playing' &&
      !this.cameraCtrl.isIntroPlaying() &&
      (this.pointerActive || aimingDrop) &&
      (this.activeTool === 'prune' || this.activeTool === 'fell' || this.activeTool === 'buck');
    if (!sawing) {
      if (this.sawCursor.group.visible) {
        this.sawCursor.hide();
        if (this.canvas.style.cursor === 'none') this.canvas.style.cursor = '';
      }
      return;
    }

    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    // Sit the carried saw on the ground under the cursor. A near-camera cap
    // kept it glued to the lens; the far cap only stops a horizon ray.
    let floatDistance = 16;
    if (this.raycaster.ray.intersectPlane(this.groundPlane, this._sawPoint)) {
      const groundDist = this.camera.position.distanceTo(this._sawPoint);
      if (groundDist > 1.6) floatDistance = Math.min(90, groundDist - 0.35);
    }
    let rest: { id: string; point: THREE.Vector3; dir: THREE.Vector3 } | null = null;
    let target: SawCursorTarget | null = null;
    if (aimingDrop && tree) {
      this.placeChainsawBesideBole(tree, this._sawPoint, this._sawGrain);
      rest = { id: tree.spec.id, point: this._sawPoint, dir: this._sawGrain };
    } else {
      target = this.findRingSawTarget() ?? this.findSawCutTarget();
    }
    const aimAt = this.sawCarryAim(this._sawAimAt);
    const cutting =
      this.isLeftDown &&
      (this.cuttingBranch !== null ||
        this.cuttingBuck !== null ||
        this.cuttingTopCut !== null ||
        this.cuttingTrunkStage !== 'none');
    this.sawCursor.update({
      dt,
      time: this.elapsed,
      camera: this.camera,
      ray: this.raycaster.ray,
      kind: this.activeTool === 'prune' ? 'prune' : 'chainsaw',
      hand: this.sawHand,
      target,
      aimAt,
      rest,
      cutting,
      floatDistance,
    });
    this.canvas.style.cursor = aimingDrop ? 'crosshair' : 'none';
  }

  /** Lay the chainsaw beside the trunk, on the ground and outside the landing. */
  private placeChainsawBesideBole(tree: TreeRuntime, outPos: THREE.Vector3, outDir: THREE.Vector3): void {
    const heading = tree.spec.dropZone?.angle ?? tree.aimAngle;
    const perpX = Math.cos(heading + Math.PI / 2);
    const perpZ = Math.sin(heading + Math.PI / 2);
    const toCam = perpX * (this.camera.position.x - tree.spec.x) + perpZ * (this.camera.position.z - tree.spec.z);
    const sideSign = toCam < 0 ? -1 : 1;
    const baseReach = Math.max(1.35, tree.baseRadius + 0.95);
    let chosen = this.chainsawRestPoint(tree, heading, sideSign, baseReach);
    let step = 0;
    while (this.dropZoneContains(tree, chosen.x, chosen.z) && step < 6) {
      step += 1;
      chosen = this.chainsawRestPoint(tree, heading, sideSign, baseReach + step * 0.9);
    }
    if (this.dropZoneContains(tree, chosen.x, chosen.z)) {
      chosen = this.chainsawRestPoint(tree, heading, -sideSign, baseReach + 2.4);
    }
    const site = this.currentContract?.site;
    const y = site ? getTerrainHeight(chosen.x, chosen.z, site) : 0;
    outPos.set(chosen.x, y + 0.12, chosen.z);
    const tangent = chosen.ang + Math.PI / 2;
    outDir.set(Math.cos(tangent), 0, Math.sin(tangent));
  }

  private chainsawRestPoint(
    tree: TreeRuntime,
    heading: number,
    sideSign: number,
    reach: number
  ): { x: number; z: number; ang: number } {
    const ang = heading + sideSign * (Math.PI / 2);
    return {
      x: tree.spec.x + Math.cos(ang) * reach,
      z: tree.spec.z + Math.sin(ang) * reach,
      ang,
    };
  }

  private dropZoneContains(tree: TreeRuntime, x: number, z: number): boolean {
    const dz = tree.spec.dropZone;
    if (!dz) return false;
    const relX = x - dz.x;
    const relZ = z - dz.z;
    const cosA = Math.cos(-dz.angle);
    const sinA = Math.sin(-dz.angle);
    const localX = relX * cosA - relZ * sinA;
    const localZ = relX * sinA + relZ * cosA;
    return Math.abs(localX) < dz.length * 0.5 && Math.abs(localZ) < dz.width * 0.55;
  }

  /** A point up the active stem for the carried saw to aim its tip at. */
  private sawCarryAim(out: THREE.Vector3): THREE.Vector3 | null {
    const tree = this.getActiveTree();
    if (!tree || tree.stage === 'bucked') return null;
    tree.trunkPivot.updateWorldMatrix(true, true);
    out.set(0, Math.max(1.8, tree.currentHeight * 0.42), 0);
    return tree.trunkPivot.localToWorld(out);
  }

  /** Cut rings take the saw: the bar sits in the ring plane, across the grain. */
  private findRingSawTarget(): SawCursorTarget | null {
    const buck = this.cuttingBuck ?? this.hoveredBuckRing;
    if (buck && !buck.ring.cutDone && buck.ring.ringMesh.visible) {
      return this.ringSawTarget(buck.tree, buck.ring.ringMesh, buck.ring.id);
    }
    const top = this.cuttingTopCut ?? this.hoveredTopCut;
    if (top && top.cut.ringMesh.visible) {
      return this.ringSawTarget(top.tree, top.cut.ringMesh, top.cut.id);
    }
    const tree = this.getActiveTree();
    if (
      tree &&
      this.trunkCutHighlight.visible &&
      (this.activeTool === 'fell' || this.activeTool === 'wedge') &&
      (this.cuttingTrunkStage !== 'none' || this.rayHitsMesh(this.trunkCutHighlight))
    ) {
      return this.ringSawTarget(tree, this.trunkCutHighlight, `${tree.spec.id}:fell-ring`);
    }
    return null;
  }

  private ringSawTarget(tree: TreeRuntime, mesh: THREE.Object3D, id: string): SawCursorTarget {
    mesh.getWorldPosition(this._sawPoint);
    tree.trunkPivot.updateWorldMatrix(true, true);
    this._sawGrain.set(0, 1, 0).transformDirection(tree.trunkPivot.matrixWorld).normalize();
    return { id, point: this._sawPoint, grain: this._sawGrain, across: true };
  }

  private rayHitsMesh(mesh: THREE.Object3D): boolean {
    const hits = this.raycaster.intersectObject(mesh, false);
    return hits.length > 0;
  }

  private findSawCutTarget(): SawCursorTarget | null {
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const picks = this.sawPickList;
    picks.length = 0;
    for (const tree of this.trees) {
      if (tree.stage === 'falling' || tree.stage === 'bucked') continue;
      if (tree.spec.id !== this.activeTreeId && tree.occlusionFade < 0.55) continue;
      const fallen = tree.stage === 'fallen';
      for (const seg of tree.segments) {
        if (seg.detached || !seg.barkMesh.visible) continue;
        picks.push(seg.barkMesh);
      }
      if (tree.stumpCollarMesh.visible) picks.push(tree.stumpCollarMesh);
      for (const branch of tree.branches) {
        if (branch.pruned || !branch.meshGroup.visible || !branch.colliderMesh.visible) continue;
        if (!fallen && branch.groundLimbOnly) continue;
        picks.push(branch.colliderMesh);
      }
    }
    const hits = this.raycaster.intersectObjects(picks, false);
    if (hits.length === 0) return null;
    const hit = hits[0];
    const data = hit.object.userData as { treeId?: string; branchId?: string; part?: string };
    const tree = this.trees.find((t) => t.spec.id === data.treeId);
    if (!tree) return null;
    this._sawPoint.copy(hit.point);
    if (data.branchId) {
      const branch = tree.branches.find((b) => b.id === data.branchId);
      if (!branch) return null;
      branch.colliderMesh.updateWorldMatrix(true, true);
      this._sawGrain.set(1, 0, 0).transformDirection(branch.colliderMesh.matrixWorld);
      return { id: branch.id, point: this._sawPoint, grain: this._sawGrain };
    }
    tree.trunkPivot.updateWorldMatrix(true, true);
    this._sawGrain.set(0, 1, 0).transformDirection(tree.trunkPivot.matrixWorld);
    return { id: `${tree.spec.id}:trunk`, point: this._sawPoint, grain: this._sawGrain };
  }

  /** Lowest remaining flagged limb on the active tree — the next one to prune. */
  private nextHazardBranch(): BranchData | null {
    const tree = this.getActiveTree();
    if (!tree) return null;
    let next: BranchData | null = null;
    for (const branch of tree.branches) {
      if (!branch.isTarget || branch.pruned) continue;
      if (!next || branch.attachLocalPos.y < next.attachLocalPos.y) next = branch;
    }
    return next;
  }

  /** Amber wash matching the forestry ribbon and the golden saw. */
  private goldHighlightMaterial(source: THREE.Material, throughFoliage: boolean): THREE.Material {
    const cached = this.hazardHighlightClones.get(source);
    if (cached) return cached;

    const clone = source.clone();
    if (clone instanceof THREE.MeshStandardMaterial) {
      clone.color.set('#ffe08a');
      clone.emissive.set('#e39b14');
      clone.emissiveIntensity = 0.95;
      clone.vertexColors = false;
      clone.roughness = Math.min(clone.roughness, 0.42);
      if (throughFoliage) {
        clone.depthTest = false;
        clone.depthWrite = false;
        clone.side = THREE.DoubleSide;
      }
    } else if (clone instanceof THREE.MeshBasicMaterial) {
      clone.color.set('#facc15');
      clone.transparent = true;
      clone.opacity = Math.max(clone.opacity, 0.92);
      if (throughFoliage) clone.depthTest = false;
    }
    this.hazardHighlightClones.set(source, clone);
    return clone;
  }

  private paintHazardBranch(branch: BranchData): void {
    branch.meshGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh === branch.colliderMesh || mesh === branch.collarRing) return;
      const source = mesh.material;
      if (!source || Array.isArray(source)) return;
      const foliage =
        mesh.userData.isBotanicalSprig === true ||
        mesh.userData.isBotanicalFoliage === true ||
        mesh.userData.isBotanicalTwig === true;
      this.hazardHighlightRestore.push({ mesh, material: source });
      const highlighted = this.goldHighlightMaterial(source, !foliage);
      mesh.material = highlighted;
      if (!foliage) mesh.renderOrder = 8;
    });
  }

  private applyHazardHighlight(): void {
    this.restoreHazardMaterials();
    const next = this.nextHazardBranch();
    this.hazardHighlightBranchId = next?.id ?? null;
    if (next) this.paintHazardBranch(next);
  }

  private releaseHazardBranch(group: THREE.Object3D): void {
    const drop = new Set<THREE.Object3D>();
    group.traverse((obj) => drop.add(obj));
    this.hazardHighlightRestore = this.hazardHighlightRestore.filter((entry) => {
      if (!drop.has(entry.mesh)) return true;
      entry.mesh.material = entry.material;
      entry.mesh.renderOrder = 0;
      return false;
    });
  }

  private restoreHazardMaterials(): void {
    for (const entry of this.hazardHighlightRestore) {
      entry.mesh.material = entry.material;
      entry.mesh.renderOrder = 0;
    }
    this.hazardHighlightRestore = [];
    for (const clone of this.hazardHighlightClones.values()) clone.dispose();
    this.hazardHighlightClones.clear();
  }

  private updateVisualGuides(dt: number): void {
    const activeTree = this.getActiveTree();
    const windSpeed = this.currentContract?.windSpeed ?? 0.1;
    const windAngle = this.currentContract?.windAngle ?? 0;

    if (this.hazardHighlight) {
      const nextId = this.nextHazardBranch()?.id ?? null;
      if (nextId !== this.hazardHighlightBranchId) this.applyHazardHighlight();
      const pulse = 0.78 + Math.sin(this.elapsed * 3.4) * 0.22;
      for (const mat of this.hazardHighlightClones.values()) {
        if (mat instanceof THREE.MeshStandardMaterial) mat.emissiveIntensity = pulse;
      }
    }

    const nextLimb = this.hazardHighlight ? this.nextHazardBranch() : null;

    // Gentle living wind sway on standing trees & pulsing highlights!
    for (const tree of this.trees) {
      const isSelected = tree.spec.id === activeTree?.spec.id;
      tree.selectionRing.visible = this.screen === 'playing' && tree.stage !== 'fallen' && tree.stage !== 'bucked';
      if (tree.selectionRing.visible) {
        const sMat = tree.selectionRing.material as THREE.MeshBasicMaterial;
        sMat.color.set(tree.completed ? '#22c55e' : isSelected ? '#34d399' : '#94a3b8');
        sMat.opacity = (isSelected ? 0.65 + Math.sin(this.elapsed * 4) * 0.18 : 0.25) * tree.occlusionFade;
      }

      if (tree.stage !== 'falling' && tree.stage !== 'fallen' && tree.stage !== 'bucked') {
        const swayAmp = (0.005 + windSpeed * 0.022) * (tree.currentHeight / 20);
        const sway = Math.sin(this.elapsed * (1.4 + windSpeed * 2.2) + tree.spec.seed) * swayAmp;
        tree.trunkPivot.rotation.set(
          Math.sin(windAngle) * sway,
          0,
          -Math.cos(windAngle) * sway
        );

        // Sync ghostly glowing orange wedge preview when Wedge tool is poised at the back cut
        const showGhostWedge =
          this.screen === 'playing' &&
          isSelected &&
          this.activeTool === 'wedge' &&
          !this.activeWedgeAnim &&
          (tree.stage === 'notched' || tree.stage === 'hinge_ready') &&
          tree.backCutDepth >= 0.35;
        for (let w = 0; w < tree.wedgeMeshes.length; w++) {
          const isAnim =
            this.activeWedgeAnim?.tree.spec.id === tree.spec.id &&
            this.activeWedgeAnim.wedgeIndex === w;
          if (isAnim) continue;

          const wm = tree.wedgeMeshes[w];
          const wMat = wm.material as THREE.MeshStandardMaterial;
          if (w < tree.wedgesDriven) {
            wm.visible = true;
            wMat.opacity = 1.0;
            wMat.emissiveIntensity = 0.2;
          } else if (showGhostWedge && w === tree.wedgesDriven) {
            const { startDist } = this.getWedgeRange(tree, w);
            const breathe = Math.sin(this.elapsed * 5.0) * 0.045;
            this.placeWedgeAtDist(tree, w, startDist + breathe);
            wm.visible = true;
            wMat.opacity = 0.5 + Math.sin(this.elapsed * 5.0) * 0.16;
            wMat.emissive.set('#ff6a00');
            wMat.emissiveIntensity = 1.05 + Math.sin(this.elapsed * 5.0) * 0.35;
          } else {
            wm.visible = false;
          }
        }
      }

      // Branch collar ring visual feedback (standing pruning vs fallen ground limbing!)
      const isFallen = tree.stage === 'fallen';
      this.scratchObstructingIds.clear();
      this.scratchBlockedRingIds.clear();
      if (isFallen) {
        for (const ring of tree.buckRings) {
          if (ring.cutDone) continue;
          const reachBase = ring.distanceAlongTrunk < 5.0 ? 1.15 : 1.85;
          for (const limb of tree.branches) {
            if (limb.pruned) continue;
            const reach = limb.groundLimbOnly ? 3.2 : reachBase;
            if (Math.abs(limb.attachLocalPos.y - ring.distanceAlongTrunk) < reach) {
              this.scratchObstructingIds.add(limb.id);
              this.scratchBlockedRingIds.add(ring.id);
            }
          }
        }
      }

      for (const b of tree.branches) {
        if (b.pruned) continue;
        if (b.hazardFlag) {
          b.hazardFlag.visible = b.isTarget && (isSelected || b === nextLimb);
          b.hazardFlag.scale.setScalar(b === nextLimb ? 1.55 : 1);
        }
        if (!isSelected) {
          b.collarRing.visible = false;
          continue;
        }
        const rMat = b.collarRing.material as THREE.MeshBasicMaterial;
        const isHov = this.hoveredBranch?.id === b.id || this.cuttingBranch?.id === b.id;

        if (isFallen) {
          // Hide collar rings on branches riding on already-detached rolled log segments
          const onDetachedLog = b.meshGroup.parent?.parent !== tree.trunkPivot;
          const blocksBuck = this.scratchObstructingIds.has(b.id);
          if (
            !onDetachedLog &&
            this.treeRequiresBuck(tree) &&
            (this.activeTool === 'buck' || this.activeTool === 'prune')
          ) {
            if (isHov) {
              rMat.color.set('#86efac');
              rMat.opacity = 0.98;
              rMat.depthTest = false;
              b.collarRing.renderOrder = 6;
              b.collarRing.scale.setScalar(1.25 + Math.sin(this.elapsed * 10) * 0.08);
            } else if (blocksBuck) {
              rMat.color.set('#22c55e');
              rMat.opacity = 0.7 + Math.sin(this.elapsed * 4.5) * 0.2;
              rMat.depthTest = false;
              b.collarRing.renderOrder = 5;
              b.collarRing.scale.setScalar(1.05);
            } else {
              rMat.color.set('#22c55e');
              rMat.opacity = 0.14;
              rMat.depthTest = true;
              b.collarRing.renderOrder = 0;
              b.collarRing.scale.setScalar(0.95);
            }
          } else {
            rMat.opacity = 0.0;
          }
        } else {
          rMat.depthTest = true;
          b.collarRing.renderOrder = 0;
          if (b.groundLimbOnly) {
            rMat.opacity = 0.0;
          } else if (this.cameraCtrl.isIntroPlaying() && b.isTarget) {
            rMat.color.set('#f59e0b');
            rMat.opacity = 0.62 + Math.sin(this.elapsed * 4.5) * 0.24;
            b.collarRing.scale.setScalar(1.06);
          } else if (this.activeTool === 'prune') {
            const restrictedToHazards = tree.spec.task === 'prune_only';
            if (isHov) {
              rMat.color.set(b.isTarget ? '#fef08a' : restrictedToHazards ? '#f87171' : '#86efac');
              rMat.opacity = 0.98;
              b.collarRing.scale.setScalar(1.18 + Math.sin(this.elapsed * 10) * 0.08);
            } else if (b.isTarget) {
              rMat.color.set('#f59e0b');
              rMat.opacity = 0.55 + Math.sin(this.elapsed * 3.5) * 0.2;
              b.collarRing.scale.setScalar(1.0);
            } else if (!restrictedToHazards) {
              rMat.color.set('#7dd3fc');
              rMat.opacity = 0.28;
              b.collarRing.scale.setScalar(0.95);
            } else {
              rMat.opacity = 0.0;
            }
          } else {
            rMat.opacity = b.isTarget ? 0.2 : 0.0;
            b.collarRing.scale.setScalar(1.0);
          }
        }
        b.collarRing.visible = rMat.opacity > 0.02;
      }

      // Bucking ring visual feedback (bright gold X-ray when clear so foliage/neighbors never hide it,
      // muted orange X-ray when still buried under crown limbs that need limbing!)
      for (const r of tree.buckRings) {
        if (!r.ringMesh.visible || r.cutDone) continue;
        const isHov = this.hoveredBuckRing?.ring.id === r.id || this.cuttingBuck?.ring.id === r.id;
        const blocked = isFallen && this.scratchBlockedRingIds.has(r.id);
        const mat = r.ringMesh.material as THREE.MeshBasicMaterial;
        if (blocked) {
          mat.color.set('#fb923c');
          mat.opacity = 0.52 + Math.sin(this.elapsed * 3.5) * 0.16;
          mat.depthTest = false;
          r.ringMesh.renderOrder = 8;
          r.ringMesh.scale.setScalar(1.04);
        } else {
          mat.color.set(isHov ? '#ffffff' : '#facc15');
          mat.opacity = 0.96;
          mat.depthTest = false;
          r.ringMesh.renderOrder = 10;
          r.ringMesh.scale.setScalar(isHov ? 1.22 : 1.05 + Math.sin(this.elapsed * 4.5) * 0.06);
        }
      }

      // Standing top-down piecing ring (only the highest uncut ring glows while standing/aimed in Chainsaw or Buck mode!)
      const nextTopCut =
        this.screen === 'playing' && (this.activeTool === 'fell' || this.activeTool === 'buck')
          ? this.getNextStandingTopCut(tree)
          : null;
      for (const cut of tree.standingTopCuts) {
        const showRing = nextTopCut !== null && cut.id === nextTopCut.id;
        cut.ringMesh.visible = showRing;
        if (!showRing) continue;
        const isHov = this.hoveredTopCut?.cut.id === cut.id || this.cuttingTopCut?.cut.id === cut.id;
        const mat = cut.ringMesh.material as THREE.MeshBasicMaterial;
        mat.color.set(isHov ? '#ffffff' : '#facc15');
        mat.opacity = isHov ? 1.0 : 0.92;
        cut.ringMesh.scale.setScalar(isHov ? 1.24 : 1.06 + Math.sin(this.elapsed * 4.8) * 0.08);
      }
    }

    // Only the selected standing tree keeps its landing lane; others fade out as soon as you switch trees
    for (const tree of this.trees) {
      if (!tree.dropZoneGroup) continue;
      const dzData = tree.dropZoneGroup.userData as {
        fade: number;
        materials: Array<{ mat: THREE.Material; baseOpacity: number }>;
      };
      if (!dzData?.materials) continue;

      const isDone = tree.completed || tree.stage === 'fallen' || tree.stage === 'bucked';
      const isActive = activeTree?.spec.id === tree.spec.id;
      const landed = tree.landingDistanceM !== null;
      // Keep the landing lane after the stem is down so the player can see how close it sat.
      const targetFade = landed && (isActive || this.quickFellAfterFall || this.screen === 'debrief')
        ? 0.9
        : !isDone && isActive
          ? 1
          : 0;
      const fadeSpeed = targetFade === 0 ? 6.5 : 4.2;
      dzData.fade += (targetFade - dzData.fade) * Math.min(1, fadeSpeed * dt);

      if (targetFade === 0 && dzData.fade < 0.015) {
        dzData.fade = 0;
        tree.dropZoneGroup.visible = false;
      } else {
        tree.dropZoneGroup.visible = true;
        for (const entry of dzData.materials) {
          entry.mat.opacity = entry.baseOpacity * dzData.fade;
          if (entry.baseOpacity >= 0.99) {
            entry.mat.depthWrite = dzData.fade > 0.65;
          }
        }
      }
    }

    const introPlaying = this.cameraCtrl.isIntroPlaying();

    // Hazard perimeter warning rings glow brighter while aiming chainsaw
    if (this.env) {
      const aimingNow =
        this.screen === 'playing' &&
        !introPlaying &&
        this.activeTool === 'fell' &&
        activeTree?.stage === 'standing';
      for (const ring of this.env.hazardWarningRings) {
        const mat = ring.material as THREE.MeshBasicMaterial;
        mat.opacity = aimingNow ? 0.45 + Math.sin(this.elapsed * 4) * 0.14 : 0.16;
      }
    }

    // Directional Felling Sight Guide (also shown in Buck mode when standing top cuts remain so shrinking shadow is visible!)
    const showAimForTopCuts =
      this.activeTool === 'buck' &&
      activeTree !== null &&
      this.getNextStandingTopCut(activeTree) !== null;
    const showAim =
      this.screen === 'playing' &&
      !introPlaying &&
      activeTree !== null &&
      activeTree.spec.task !== 'prune_only' &&
      (this.activeTool === 'fell' || this.activeTool === 'wedge' || showAimForTopCuts) &&
      (activeTree.stage === 'standing' || activeTree.stage === 'aimed' || activeTree.stage === 'notched' || activeTree.stage === 'hinge_ready');

    this.aimGuideGroup.visible = showAim;
    if (showAim && activeTree) {
      this.aimGuideGroup.position.set(activeTree.spec.x, 0, activeTree.spec.z);
      this.aimGuideGroup.rotation.y = -activeTree.aimAngle;
      const len = activeTree.currentHeight;
      this.aimShadowMesh.scale.set(len, 1, 3.6);
      this.aimCenterLine.scale.set(len, 1, 1);
      this.aimArrowHead.position.x = len + 0.35;

      const hitsHazard = this.checkIfAimHitsHazard(activeTree, activeTree.aimAngle);
      const inZone = this.checkIfAimInDropZone(activeTree, activeTree.aimAngle);
      const sMat = this.aimShadowMesh.material as THREE.MeshBasicMaterial;
      const lMat = this.aimCenterLine.material as THREE.MeshBasicMaterial;
      const hMat = this.aimArrowHead.material as THREE.MeshBasicMaterial;

      if (hitsHazard) {
        sMat.color.set('#ef4444');
        lMat.color.set('#fca5a5');
        hMat.color.set('#ef4444');
      } else if (inZone) {
        sMat.color.set('#22c55e');
        lMat.color.set('#86efac');
        hMat.color.set('#4ade80');
      } else {
        sMat.color.set('#eab308');
        lMat.color.set('#fde047');
        hMat.color.set('#facc15');
      }
      sMat.opacity = activeTree.stage === 'standing' ? 0.38 : 0.2;
    }

    // Lean + Wind Vector Arrow at Tree Base
    const showLean =
      this.screen === 'playing' &&
      activeTree !== null &&
      activeTree.stage !== 'falling' &&
      activeTree.stage !== 'fallen' &&
      activeTree.stage !== 'bucked';

    if (showLean && activeTree) {
      const lx = activeTree.currentLeanVec.x + Math.cos(windAngle) * windSpeed * 0.34;
      const lz = activeTree.currentLeanVec.y + Math.sin(windAngle) * windSpeed * 0.34;
      const mag = Math.hypot(lx, lz);
      this.leanArrowGroup.visible = mag > 0.08;
      if (mag > 0.08) {
        const ang = Math.atan2(lz, lx);
        const arrowLen = Math.min(6.5, 1.4 + mag * 7.2);
        this.leanArrowGroup.position.set(activeTree.spec.x, 0.05, activeTree.spec.z);
        this.leanArrowGroup.rotation.y = -ang;
        this.leanShaft.scale.set(arrowLen, 1, 1);
        this.leanTip.position.x = arrowLen + 0.3;
      }
    } else {
      this.leanArrowGroup.visible = false;
    }

    // Glowing Trunk Cut Ring during aimed / notched / hinge_ready
    // Softens once a real cut is visible so it never obscures the carved Humboldt notch!
    const showTrunkRing =
      this.screen === 'playing' &&
      !introPlaying &&
      activeTree !== null &&
      (this.activeTool === 'fell' || this.activeTool === 'wedge') &&
      (activeTree.stage === 'aimed' || activeTree.stage === 'notched' || activeTree.stage === 'hinge_ready');

    this.trunkCutHighlight.visible = showTrunkRing;
    if (showTrunkRing && activeTree) {
      const ringY =
        activeTree.stage === 'aimed'
          ? activeTree.cutHeight + activeTree.cutTopY
          : activeTree.cutHeight + activeTree.cutTopY + 0.07;
      this.trunkCutHighlight.position.set(
        activeTree.spec.x + activeTree.cutCenterXZ.x,
        ringY,
        activeTree.spec.z + activeTree.cutCenterXZ.y
      );
      const pulse = 1.24 + Math.sin(this.elapsed * 5.5) * 0.05;
      this.trunkCutHighlight.scale.setScalar(activeTree.cutRadius * pulse);
      const mat = this.trunkCutHighlight.material as THREE.MeshBasicMaterial;
      const activelyCarved = activeTree.notchDepth > 0.04 || activeTree.backCutDepth > 0.04;
      mat.opacity = activelyCarved ? 0.24 : 0.78;
      mat.color.set(
        activeTree.stage === 'hinge_ready'
          ? '#f97316'
          : activeTree.stage === 'aimed'
            ? '#38bdf8'
            : '#fbbf24'
      );
    }
  }

  private buildHUDState(): GameHUDState {
    const tree = this.getActiveTree();
    const contract = this.currentContract;

    // Build dynamic one-line contextual mouse prompt
    let promptText = '';
    let subPromptText = '';

    if (tree && contract) {
      if (this.cameraCtrl.isIntroPlaying()) {
        promptText = this.isCreekAlderOpening(contract)
          ? CREEK_ALDER_ARRIVAL_LINE
          : `Site Survey · ${contract.title}`;
        subPromptText = introSkipHint();
      } else if (this.fallReplay || this.recordedPlayback) {
        promptText = 'REPLAY';
        subPromptText = 'Click to skip';
      } else if (this.activeTool === 'prune') {
        const rem = Math.max(0, tree.spec.hazardBranches - tree.prunedTargetCount);
        if (requiresHazardPrune(tree.spec.task)) {
          if (rem > 0) {
            promptText = `Hover a hazard limb (amber flag) & hold Left-Click to prune (${rem} left)`;
            subPromptText = this.hazardHighlight
              ? 'Next hazard limb highlighted — release H to hide'
              : 'Hold H to highlight the next hazard limb';
          } else {
            promptText = 'Tree cleanly pruned! Click another tree or inspect your work.';
          }
        } else {
          promptText = 'Prune any limb that corrects lean, or select the Chainsaw to fell this tree.';
        }
      } else if (this.activeTool === 'fell') {
        const nextTopCut = this.getNextStandingTopCut(tree);
        const remTops = tree.standingTopCuts.length - tree.topCutsCompleted;
        if (tree.spec.task === 'prune_only') {
          promptText = 'This tree is protected—switch to the Pruning Saw!';
        } else if (tree.stage === 'standing') {
          if (nextTopCut) {
            promptText = `Too tall (${Math.round(tree.currentHeight)}m) for ${tree.spec.dropZone?.label ?? 'pocket'} — hold Left-Click on the golden ring up the trunk to piece down (${remTops} left)!`;
            subPromptText = 'Works with Chainsaw or Limb & Buck · Aim shadow turns green when spar fits';
          } else {
            promptText = isTouchUi()
              ? 'Tap the ground to aim the fall path, then hold or double-tap to lock'
              : 'Move cursor to aim into the green Drop Zone, then Left-Click to lock';
          }
        } else if (tree.stage === 'aimed') {
          promptText = 'Hold Left-Click to saw the Face Notch — release in the green 30% zone!';
          subPromptText = 'Press Esc or click Re-Aim to change direction before cutting';
        } else if (tree.stage === 'notched') {
          promptText = 'Hold Left-Click to saw the Back Cut until the hinge releases (~82%)!';
        } else if (tree.stage === 'hinge_ready') {
          const hasWedge = contract.unlockedTools.includes('wedge');
          promptText = hasWedge
            ? 'Back-leaning! Select the Wedge tool and tap the trunk to tip it forward!'
            : 'Back-leaning! Prune opposite-side boughs with the Prune Saw, or hold Left-Click to push through.';
        } else if (tree.stage === 'falling') {
          promptText = 'TIMBER!!';
        } else if (
          tree.stage === 'fallen' &&
          tree.spec.requireBucking &&
          contract.unlockedTools.includes('buck') &&
          tree.buckedCount < tree.totalBuckCuts
        ) {
          promptText = 'Tree felled! Switch to Limb & Buck or select the next standing tree.';
        } else if (tree.stage === 'fallen' || tree.stage === 'bucked') {
          promptText = 'Tree felled! Select the next standing tree.';
        } else {
          promptText = 'Tree felled!';
        }
      } else if (this.activeTool === 'wedge') {
        if (tree.stage === 'hinge_ready' || tree.stage === 'notched') {
          promptText = 'Left-Click the trunk to drive wedges into the back cut!';
        } else {
          promptText = 'Cut the Face Notch and Back Cut with the Chainsaw first.';
        }
      } else if (this.activeTool === 'buck') {
        const nextTopCut = this.getNextStandingTopCut(tree);
        const remTops = tree.standingTopCuts.length - tree.topCutsCompleted;
        if (nextTopCut) {
          promptText = `Hold Left-Click on the golden ring up the trunk to piece down (${Math.round(tree.currentHeight)}m · ${remTops} round${remTops === 1 ? '' : 's'} left)!`;
          subPromptText = 'Shorten the spar until the red aim shadow clears the shed and turns green';
        } else if (tree.stage === 'fallen' && this.treeRequiresBuck(tree)) {
          const blockers = this.getFallenObstructingLimbs(tree);
          if (blockers.length > 0) {
            promptText =
              'Hold Left-Click on green-ringed fallen boughs to limb the trunk, then slice the golden sawlog rings!';
            subPromptText = `${blockers.length} fallen crown limb(s) covering buried sawlog cuts · ${orbitOnlyHint()}`;
          } else {
            promptText = 'Hover a golden ring on the fallen trunk & hold Left-Click to buck sawlogs!';
            subPromptText = 'Start at the tip and work toward the butt, so the stem stays supported';
          }
        } else if (tree.stage === 'bucked') {
          promptText = 'Sawlogs bucked! Select the next tree.';
        } else if (tree.stage === 'fallen') {
          promptText = 'This stem does not need Limb & Buck. Select the next standing tree.';
        } else {
          promptText = 'Fell a tree first before limbing & bucking logs.';
        }
      }
    }

    // Active Cutting Gauge
    const gauge: GameHUDState['gauge'] = {
      visible: false,
      label: '',
      value: 0,
      sweetMin: 0.25,
      sweetMax: 0.38,
      statusText: '',
      statusTone: 'neutral',
    };

    if (tree && (this.activeTool === 'fell' || this.activeTool === 'wedge')) {
      if (tree.stage === 'aimed') {
        gauge.visible = true;
        gauge.label = 'Face Notch Depth';
        gauge.value = Math.min(1, tree.notchDepth / 0.52);
        gauge.sweetMin = 0.24 / 0.52;
        gauge.sweetMax = 0.38 / 0.52;
        gauge.dangerMin = 0.42 / 0.52;
        const pct = Math.round(tree.notchDepth * 100);
        if (tree.notchDepth >= 0.24 && tree.notchDepth <= 0.38) {
          gauge.statusText = `${pct}% · Ideal Sweet Spot — Release!`;
          gauge.statusTone = 'good';
        } else if (tree.notchDepth > 0.38) {
          gauge.statusText = `${pct}% · Too Deep!`;
          gauge.statusTone = 'danger';
        } else {
          gauge.statusText = `${pct}% · Target 25–35%`;
          gauge.statusTone = 'neutral';
        }
      } else if (tree.stage === 'notched' || tree.stage === 'hinge_ready') {
        gauge.visible = true;
        gauge.label = 'Back Cut & Holding Hinge';
        gauge.value = tree.backCutDepth;
        gauge.sweetMin = 0.78;
        gauge.sweetMax = 0.90;
        gauge.dangerMin = 0.92;
        const pct = Math.round(tree.backCutDepth * 100);
        if (tree.stage === 'hinge_ready') {
          const hasWedge = contract?.unlockedTools.includes('wedge') ?? false;
          gauge.statusText = hasWedge ? `${pct}% · Pinched! Drive Wedges` : `${pct}% · Pinched! Prune Back-Lean`;
          gauge.statusTone = 'warn';
        } else if (tree.backCutDepth >= 0.91) {
          gauge.statusText = `${pct}% · DANGER: Severing Hinge!`;
          gauge.statusTone = 'danger';
        } else if (tree.backCutDepth >= 0.76) {
          gauge.statusText = `${pct}% · Crisp Holding Hinge`;
          gauge.statusTone = 'good';
        } else {
          gauge.statusText = `${pct}% · Stop near 82%`;
          gauge.statusTone = 'neutral';
        }
      }
    }

    // Lean / Center of Gravity Info
    const leanInfo: GameHUDState['leanInfo'] = {
      visible: false,
      leanMagnitude: 0,
      helpsAim: 0,
      needsWedge: false,
      wedgesDriven: 0,
    };

    if (tree && tree.stage !== 'fallen' && tree.stage !== 'bucked' && tree.stage !== 'falling') {
      const pull = this.computeForwardPull(tree);
      const hasWedge = contract?.unlockedTools.includes('wedge') ?? false;
      leanInfo.visible = true;
      leanInfo.leanMagnitude = Math.min(1, tree.currentLeanVec.length() * 1.8);
      leanInfo.helpsAim = Math.max(-1, Math.min(1, pull * 2.2));
      leanInfo.needsWedge = pull < (hasWedge ? -0.05 : -0.15);
      leanInfo.wedgesDriven = tree.wedgesDriven;
    }

    // Contract Objectives checklist
    const objectives: GameHUDState['objectives'] = [];
    if (contract) {
      for (const t of this.trees) {
        if (requiresHazardPrune(t.spec.task) && t.spec.hazardBranches > 0) {
          const done = t.prunedTargetCount >= t.spec.hazardBranches;
          objectives.push({
            id: `${t.spec.id}-prune`,
            treeId: t.spec.id,
            text: `Prune ${t.speciesSpec.name} hazard limbs`,
            done,
            progress: `${t.prunedTargetCount}/${t.spec.hazardBranches}`,
          });
        }
        if (t.standingTopCuts.length > 0) {
          const targetH = Math.round(t.standingTopCuts[t.standingTopCuts.length - 1].remainingHeight);
          const done = t.topCutsCompleted >= t.standingTopCuts.length;
          objectives.push({
            id: `${t.spec.id}-top`,
            treeId: t.spec.id,
            text: `Piece down ${t.speciesSpec.name} to ≤${targetH}m`,
            done,
            progress: `${t.topCutsCompleted}/${t.standingTopCuts.length}`,
          });
        }
        if (t.spec.task !== 'prune_only') {
          const fellDone = t.stage === 'fallen' || t.stage === 'bucked';
          objectives.push({
            id: `${t.spec.id}-fell`,
            treeId: t.spec.id,
            text: `Fell ${t.speciesSpec.name} into ${t.spec.dropZone?.label ?? 'clearing'}`,
            done: fellDone,
            progress: fellDone ? (t.hitHazards.length === 0 ? 'Safe' : 'Hit!') : undefined,
          });
          if (t.spec.requireBucking) {
            objectives.push({
              id: `${t.spec.id}-buck`,
              treeId: t.spec.id,
              text: `Buck ${t.speciesSpec.name} into sawlogs`,
              done: t.stage === 'bucked',
              progress: `${t.buckedCount}/${t.totalBuckCuts}`,
            });
          }
        }
      }
    }

    return {
      screen: this.screen,
      contract,
      activeTool: this.activeTool,
      unlockedTools: contract?.unlockedTools ?? ['prune'],
      activeTreeId: tree?.spec.id ?? null,
      activeTreeSpecies: tree?.speciesSpec ?? null,
      activeTreeStage: tree?.stage ?? null,
      activeTreeTask: tree?.spec.task ?? null,
      promptText: localizeControlCopy(promptText),
      subPromptText: localizeControlCopy(subPromptText),
      gauge,
      leanInfo,
      objectives,
      windSpeed: contract?.windSpeed ?? 0,
      windAngle: contract?.windAngle ?? 0,
      muted: this.audio.isMuted(),
      graphicsQuality: this.graphicsQuality,
      toneMappingLook: this.toneMappingLook,
      sawHand: this.sawHand,
      fallReplayEnabled: this.fallReplayEnabled,
      fallReplayActive: this.fallReplay !== null || this.recordedPlayback !== null,
      canWatchFallAgain: this.fallRecordings.length > 0,
      quickFell: contract?.isQuickFell === true,
      quickFellAfterFall:
        this.quickFellAfterFall && this.fallReplay === null && this.recordedPlayback === null,
      quickFellSpeciesPickerOpen: this.quickFellSpeciesPickerOpen,
      quickFellHitHazards: this.trees.flatMap((t) => t.hitHazards),
      landingReadouts: this.collectLandingReadouts(),
      cameraAngleDeg: this.cameraCtrl.getAzimuthDeg(),
      completedContracts: this.completedContracts,
      totalEarnings: this.totalEarnings,
      playerLevel: this.playerLevel,
      encounteredSpecies: this.encounteredSpecies,
      encounteredSites: this.encounteredSites,
      debrief: this.debriefData,
      toast: this.elapsed < this.toastExpireAt ? this.currentToast : undefined,
    };
  }

  private emitHUD(): void {
    this.hudListener(this.buildHUDState());
  }

  private loop = (): void => {
    this.animFrameId = requestAnimationFrame(this.loop);
    this.timer.update();
    let dt = Math.min(0.05, this.timer.getDelta());
    const frameDt = dt;
    if (this.screen === 'playing' && this.gameplayPaused) {
      dt = 0;
    }
    this.elapsed += dt;

    this.cameraCtrl.setKeyboardEnabled(
      this.screen === 'playing' && !this.gameplayPaused && !this.fallReplay && !this.recordedPlayback
    );
    if (this.recordedPlayback) this.updateRecordedPlayback(dt);
    this.updateFallReplay(dt);
    this.cameraCtrl.update(dt);
    this.updateSawCursor(frameDt);
    const chainsawIdling =
      this.screen === 'playing' &&
      !this.gameplayPaused &&
      (this.activeTool === 'fell' || this.activeTool === 'buck') &&
      !this.cameraCtrl.isIntroPlaying() &&
      !this.contractFinished;
    this.audio.setChainsawSelected(chainsawIdling);
    this.audio.update(dt);

    if (this.screen === 'playing' && !this.gameplayPaused && !this.recordedPlayback) {
      const simDt = this.fallReplay && this.trees.some((t) => t.spec.id === this.fallReplay?.treeId && t.stage === 'falling')
        ? dt * this.fallReplay.timeScale
        : dt;
      this.updateCutAdmire();
      this.commitStationaryLeftHold();
      this.updateCutting(dt);
      this.updateWedgeAnimation(dt);
      this.updateFallingPhysics(simDt);
      this.captureLiveFallFrame(simDt);
      this.updateStemSettle(simDt);
      if (this.jobFailed && this.failureDelay > 0) {
        this.failureDelay -= dt;
        if (this.failureDelay <= 0) this.presentAfterFallIfReady();
      } else if (this.contractFinished && this.completionDelay > 0) {
        this.completionDelay -= dt;
        if (this.completionDelay <= 0) this.presentAfterFallIfReady();
      }
    }

    this.updateVisualGuides(dt);
    this.syncLandingMarkerVisibility();
    const activeWindSpeed = this.currentContract?.windSpeed ?? 0.18;
    const activeWindAngle = this.currentContract?.windAngle ?? 0.5;
    this.foliageWindUniforms.uTime.value = this.elapsed;
    this.foliageWindUniforms.uWindStrength.value = activeWindSpeed;
    this.foliageWindUniforms.uWindDir.value.set(Math.cos(activeWindAngle), Math.sin(activeWindAngle));

    const recordedFalling =
      this.recordedPlayback !== null &&
      this.trees.some((t) => t.spec.id === this.recordedPlayback?.recordings[this.recordedPlayback.index]?.treeId && t.stage === 'falling');
    const particleDt =
      recordedFalling ||
      (this.fallReplay && this.trees.some((t) => t.spec.id === this.fallReplay?.treeId && t.stage === 'falling'))
        ? dt * (this.fallReplay?.timeScale ?? FALL_REPLAY_TIME_SCALE)
        : dt;
    this.particles.update(this.gameplayPaused ? 0 : particleDt, this.elapsed, activeWindSpeed, activeWindAngle);
    this.env?.updateEffects(this.elapsed, activeWindSpeed, activeWindAngle);

    // Subtle Y shimmer on water in Standard mode (High uses animated GLSL Beer-Lambert waves)
    if (this.env?.waterMesh && this.graphicsQuality === 'standard') {
      const baseWaterY =
        this.currentContract?.site === 'storm_bluff'
          ? -4.5
          : this.currentContract?.site === 'pacific_headland' || this.currentContract?.site === 'socotra_island'
            ? -4.2
            : 0.04;
      this.env.waterMesh.position.y = baseWaterY + Math.sin(this.elapsed * 1.8) * 0.02;
    }

    // The job-open fly-in sweeps through crowns and buildings. Leave them solid
    // until that pan finishes, then resume see-through fading.
    if (!this.cameraCtrl.isIntroPlaying()) {
      const camTarget = this.cameraCtrl.getTarget();
      this.env?.updateBackgroundOcclusion(this.camera.position, camTarget, dt);
      this.updatePlayableTreeOcclusion(this.camera.position, camTarget, dt);
      this.updateSceneStructureOcclusion(this.camera.position, camTarget, dt);
    }
    this.refreshShadows(dt);
    tagSkipScreenFx(this.scene);
    atmosphere.bakeIfNeeded();
    syncHeightFogMaterials(this.renderer, this.scene);
    this.updatePlanarReflection();
    this.syncGameplayFrameSamples();
    pushFrameSample(performance.now());

    if (this.graphicsQuality === 'high' && this.postPipeline) {
      this.updateCutFocus(this.screen === 'playing' ? dt : frameDt);
      this.postPipeline.render(this.camera, this.elapsed, activeWindSpeed);
    } else {
      this.cutFocusAmount = 0;
      this.setCutFocusShield(false);
      this.renderer.render(this.scene, this.camera);
    }

    // Periodic HUD refresh during active cutting/playing
    this.hudEmitTimer += dt;
    if (this.hudEmitTimer > 0.12) {
      this.hudEmitTimer = 0;
      if (this.screen === 'playing') {
        this.emitHUD();
      }
    }
  };

  /** True while the saw is in wood: prune, buck, notch, back cut, or a standing top cut. */
  private isActivelyCutting(): boolean {
    if (this.screen !== 'playing' || this.gameplayPaused || !this.isLeftDown) return false;
    return (
      this.cuttingBranch !== null ||
      this.cuttingBuck !== null ||
      this.cuttingTopCut !== null ||
      this.cuttingTrunkStage !== 'none'
    );
  }

  /**
   * A falling stem updates shadows every frame and throws impact particles.
   * Taller timber is the heavy case; any full-stem fall uses that same path.
   */
  private isHeavyFallActive(): boolean {
    return this.screen === 'playing' && this.trees.some((tree) => tree.stage === 'falling');
  }

  private syncGameplayFrameSamples(): void {
    if (!this.measureFrames) return;

    const cutting = this.isActivelyCutting();
    if (cutting && !this.cutSampleActive) {
      beginFrameSample('cut');
      this.cutSampleActive = true;
    } else if (!cutting && this.cutSampleActive) {
      endFrameSample('cut');
      this.cutSampleActive = false;
    }

    const falling = this.isHeavyFallActive();
    if (falling && !this.fallSampleActive) {
      beginFrameSample('fall');
      this.fallSampleActive = true;
    } else if (!falling && this.fallSampleActive) {
      endFrameSample('fall');
      this.fallSampleActive = false;
    }
  }

  private stopGameplayFrameSamples(): void {
    if (this.cutSampleActive) {
      endFrameSample('cut');
      this.cutSampleActive = false;
    }
    if (this.fallSampleActive) {
      endFrameSample('fall');
      this.fallSampleActive = false;
    }
  }

  public dispose(): void {
    cancelAnimationFrame(this.animFrameId);
    this.timer.dispose();
    this.audio.dispose();
    this.postPipeline?.dispose();
    this.cascadedShadows?.dispose();
    this.cascadedShadows = null;
    this.planarReflection?.dispose();
    this.planarReflection = null;
    pbrAssets.dispose();
    this.renderer.dispose();
  }

  private ensurePlanarReflection(): PlanarReflection {
    if (!this.planarReflection) {
      this.planarReflection = new PlanarReflection();
      const dpr = this.renderer.getPixelRatio();
      this.planarReflection.setSize(window.innerWidth, window.innerHeight, dpr);
    }
    return this.planarReflection;
  }

  private updatePlanarReflection(): void {
    const water = this.env?.waterMesh;
    const waterMat = water && !Array.isArray(water.material) ? water.material : null;
    const site = this.currentContract?.site ?? this.litContract?.site;
    const planeY = water && site ? planarWaterPlaneY(site, water) : null;
    const enabled =
      this.graphicsQuality === 'high' &&
      !!water &&
      planeY !== null &&
      waterMat instanceof THREE.ShaderMaterial;

    if (!enabled || !water || !waterMat || planeY === null) {
      if (waterMat) bindPlanarReflection(waterMat, null);
      return;
    }

    const reflection = this.ensurePlanarReflection();
    reflection.setPlaneY(planeY);
    reflection.render(this.renderer, this.scene, this.camera, water);
    bindPlanarReflection(waterMat, reflection);
  }
}
