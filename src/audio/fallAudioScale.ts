import type { SpeciesSpec } from '../types';

/** 20 m Douglas-fir: density 1.0, radiusRatio 0.025. */
const REF_HEIGHT = 20;
const REF_DENSITY = 1;
const REF_RADIUS_RATIO = 0.025;
const REF_MASS =
  REF_DENSITY * (REF_HEIGHT * REF_RADIUS_RATIO) ** 2 * REF_HEIGHT;

export interface FallAudioScale {
  /** Relative bole mass versus a 20 m Douglas-fir. */
  mass: number;
  /** Loudness and body of ticks, groan, release, and crash. */
  weight: number;
  /** Above 1 stretches event spacing and decays for heavier stems. */
  timing: number;
  /** Height-only crown scale for foliage rush. */
  sizeScale: number;
}

/** Foliage crash body, before species timing stretches the tail. */
export const FALL_CRASH_TAIL_SECONDS = 1.4;

/** Quiet beat after the crash so the fall can land before the result card. */
export const SILENCE_AFTER_IMPACT_SECONDS = 0.8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Fall weight and timing from species wood density, bole radius, and remaining height.
 * Prefer the runtime bole radius: topping shortens the stem without thinning the butt.
 * A slender birch stays light, a cedar keeps its fibrous character from species
 * acoustics, and a sequoia lands heavy because the stem itself is massive.
 */
export function fallAudioScale(
  species: Pick<SpeciesSpec, 'woodDensity' | 'radiusRatio'> | undefined,
  height: number,
  baseRadius?: number
): FallAudioScale {
  const h = Math.max(4, height);
  const density = species?.woodDensity ?? REF_DENSITY;
  const radiusRatio = species?.radiusRatio ?? REF_RADIUS_RATIO;
  const radius =
    baseRadius != null && baseRadius > 0 ? baseRadius : h * radiusRatio;
  const mass = (density * radius * radius * h) / REF_MASS;
  return {
    mass,
    weight: clamp(mass ** 0.36, 0.5, 2.15),
    timing: clamp(mass ** 0.18, 0.84, 1.42),
    sizeScale: clamp(h / REF_HEIGHT, 0.65, 1.45),
  };
}

/** Seconds the timber crash still rings, stretched by species bole mass. */
export function fallCrashTailSeconds(
  species: Pick<SpeciesSpec, 'woodDensity' | 'radiusRatio'> | undefined,
  height: number,
  baseRadius?: number
): number {
  return FALL_CRASH_TAIL_SECONDS * fallAudioScale(species, height, baseRadius).timing;
}

/** Crash tail plus the short silence that follows, before a result card. */
export function resultCardHoldAfterImpactSeconds(
  species: Pick<SpeciesSpec, 'woodDensity' | 'radiusRatio'> | undefined,
  height: number,
  baseRadius?: number
): number {
  return fallCrashTailSeconds(species, height, baseRadius) + SILENCE_AFTER_IMPACT_SECONDS;
}
