import type { AudioEngine, AudioEngineConfig } from './AudioEngine';

/**
 * The real audio graph loads on the first init(), after the title is on screen.
 * Calls made while the module is still fetching run once it arrives.
 * Launch config is passed in from the app entry; this helper does not read the URL.
 */
export function createLazyAudio(config: AudioEngineConfig = {}): AudioEngine {
  let real: AudioEngine | null = null;
  let loading: Promise<AudioEngine> | null = null;

  const load = (): Promise<AudioEngine> => {
    if (!loading) {
      loading = import('./AudioEngine').then(({ AudioEngine: Engine }) => {
        real = new Engine(config);
        return real;
      });
    }
    return loading;
  };

  const later = (run: (engine: AudioEngine) => void): void => {
    if (real) {
      run(real);
      return;
    }
    void load().then(run);
  };

  let site: Parameters<AudioEngine['setEnvironment']>[0] | null = null;
  let weather: Parameters<AudioEngine['setEnvironment']>[1] | null = null;
  let wind: number | null = null;

  const applyRemembered = (engine: AudioEngine) => {
    if (site && weather) engine.setEnvironment(site, weather);
    if (wind !== null) engine.setWindLevel(wind);
  };

  return {
    init: () => later((engine) => {
      engine.init();
      applyRemembered(engine);
    }),
    setEnvironment: (nextSite, nextWeather) => {
      site = nextSite;
      weather = nextWeather;
      real?.setEnvironment(nextSite, nextWeather);
    },
    setChainsawSelected: (selected) => {
      real?.setChainsawSelected(selected);
    },
    update: (dt) => {
      real?.update(dt);
    },
    setWindLevel: (windSpeed) => {
      wind = windSpeed;
      real?.setWindLevel(windSpeed);
    },
    setSawActive: (mode, rate, density) => {
      real?.setSawActive(mode, rate, density);
    },
    playBranchSnap: () => later((engine) => engine.playBranchSnap()),
    playWedgeStrike: (blowIndex) => later((engine) => engine.playWedgeStrike(blowIndex)),
    startTreeFallSound: (species, height, severedHinge, baseRadius) =>
      later((engine) => engine.startTreeFallSound(species, height, severedHinge, baseRadius)),
    updateTreeFallSound: (fallAngle, fallVelocity, dt) => {
      real?.updateTreeFallSound(fallAngle, fallVelocity, dt);
    },
    stopTreeFallSound: () => later((engine) => engine.stopTreeFallSound()),
    playTimberCreak: (species, height, baseRadius) =>
      later((engine) => engine.playTimberCreak(species, height, baseRadius)),
    playTimberCrash: (height, species, baseRadius) =>
      later((engine) => engine.playTimberCrash(height, species, baseRadius)),
    holdSilenceAfterCrash: (crashTailSeconds, silenceSeconds) =>
      later((engine) => engine.holdSilenceAfterCrash(crashTailSeconds, silenceSeconds)),
    clearImpactSilence: () => later((engine) => engine.clearImpactSilence()),
    playLimbBreaks: (count, species) => later((engine) => engine.playLimbBreaks(count, species)),
    playSuccessChime: () => later((engine) => engine.playSuccessChime()),
    playWarningBuzz: () => later((engine) => engine.playWarningBuzz()),
    playClick: () => later((engine) => engine.playClick()),
    toggleMute: () => (real ? real.toggleMute() : false),
    isMuted: () => real?.isMuted() ?? false,
    getSawMode: () => real?.getSawMode() ?? 'none',
    dispose: () => {
      real?.dispose();
    },
  } as AudioEngine;
}
