import './styles.css';
import { GameEngine } from './gameplay/GameEngine';
import { UIManager } from './ui/UIManager';
import { markBoot, noteEngineAndTitle } from './gameplay/bootPerf';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

let ui: UIManager | null = null;

markBoot('canopy:boot-start');
const engine = new GameEngine(canvas, (state) => {
  ui?.render(state);
});
markBoot('canopy:engine-ready');

ui = new UIManager(uiRoot, engine);
// Title paints before the diorama. The second frame is the first one the browser can show.
engine.showTitle();
markBoot('canopy:title-painted');
noteEngineAndTitle();
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    engine.startTitleDiorama();
  });
});

// Expose debug handle for inspection if desired
(window as unknown as { __canopy3d?: GameEngine }).__canopy3d = engine;
