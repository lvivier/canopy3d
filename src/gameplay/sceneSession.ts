import * as THREE from 'three';
import type { ContractSpec, GraphicsQuality, TreeRuntime } from '../types';
import { resolveContractFoliage } from '../data/contracts';
import {
  buildEnvironment,
  disposeSceneResources,
  type BuiltEnvironment,
} from '../graphics/EnvironmentBuilder';
import { buildTreeRuntime } from '../graphics/TreeGenerator';
import type { FoliageWindUniforms } from '../graphics/MaterialShaders';

/** One cedar on the homestead. The title paints before this, and it stays on a 2048 shadow map. */
export const TITLE_PREVIEW_CONTRACT: ContractSpec = {
  id: 'title-preview',
  index: 0,
  title: 'Title',
  subtitle: 'Coastal Homestead',
  site: 'coastal_homestead',
  weather: 'golden_hour',
  difficulty: 1,
  windSpeed: 0.18,
  windAngle: -0.5,
  unlockedTools: [],
  briefing: '',
  tips: [],
  basePayout: 0,
  hazards: [],
  trees: [
    {
      id: 'title-cedar',
      species: 'western_red_cedar',
      x: 1.5,
      z: -1,
      height: 18,
      leanAngle: -0.2,
      leanStrength: 0.08,
      task: 'fell',
      hazardBranches: 0,
      seed: 309,
    },
  ],
};

export interface ReleasedWorld {
  env: null;
  trees: TreeRuntime[];
}

/** Dispose playable trees and their drop zones, leaving the site and shared caches alone. */
export function releasePlayableTrees(scene: THREE.Scene, trees: TreeRuntime[]): TreeRuntime[] {
  for (const tree of trees) {
    disposeSceneResources(tree.rootGroup);
    scene.remove(tree.rootGroup);
    if (tree.dropZoneGroup) {
      disposeSceneResources(tree.dropZoneGroup);
      scene.remove(tree.dropZoneGroup);
    }
  }
  return [];
}

/** Dispose the live environment and playable trees, leaving shared texture caches alone. */
export function releaseWorld(
  scene: THREE.Scene,
  env: BuiltEnvironment | null,
  trees: TreeRuntime[]
): ReleasedWorld {
  if (env) {
    disposeSceneResources(env.group);
    scene.remove(env.group);
  }
  releasePlayableTrees(scene, trees);
  return { env: null, trees: [] };
}

export interface MountedPreview {
  contract: ContractSpec;
  env: BuiltEnvironment;
  trees: TreeRuntime[];
}

/** Build the one-tree title world. The caller owns lighting, audio, and the camera. */
export function mountTitlePreview(
  scene: THREE.Scene,
  quality: GraphicsQuality,
  windUniforms: FoliageWindUniforms
): MountedPreview {
  const contract = resolveContractFoliage(TITLE_PREVIEW_CONTRACT);
  const env = buildEnvironment(scene, contract, quality, { shadowMapSize: 2048 });
  const trees = contract.trees.map((spec) => {
    const tree = buildTreeRuntime(spec, {
      quality,
      site: contract.site,
      weather: contract.weather,
      windUniforms,
    });
    tree.selectionRing.visible = false;
    scene.add(tree.rootGroup);
    return tree;
  });
  return { contract, env, trees };
}
