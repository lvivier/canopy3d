import './styles.css';
import { GameEngine, type GameEngineConfig } from './gameplay/GameEngine';
import { UIManager } from './ui/UIManager';
import { markBoot, noteEngineAndTitle } from './gameplay/bootPerf';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

function readLaunchConfig(): GameEngineConfig {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  return {
    debugDepth: params.get('debugDepth') === '1',
    measureFrames: params.get('perf') === '1',
    launchQuickFell:
      params.get('quickFell') === '1' || mode === 'quickfell' || mode === 'quick-fell',
    recordedLayers: params.get('recordedAudio') !== '0',
  };
}

let ui: UIManager | null = null;

markBoot('canopy:boot-start');
const launchConfig = readLaunchConfig();
const engine = new GameEngine(canvas, (state) => {
  ui?.render(state);
}, launchConfig);
markBoot('canopy:engine-ready');

ui = new UIManager(uiRoot, engine, launchConfig);
if (launchConfig.launchQuickFell) {
  engine.startQuickFell();
} else {
  // Title paints before the diorama. The second frame is the first one the browser can show.
  engine.showTitle();
  markBoot('canopy:title-painted');
  noteEngineAndTitle();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      engine.startTitleDiorama();
    });
  });
}

// Expose debug handle for inspection if desired
(window as unknown as { __canopy3d?: GameEngine }).__canopy3d = engine;
