import { NEBULA_MORPHOLOGY_IDS, NEBULA_SHAPE_IDS } from '../../../NebulaParams'

// Geometry is also needed by the colour of the fully baked volume. Keep this
// small part independent of procedural noise and its seed uniforms.
export const nebulaShapeUniforms = `
  const int NEB_DIFFUSE = ${NEBULA_MORPHOLOGY_IDS.diffuse};
  const int NEB_IONIZED = ${NEBULA_MORPHOLOGY_IDS.ionized};
  const int NEB_SHOCK = ${NEBULA_MORPHOLOGY_IDS.shock};
  const int NEB_FILAMENTARY = ${NEBULA_MORPHOLOGY_IDS.filamentary};
  const int NEB_SYNCHROTRON = ${NEBULA_MORPHOLOGY_IDS.synchrotron};
  const int NEB_DISK = ${NEBULA_SHAPE_IDS.disk};
  const int NEB_SHELL = ${NEBULA_SHAPE_IDS.shell};
  const int NEB_TORUS = ${NEBULA_SHAPE_IDS.torus};
  const int NEB_HOURGLASS = ${NEBULA_SHAPE_IDS.hourglass};

  uniform int   uMorphology;
  uniform int   uShape;
  uniform vec3  uInvAxis;
  uniform float uShapeThickness;
  uniform float uBoundaryWarp;
  uniform mat3  uShapeRotation;
  uniform vec3  uStructureDirection;
  uniform float uStructureStretch;
  uniform vec3  uFilamentOffset;
  uniform float uFilamentFrequency;
  uniform float uFilamentStrength;

  // Stretch internal structure without moving the envelope, lobes or cavities.
  // The axis is normalized on the CPU; its sign does not change the transform.
  vec3 nebStructurePoint(vec3 p) {
    if (uStructureStretch <= 1.0) return p;
    return p - uStructureDirection * dot(p, uStructureDirection) * (1.0 - 1.0 / uStructureStretch);
  }
`

// Shared by the RG8 baker and live fallback. Every feature is attached to
// object space. Its position is independent of the camera and march spacing.
export const nebulaMorphologyChunk = `
  float nebBand(float distanceToSheet, float width) {
    return 1.0 - smoothstep(0.0, width, abs(distanceToSheet));
  }

  // Cooling fronts follow the shape after its boundary warp. Projecting the
  // knot field along radii keeps the heads and their tails on the same ray.
  float nebIonizedGas(vec3 a, float raw, float detail, float ridge, float cells) {
    float r = length(a);
    float t = uShapeThickness;
    vec3 ray = a / max(r, 0.08);
    float corrugation = snoise(ray * 1.7 + uNoiseOffset);
    float knot = snoise(ray * uFilamentFrequency + uFilamentOffset);
    float streamer = nebBand(knot + 0.25 * detail, 0.32);
    float fold = raw * 0.22 + detail * 0.04;
    float front;
    float veil;
    float latitudeGain = 1.0;
    if (uShape == NEB_TORUS) {
      vec2 tube = vec2(length(a.xz) - (1.0 - t), a.y);
      float depth = length(tube) / t + fold + corrugation * 0.13;
      front = nebBand(depth - 0.68, 0.15) + 0.62 * nebBand(depth - 0.38 + raw * 0.19, 0.13);
      veil = 0.28 + 0.65 * smoothstep(0.1, 0.7, depth);
    } else if (uShape == NEB_HOURGLASS) {
      float y = abs(a.y);
      float waist = mix(t, 1.0, y * y);
      float wall = length(a.xz) / waist + fold;
      // Successive ejections engrave curved arcs across the two lobes.
      float latitude = y + 0.038 * raw + 0.064 * wall + corrugation * 0.019;
      float arc = nebBand(sin(39.0 * latitude + 0.93 * sin(13.0 * latitude)), 0.57);
      arc *= smoothstep(0.08, 0.44, y);
      front = nebBand(wall - 0.77, 0.2) * (0.66 + 1.54 * arc) + 0.4 * nebBand(wall - 0.48, 0.15);
      veil = 0.15 + 0.65 * smoothstep(0.12, 0.76, wall) + 0.28 * arc;
      latitudeGain = 0.68 + 0.41 * smoothstep(0.1, 0.62, y) + 0.34 * nebBand(y, 0.115);
    } else {
      float layer = (r - 1.0 + t) / t + fold;
      float pole = abs(ray.y);
      float inner = layer - 0.14 - 0.18 * corrugation + 0.13 * pole;
      float outer = layer - 0.49 + 0.23 * corrugation + 0.09 * raw;
      front = nebBand(inner, 0.135) + 0.85 * nebBand(outer, 0.124);
      veil = 1.04 - 0.76 * smoothstep(0.01, 0.68, layer);
      latitudeGain = 1.15 - 0.85 * smoothstep(0.18, 0.84, pole + 0.23 * corrugation);
    }
    float rays = 1.0 + uFilamentStrength * (2.1 * knot + 3.8 * (streamer - 0.24));
    float broken = mix(0.26, 1.0, cells) * (0.33 + 0.67 * smoothstep(-0.3, 0.26, raw));
    return (0.23 * veil + 0.85 * front + ridge * 0.33) * broken * max(0.08, rays) * latitudeGain;
  }

  // A rippled shock surface and its intersections with folded gas sheets.
  float nebShockGas(vec3 a, float raw, float detail, float ridge, float cells) {
    float layer = (length(a) - 1.0 + uShapeThickness) / uShapeThickness;
    float sheet = nebBand(layer - 0.22 + 0.46 * raw + 0.068 * detail, 0.19);
    float strand = nebBand(raw + 0.044 * detail, 0.085);
    float knots = ridge * (0.4 + 0.6 * strand);
    return 0.055 * cells + 0.14 * strand + 0.24 * knots +
      (0.21 + 0.83 * strand + 0.4 * ridge) * sheet + (1.0 - cells) * (0.23 + 0.53 * strand);
  }

  // Broad, low-contrast centre with softer, equatorial wind wisps. It is
  // deliberately independent of the filaments of the surrounding remnant.
  float nebWindGas(vec3 a, float raw) {
    float radius = length(vec2(length(a.xz), 1.24 * a.y));
    float flow = radius + 0.115 * raw;
    float core = exp(-6.0 * radius * radius);
    float equator = exp(-23.0 * a.y * a.y);
    float wisps = nebBand(flow - 0.33, 0.083) + 0.65 * nebBand(flow - 0.47, 0.067);
    return (0.115 + 0.25 * core + 0.22 * equator * wisps) * (1.0 + raw * 0.93);
  }
`
