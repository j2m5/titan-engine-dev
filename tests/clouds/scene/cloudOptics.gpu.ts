import { sceneCloudLightGLSL } from '@/core/clouds/receivers/sceneCloudLight'
import { Vector2, Vector4, type ShaderMaterial } from 'three'

/** Integrate two known optical depths with the actual installed cloud march. */
export function checkCloudOptics(
  shader: string,
  draw: (fragment: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (condition: boolean, label: string) => void
): void {
  const segment = shader.match(/float transmittance = exp\(-media\.extinction \* stepSize\);[^]*?(?=\n {4}\})/)?.[0]
  const depth = shader.match(/frontDepth = transmittanceSum [^;]*;/)?.[0]
  if (!segment || !depth) throw new Error('Missing cloud radiance integration')
  const fragment = `
struct Medium { float extinction; };
uniform vec2 transmission;
void main() {
  vec3 radianceIntegral=vec3(0.);
  float transmittanceIntegral=1., weightedDistanceSum=0., transmittanceSum=0., frontDepth;
  for (int i=0; i<2; ++i) {
    float stepSize=100., rayDistance=i==0 ? 1000. : 10000.;
    Medium media=Medium(-log(transmission[i]) / stepSize);
    vec3 radiance=vec3(media.extinction);
    ${segment}
  }
  ${depth}
  gl_FragColor=vec4(frontDepth, transmittanceIntegral, radianceIntegral.r, 1.);
}`
  // A 1% wisp in front of a 90% opaque cloud contributes .01 of the
  // incident light, the rear bank contributes .891. Mean distance ≈ 9900 m.
  for (const [front, back, expected] of [
    [0.99, 0.1, 9900],
    [0.1, 0.99, 1010],
    [0.5, 0.5, 4000]
  ]) {
    const [distance, through, scattered] = draw(fragment, { transmission: { value: new Vector2(front, back) } })
    check(Math.abs(distance - expected) < 1, `Cloud depth with transmissions ${front}, ${back}: ${distance} m`)
    check(Math.abs(through + scattered - 1) < 1e-5, 'Depth weighting preserves light and opacity')
  }
}

