declare module 'n8ao' {
  import type { Camera, Color, Scene, Texture, WebGLRenderer, WebGLRenderTarget } from 'three';
  import type { Pass } from 'three/addons/postprocessing/Pass.js';

  export class N8AOPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    beautyRenderTarget: WebGLRenderTarget;
    configuration: {
      aoSamples: number;
      aoRadius: number;
      distanceFalloff: number;
      intensity: number;
      denoiseSamples: number;
      denoiseRadius: number;
      denoiseIterations: number;
      gammaCorrection: boolean;
      halfRes: boolean;
      autoRenderBeauty: boolean;
      color: Color;
      colorMultiply: boolean;
      transparencyAware: boolean;
    };
    setQualityMode(
      mode:
        | 'Performance'
        | 'Low'
        | 'Medium'
        | 'High'
        | 'Ultra'
        | 'Neural-Performance'
        | 'Neural-Low'
        | 'Neural-Medium'
        | 'Neural-High'
    ): void;
    setDisplayMode(mode: 'Combined' | 'AO' | 'No AO' | 'Split' | 'Split AO'): void;
    setSize(width: number, height: number): void;
    render(
      renderer: WebGLRenderer,
      writeBuffer: WebGLRenderTarget,
      readBuffer: WebGLRenderTarget,
      deltaTime?: number,
      maskActive?: boolean
    ): void;
    dispose(): void;
  }

  export class N8AOPostPass extends N8AOPass {}
}
