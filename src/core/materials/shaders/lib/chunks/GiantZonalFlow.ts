// A stationary circulation in the rotating body frame. The same mapping
// drives the disc, volume density, colour and shadow samples. The squared
// tapers keep the poles fixed and longitude continuous at the seam.
export const zonalFlowFunctions = /* glsl */ `
  uniform vec4 uZonalFlow;

  vec2 zonalMapUv(vec2 uv) {
    const float pi = 3.14159265359;
    float lat = (uv.y - 0.5) * pi;
    float belt = cos(lat);
    float seam = sin(pi * uv.x);
    float phase = uZonalFlow.w;
    float latitude = uZonalFlow.x + uZonalFlow.y * sin(2.0 * lat)
                   + 0.011 * sin(6.7 * lat + phase);
    float drift = uZonalFlow.z * (0.82 * sin(3.0 * lat + phase) + 0.18 * sin(8.0 * lat - phase));
    return uv + belt * belt * vec2(seam * seam * drift, latitude);
  }
`