export function checkCloudScattering(
  shader: string,
  draw: (fragment: string, uniforms: ShaderMaterial['uniforms']) => number[],
  check: (condition: boolean, label: string) => void
): void {
  // Evaluate the installed source and its call site against a controlled
  // atmosphere. The datum is opaque and the upper deck is in direct sun.
  const sourceLight = shader.match(/vec3 sceneCloudReferenceLight\([^]*?\n\}/)?.[0]
  const sourceCall = shader.match(/radiance = sceneCloudReferenceLight\([^;]+;/)?.[0]
  if (!sourceLight || !sourceCall) throw Error('Missing reference light')
  const elevated = (km: number, mu: number, direct: number, visibility = 1, deck = 0, tau = 10) =>
    draw(
      `uniform vec4 fixture;
    uniform float deck, tau;
    struct Medium { vec4 weight; };
    const vec4 minLayerHeights = vec4(70.,50.,55.,0.);
    const vec4 cloudDeckMask = vec4(0., 0., 1., 0.);
    ${sceneCloudLightGLSL}
    const bool sceneCloudSourceSunTint = true, sceneCloudSourceSkyAmbient = true;
    const float sceneCloudSourceSunStrength = 1., sceneCloudSourceSkyStrength = 1.;
    const float sceneCloudSourceAmbientSunRef = .5, sceneCloudLambert = 1.;
    const float sceneCloudSourceAmbient = .4, skyLightScale = 1.;
    const float sceneCloudSourceDatumKm = 6000., sceneCloudSourceTopKm = 6090., sceneCloudSourceBottomKm = 5999.;
    const vec3 sceneCloudLightColor = vec3(1.);
    vec3 sunTintAt(float r, float mu) { return vec3(smoothstep(6000.,6050.,r) * step(0.,mu)); }
    vec3 skyAmbientTintAt(float r, float mu) { return sunTintAt(r,mu) * .5; }
    vec3 sunTint(float mu) { return sunTintAt(sceneCloudSourceDatumKm,mu); }
    vec3 skyAmbientTint(float mu) { return skyAmbientTintAt(sceneCloudSourceDatumKm,mu); }
    float approximateMultipleScattering(float t,float c) { return fixture.z; }
    #define eclipseLightAt(a,b,c,d,e,f) vec3(fixture.w)
    ${sourceLight}
    void main() {
      vec3 surfaceNormal = vec3(0.,1.,0.), sunDirection = vec3(0.,fixture.y,0.);
      vec3 position = surfaceNormal * ((6000. + fixture.x) * 1000.);
      float height=fixture.x;
      float opticalDepth=tau, cosTheta=0., skyGradient=.62, sceneCloudUnshadowedPhase=1.;
      Medium media = Medium(vec4(0.,1.-deck,deck,0.));
      vec3 radiance;
      ${sourceCall}
      gl_FragColor=vec4(radiance,1.);
    }`,
      { fixture: { value: new Vector4(km, mu, direct, visibility) }, deck: { value: deck }, tau: { value: tau } }
    )[0]
  const lit = elevated(58, 0.5, 1)
  const shaded = elevated(58, 0.5, 0)
  check(
    lit > 0.5 && shaded > 0.05 && shaded < lit,
    'Sun and sky reach an elevated deck above a dark datum: ' + [lit, shaded]
  )
  check(elevated(0, 0.5, 1) < 1e-6, 'At the datum the receiver and volume use the same light')
  check(
    elevated(58, -0.5, 1) === 0 && elevated(58, 0.5, 1, 0) === 0,
    'Elevation cannot cancel night or eclipse visibility'
  )

  // With the single-scattered beam extinguished, a continuous bright
  // deck transports diffuse daylight even directly under the subsolar point.
  const transmitted = elevated(58, 1, 0, 1, 1)
  check(
    transmitted > 0.14 && transmitted < 0.65 && elevated(58, 1, 0, 1, 1, 25) < transmitted,
    'Optically thick deck transmits bounded diffuse sunlight: ' + transmitted
  )
  check(
    elevated(58, 1, 0, 1, 0) === 0 && elevated(58, 1, 0, 0, 1) === 0 && elevated(58, -1, 0, 1, 1) === 0,
    'Deck diffusion stays local and respects eclipse and night'
  )
  const below = elevated(52, 1, 0, 1, 0)
  check(below > 0.07 && below < transmitted, 'A broken bank below the deck receives softer light: ' + below)
  check(elevated(52, -1, 0, 1, 0) === 0, 'No light leaks through the deck at night')
  check(Math.abs(elevated(58, 1, 1, 1, 1, 0) - 1) < 1e-5, 'The lit face gains no extra irradiance')

  // A far ray can stay inside the shadow map's UV rectangle long
  // after crossing its fitted frustum, especially facing the sun.
  const tail = shader.match(/float sampleShadowOpticalDepth\([^]*?\n\}/)?.[0]
  if (!tail) throw new Error('Missing cloud shadow sampler')
  const attenuation = (distance: number) =>
    draw(
      `uniform float distanceMeters;
     const float cameraNear=1., shadowFar=200000.;
     #define viewMatrix mat4(1.)
     const vec2 shadowIntervals[1]=vec2[1](vec2(0.,1.));
     float getDistanceToShadowTop(vec3 p) { return 80000.; }
     vec3 ecefToWorld(vec3 p) { return p; }
     int getFadedCascadeIndex(mat4 m, vec3 p, vec2 i[1], float n, float f, float j) { return 0; }
     float sampleShadowOpticalDepthPCF(vec3 p, float top, float bias, float r, int c) { return 1.; }
     ${tail}
     void main() { gl_FragColor=vec4(sampleShadowOpticalDepth(vec3(0.,0.,-distanceMeters),0.,0.,.5)); }`,
      { distanceMeters: { value: distance } }
    )[0]
  check(attenuation(100000) === 1, 'Retain the interior of a cloud shadow cascade')
  const edge = attenuation(180000)
  check(edge > 0 && edge < 1, 'Last cloud cascade fades before its far plane')
  check(attenuation(250000) === 0, 'No stretched shadow tails outside the cascade frustum')

  // Probe the generated multi-layer band material. A bright upper
  // surface and a deeper, more saturated interior share the map's hue.
  const blend = shader.match(
    /vec3 cloudAlbedo = vec3\(0\.0\);[^]*?(?=radiance \*= media\.scattering \* cloudAlbedo;)/
  )?.[0]
  if (!blend) throw Error('Missing layer albedo blend')
  const band = (r: number, g: number, b: number, h: number) =>
    draw(
      `uniform vec4 fixture;
     struct Medium { vec4 weight; };
     void main() {
       Medium media=Medium(vec4(1.,0.,0.,0.));
       vec3 cloudLayerTint[4]=vec3[4](vec3(1.),vec3(1.),vec3(1.),vec3(1.));
       vec4 cloudLayerStrength=vec4(1.);
       float skyGradient=.5+.5*fixture.w;
       vec3 cloudColor=fixture.rgb;
       ${blend}
       gl_FragColor=vec4(cloudAlbedo,1.);
     }`,
      { fixture: { value: new Vector4(r, g, b, h) } }
    )
  for (const [r, g, b] of [
    [0.42, 0.34, 0.28],
    [0.22, 0.39, 0.61]
  ]) {
    const low = band(r, g, b, 0.25),
      high = band(r, g, b, 0.85)
    check(high[1] > low[1] * 1.18, 'The tops of giant belts stand out from their flanks: ' + [low, high])
    check(
      [low, high].every((a) => a.every((x) => x >= 0 && x <= 1) && (a[0] - a[2]) * (r - b) > 0),
      'Belt scattering keeps the mapped warm or cold hue'
    )
  }
  check(
    band(0, 0, 0, 0.9)
      .slice(0, 3)
      .every((x) => x === 0),
    'Dark map areas acquire no extra light'
  )

  // Isolate how the installed march redistributes incoming unit radiance.
  // The atmosphere and shadow-map pass have their own integration tests.
  const source = shader.match(/radiance \*= media\.scattering \* cloudAlbedo;[^]*?(?=#ifdef DEBUG_SHOW_CASCADES)/)?.[0]
  if (!source) throw new Error('Missing cloud scattering')
  const fragment = `
#define POWDER
uniform vec4 fixture;
const vec4 minLayerHeights = vec4(70.,50.,55.,0.);
const float height = 72.;
const vec4 cloudDeckMask = vec4(0.,0.,1.,0.);
uniform float span, incident, powderScale;
const float powderExponent = 150.;
struct Medium { float extinction; float scattering; vec4 weight; };
void main() {
  vec3 radiance = vec3(incident), cloudAlbedo = vec3(1.);
  vec4 cloudThickness = vec4(span);
  float cosTheta = fixture.x, opticalDepth = fixture.y;
  float skyGradient = .5 + .5 * fixture.z, sunRayDistance = .4 * span;
  Medium media = Medium(fixture.w / span, 1., vec4(1.,0.,0.,0.));
  ${source}
  gl_FragColor=vec4(radiance,1.);
}`
  const sample = (cosine: number, tau: number, h: number, span = 3000, incident = 1, powder = 0) =>
    draw(fragment, {
      fixture: { value: new Vector4(cosine, tau, h, 2) },
      span: { value: span },
      incident: { value: incident },
      powderScale: { value: powder }
    })
  const crest = sample(0, 0.3, 0.85)[0]
  const base = sample(0, 0.3, 0.12)[0]
  const rim = sample(0.985, 0.3, 0.85)[0]
  const shoulder = sample(0, 1, 0.6)[0]
  check(crest > shoulder * 2 && shoulder > 0.1, 'Lit crowns stand out against shaded shoulders: ' + [crest, shoulder])
  check(crest > base * 1.2 && base > 0, 'A cloud base receives less sky light than its crown')
  check(rim > crest * 1.3 && rim < 6, 'Backlit edges have a bounded forward lobe')
  check(sample(0.985, 8, 0.85)[0] < crest, 'Deep shadow suppresses the bright edge')
  check(
    sample(1, 0, 0.8, 3000, 0)
      .slice(0, 3)
      .every((x) => x === 0),
    'Cloud scattering creates no night light'
  )
  const terrestrial = sample(0, 0.5, 0.65, 3000, 1, 0.4)
  const giant = sample(0, 0.5, 0.65, 30000, 1, 0.4)
  check(
    terrestrial.slice(0, 3).every((x, i) => Math.abs(x - giant[i]) < 0.0001),
    'Equal optical thickness has the same response across physical scales'
  )
}
