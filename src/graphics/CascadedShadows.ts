import * as THREE from 'three';
import { CSMFrustum } from 'three/addons/csm/CSMFrustum.js';
import { SHADOW_PROXY_LAYER } from './OctahedralImpostor';

/** Leaf cards live on this layer so only the near cascade records their dapple. */
export const LEAF_SHADOW_LAYER = 2;
/** Dummy bit so a far-cascade camera does not fall back to the main camera mask. */
const FAR_CASCADE_DUMMY_LAYER = 3;

const CASCADE_COUNT = 3;
const CASCADE_MAP_SIZES = [4096, 2048, 2048] as const;
const CASCADE_INTERVALS = [1 / 12, 1 / 6, 1 / 3] as const;
const CASCADE_BIAS = [-0.00022, -0.00038, -0.00062] as const;
const CASCADE_NORMAL_BIAS = [0.016, 0.034, 0.058] as const;
const CASCADE_RADIUS = [2.15, 2.45, 2.85] as const;
const MAX_FAR = 240;
const LIGHT_MARGIN = 80;

const _origin = new THREE.Vector3();
const _center = new THREE.Vector3();
const _bbox = new THREE.Box3();
const _lightOrientationMatrix = new THREE.Matrix4();
const _lightOrientationMatrixInverse = new THREE.Matrix4();
const _cameraToLightMatrix = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _lightSpaceFrustum = new CSMFrustum({ webGL: true });

interface HookedMaterial {
  material: THREE.Material;
  originalCompile: THREE.Material['onBeforeCompile'];
  originalCacheKey: (() => string) | undefined;
}

/**
 * High-quality cascaded sun shadows. Three.js CSM.js overwrites onBeforeCompile
 * and mutates global light chunks, so this path keeps the stock cascade math
 * and chains the existing bark, foliage, terrain, and dither hooks.
 */
export class CascadedShadowSystem {
  readonly cascades = CASCADE_COUNT;
  readonly lights: THREE.DirectionalLight[] = [];
  readonly maxFar = MAX_FAR;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly parent: THREE.Object3D;
  private readonly sun: THREE.DirectionalLight;
  private sunIntensity: number;
  private readonly mainFrustum = new CSMFrustum({ webGL: true });
  private readonly frustums: CSMFrustum[] = [];
  private readonly breaks: number[] = [];
  private readonly breakUniforms: THREE.Vector2[] = [];
  private readonly hooked = new Map<THREE.Material, HookedMaterial>();
  private readonly cascadeUniforms = {
    CSM_cascades: { value: this.breakUniforms },
    cameraNear: { value: 0.25 },
    shadowFar: { value: MAX_FAR },
  };
  private readonly lightDirection = new THREE.Vector3(0, -1, 0);
  private readonly accum = [1, 1, 1];
  private fade = true;
  enabled = false;

  constructor(camera: THREE.PerspectiveCamera, parent: THREE.Object3D, sun: THREE.DirectionalLight) {
    this.camera = camera;
    this.parent = parent;
    this.sun = sun;
    this.sunIntensity = sun.intensity;
    this.camera.layers.enable(LEAF_SHADOW_LAYER);
    for (let i = 0; i < CASCADE_COUNT; i++) {
      this.breakUniforms.push(new THREE.Vector2());
      const light = new THREE.DirectionalLight(sun.color, sun.intensity);
      light.intensity = 0;
      light.castShadow = false;
      light.layers.enable(1);
      light.shadow.mapSize.set(CASCADE_MAP_SIZES[i], CASCADE_MAP_SIZES[i]);
      light.shadow.camera.near = 1;
      light.shadow.camera.far = 280;
      light.shadow.bias = CASCADE_BIAS[i];
      light.shadow.normalBias = CASCADE_NORMAL_BIAS[i];
      light.shadow.radius = CASCADE_RADIUS[i];
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = true;
      if (i === 0) {
        light.shadow.camera.layers.enable(0);
        light.shadow.camera.layers.enable(LEAF_SHADOW_LAYER);
        light.shadow.camera.layers.enable(SHADOW_PROXY_LAYER);
      } else {
        light.shadow.camera.layers.set(0);
        light.shadow.camera.layers.enable(FAR_CASCADE_DUMMY_LAYER);
        light.shadow.camera.layers.enable(SHADOW_PROXY_LAYER);
      }
      parent.add(light);
      parent.add(light.target);
      this.lights.push(light);
    }
    this.updateFrustums();
  }

