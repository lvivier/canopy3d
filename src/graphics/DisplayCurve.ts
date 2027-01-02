/** Three.js display curve for custom sky/water ShaderMaterials. */
export const DISPLAY_CURVE_FRAGMENT = /* glsl */ `
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
`;

/**
 * Standard hashed-alpha trial on sprigs and grass.
 * Set false to park the look if crowns go noisy or Standard shadows speckle.
 */
export const STANDARD_HASHED_ALPHA = true;