  ownsSun(sun: THREE.DirectionalLight): boolean {
    return this.sun === sun;
  }

  enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.sunIntensity = this.sun.intensity;
    this.sun.castShadow = false;
    this.sun.intensity = 0;
    this.syncLightAppearance();
    this.accum[0] = this.accum[1] = this.accum[2] = 1;
  }

  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.sun.castShadow = true;
    this.sun.intensity = this.sunIntensity;
    for (const light of this.lights) {
      light.intensity = 0;
      light.castShadow = false;
    }
    this.unhookAll();
  }

  setSunDirection(sunDir: THREE.Vector3): void {
    this.lightDirection.copy(sunDir).normalize().negate();
  }

  update(dt: number, forceAll: boolean): void {
    if (!this.enabled) return;
    this.syncLightAppearance();
    this.camera.updateMatrixWorld();
    this.updateFrustums();
    this.updateLightPositions();
    this.updateUniforms();
    for (let i = 0; i < CASCADE_COUNT; i++) {
      this.accum[i] += dt;
      if (forceAll || this.accum[i] >= CASCADE_INTERVALS[i]) {
        this.accum[i] = 0;
        this.lights[i].shadow.needsUpdate = true;
      }
    }
  }

  setupScene(root: THREE.Object3D): void {
    if (!this.enabled) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.userData?.leafShadowCard === true) {
        mesh.layers.set(LEAF_SHADOW_LAYER);
      }
      const material = mesh.material;
      if (!material) return;
      if (Array.isArray(material)) {
        for (const mat of material) this.setupMaterial(mat);
      } else {
        this.setupMaterial(material);
      }
    });
  }

  setupMaterial(material: THREE.Material): void {
    if (!this.enabled) return;
    if (!(material instanceof THREE.MeshStandardMaterial) && !(material instanceof THREE.MeshPhysicalMaterial)) {
      return;
    }
    if (this.hooked.has(material)) return;

    const originalCompile = material.onBeforeCompile;
    const originalCacheKey = material.customProgramCacheKey?.bind(material);
    material.defines = material.defines ?? {};
    material.defines.USE_CSM = 1;
    material.defines.CSM_CASCADES = CASCADE_COUNT;
    if (this.fade) material.defines.CSM_FADE = '';

    material.onBeforeCompile = (shader, renderer) => {
      originalCompile?.call(material, shader, renderer);
      shader.uniforms.CSM_cascades = this.cascadeUniforms.CSM_cascades;
      shader.uniforms.cameraNear = this.cascadeUniforms.cameraNear;
      shader.uniforms.shadowFar = this.cascadeUniforms.shadowFar;
      shader.fragmentShader = injectCascadeLighting(shader.fragmentShader);
    };
    material.customProgramCacheKey = () =>
      `${originalCacheKey ? originalCacheKey() : material.type}|csm${CASCADE_COUNT}${this.fade ? 'fade' : ''}`;
    material.needsUpdate = true;
    this.hooked.set(material, { material, originalCompile, originalCacheKey });
  }

  dispose(): void {
    this.disable();
    for (const light of this.lights) {
      this.parent.remove(light.target);
      this.parent.remove(light);
      light.shadow.map?.dispose();
      light.dispose();
    }
    this.lights.length = 0;
  }

  private syncLightAppearance(): void {
    for (const light of this.lights) {
      light.color.copy(this.sun.color);
      light.intensity = this.enabled ? this.sunIntensity : 0;
      light.castShadow = this.enabled;
    }
  }

  private unhookAll(): void {
    for (const hook of this.hooked.values()) {
      const material = hook.material;
      material.onBeforeCompile = hook.originalCompile;
      if (hook.originalCacheKey) material.customProgramCacheKey = hook.originalCacheKey;
      if (material.defines) {
        delete material.defines.USE_CSM;
        delete material.defines.CSM_CASCADES;
        delete material.defines.CSM_FADE;
      }
      material.needsUpdate = true;
    }
    this.hooked.clear();
  }

  private updateFrustums(): void {
    this.getBreaks();
    this.camera.updateProjectionMatrix();
    this.mainFrustum.setFromProjectionMatrix(this.camera.projectionMatrix, this.maxFar);
    this.mainFrustum.split(this.breaks, this.frustums);
    this.updateShadowBounds();
    this.writeBreakUniforms();
  }

  private getBreaks(): void {
    const far = Math.min(this.camera.far, this.maxFar);
    const near = this.camera.near;
    this.breaks.length = 0;
    const uniform: number[] = [];
    const logarithmic: number[] = [];
    for (let i = 1; i < CASCADE_COUNT; i++) {
      uniform.push((near + (far - near) * (i / CASCADE_COUNT)) / far);
      logarithmic.push((near * (far / near) ** (i / CASCADE_COUNT)) / far);
    }
    for (let i = 1; i < CASCADE_COUNT; i++) {
      this.breaks.push(THREE.MathUtils.lerp(uniform[i - 1], logarithmic[i - 1], 0.5));
    }
    this.breaks.push(1);
  }

  private updateShadowBounds(): void {
    for (let i = 0; i < this.frustums.length; i++) {
      const shadowCam = this.lights[i].shadow.camera;
      const frustum = this.frustums[i];
      const nearVerts = frustum.vertices.near;
      const farVerts = frustum.vertices.far;
      const point1 = farVerts[0];
      const point2 =
        point1.distanceTo(farVerts[2]) > point1.distanceTo(nearVerts[2]) ? farVerts[2] : nearVerts[2];
      let squaredBBWidth = point1.distanceTo(point2);
      if (this.fade) {
        const far = Math.min(this.camera.far, this.maxFar);
        const linearDepth = frustum.vertices.far[0].z / (far - this.camera.near);
        squaredBBWidth += 0.25 * linearDepth * linearDepth * (far - this.camera.near);
      }
      shadowCam.left = -squaredBBWidth / 2;
      shadowCam.right = squaredBBWidth / 2;
      shadowCam.top = squaredBBWidth / 2;
      shadowCam.bottom = -squaredBBWidth / 2;
      shadowCam.updateProjectionMatrix();
    }
  }

  private updateLightPositions(): void {
    _lightOrientationMatrix.lookAt(_origin, this.lightDirection, _up);
    _lightOrientationMatrixInverse.copy(_lightOrientationMatrix).invert();
    for (let i = 0; i < this.frustums.length; i++) {
      const light = this.lights[i];
      const shadowCam = light.shadow.camera;
      const mapSize = Math.max(1, light.shadow.mapSize.x);
      const texelWidth = (shadowCam.right - shadowCam.left) / mapSize;
      const texelHeight = (shadowCam.top - shadowCam.bottom) / mapSize;
      _cameraToLightMatrix.multiplyMatrices(_lightOrientationMatrixInverse, this.camera.matrixWorld);
      this.frustums[i].toSpace(_cameraToLightMatrix, _lightSpaceFrustum);
      _bbox.makeEmpty();
      for (let j = 0; j < 4; j++) {
        _bbox.expandByPoint(_lightSpaceFrustum.vertices.near[j]);
        _bbox.expandByPoint(_lightSpaceFrustum.vertices.far[j]);
      }
      _bbox.getCenter(_center);
      _center.z = _bbox.max.z + LIGHT_MARGIN;
      _center.x = Math.floor(_center.x / texelWidth) * texelWidth;
      _center.y = Math.floor(_center.y / texelHeight) * texelHeight;
      _center.applyMatrix4(_lightOrientationMatrix);
      light.position.copy(_center);
      light.target.position.copy(_center).add(this.lightDirection);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
  }

  private writeBreakUniforms(): void {
    for (let i = 0; i < CASCADE_COUNT; i++) {
      const amount = this.breaks[i] ?? 1;
      const prev = this.breaks[i - 1] ?? 0;
      this.breakUniforms[i].set(prev, amount);
    }
  }

  private updateUniforms(): void {
    this.cascadeUniforms.cameraNear.value = this.camera.near;
    this.cascadeUniforms.shadowFar.value = Math.min(this.camera.far, this.maxFar);
    this.writeBreakUniforms();
  }
}

const CSM_PARS = /* glsl */ `
#if defined( USE_CSM ) && defined( CSM_CASCADES )
uniform vec2 CSM_cascades[CSM_CASCADES];
uniform float cameraNear;
uniform float shadowFar;
#endif
`;

const CSM_DIR_LIGHTS = /* glsl */ `
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct ) && defined( USE_CSM ) && defined( CSM_CASCADES )

	DirectionalLight directionalLight;
	float linearDepth = (vViewPosition.z) / (shadowFar - cameraNear);
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	DirectionalLightShadow directionalLightShadow;
	#endif

	#if defined( USE_SHADOWMAP ) && defined( CSM_FADE )
		vec2 cascade;
		float cascadeCenter;
		float closestEdge;
		float margin;
		float csmx;
		float csmy;

		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {

			directionalLight = directionalLights[ i ];
			getDirectionalLightInfo( directionalLight, directLight );

			#if ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
				cascade = CSM_cascades[ i ];
				cascadeCenter = ( cascade.x + cascade.y ) / 2.0;
				closestEdge = linearDepth < cascadeCenter ? cascade.x : cascade.y;
				margin = 0.25 * pow( closestEdge, 2.0 );
				csmx = cascade.x - margin / 2.0;
				csmy = cascade.y + margin / 2.0;
				if( linearDepth >= csmx && ( linearDepth < csmy || UNROLLED_LOOP_INDEX == CSM_CASCADES - 1 ) ) {

					float dist = min( linearDepth - csmx, csmy - linearDepth );
					float ratio = clamp( dist / margin, 0.0, 1.0 );

					vec3 prevColor = directLight.color;
					directionalLightShadow = directionalLightShadows[ i ];
					directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;

					bool shouldFadeLastCascade = UNROLLED_LOOP_INDEX == CSM_CASCADES - 1 && linearDepth > cascadeCenter;
					directLight.color = mix( prevColor, directLight.color, shouldFadeLastCascade ? ratio : 1.0 );

					ReflectedLight prevLight = reflectedLight;
					RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

					bool shouldBlend = UNROLLED_LOOP_INDEX != CSM_CASCADES - 1 || UNROLLED_LOOP_INDEX == CSM_CASCADES - 1 && linearDepth < cascadeCenter;
					float blendRatio = shouldBlend ? ratio : 1.0;

					reflectedLight.directDiffuse = mix( prevLight.directDiffuse, reflectedLight.directDiffuse, blendRatio );
					reflectedLight.directSpecular = mix( prevLight.directSpecular, reflectedLight.directSpecular, blendRatio );
					reflectedLight.indirectDiffuse = mix( prevLight.indirectDiffuse, reflectedLight.indirectDiffuse, blendRatio );
					reflectedLight.indirectSpecular = mix( prevLight.indirectSpecular, reflectedLight.indirectSpecular, blendRatio );

				}
			#endif

		}
		#pragma unroll_loop_end
	#elif defined (USE_SHADOWMAP)

		#pragma unroll_loop_start
		for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {

			directionalLight = directionalLights[ i ];
			getDirectionalLightInfo( directionalLight, directLight );

			#if ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )

				directionalLightShadow = directionalLightShadows[ i ];
				if(linearDepth >= CSM_cascades[UNROLLED_LOOP_INDEX].x && linearDepth < CSM_cascades[UNROLLED_LOOP_INDEX].y) directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;

				if(linearDepth >= CSM_cascades[UNROLLED_LOOP_INDEX].x && (linearDepth < CSM_cascades[UNROLLED_LOOP_INDEX].y || UNROLLED_LOOP_INDEX == CSM_CASCADES - 1)) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

			#endif

		}
		#pragma unroll_loop_end

	#elif ( NUM_DIR_LIGHT_SHADOWS > 0 )
		getDirectionalLightInfo( directionalLights[0], directLight );
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

	#endif

	#if ( NUM_DIR_LIGHTS > NUM_DIR_LIGHT_SHADOWS)
		#pragma unroll_loop_start
		for ( int i = NUM_DIR_LIGHT_SHADOWS; i < NUM_DIR_LIGHTS; i ++ ) {

			directionalLight = directionalLights[ i ];
			getDirectionalLightInfo( directionalLight, directLight );
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );

		}
		#pragma unroll_loop_end
	#endif

#endif

#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct ) && !defined( USE_CSM )
`;

function csmLightsFragmentBegin(): string {
  const source = THREE.ShaderChunk.lights_fragment_begin;
  const dirStart = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
  if (!source.includes(dirStart)) return source;
  return source.replace(dirStart, CSM_DIR_LIGHTS);
}

function injectCascadeLighting(fragmentShader: string): string {
  let next = fragmentShader;
  if (!next.includes('uniform vec2 CSM_cascades')) {
    next = next.replace('#include <lights_pars_begin>', `${CSM_PARS}\n#include <lights_pars_begin>`);
  }
  if (next.includes('#include <lights_fragment_begin>')) {
    next = next.replace('#include <lights_fragment_begin>', csmLightsFragmentBegin());
  }
  return next;
}
