import { waterShoreFunctions } from './WaterShoreRelief'

/** Signed column depth from TerrainHeightField's bilinear DEM, with a centred slope for the foam band. */
export const waterHeightFunctions = /* glsl */ `
  uniform highp usampler2DArray uWaterHeightMap;
  uniform vec2 uWaterHeightSize;
  // sea level minus map minimum, metres per raw unit, north/south pole row means
  uniform vec4 uWaterHeightDecode;
  ${waterShoreFunctions}

  float waterRawHeight(int index, ivec2 page) {
    int row = index / page.x;
    return float(texelFetch(uWaterHeightMap, ivec3(index % page.x, row % page.y, row / page.y), 0).r);
  }

  vec3 waterCellAndSlope(vec2 cell, ivec2 origin, bool foamSlope, bool localSlope, out float minCellDepth) {
    ivec2 size = ivec2(uWaterHeightSize);
    ivec2 page = textureSize(uWaterHeightMap, 0).xy;
    float fromNorth = clamp(cell.y + 0.5 + float(origin.y), 0.0, uWaterHeightSize.y);
    cell.y = clamp(cell.y, -float(origin.y), float(size.y - 1 - origin.y));
    ivec2 base = origin + ivec2(floor(cell));
    vec2 f = fract(cell);
    int west = base.x < 0 ? base.x + size.x : (base.x >= size.x ? base.x - size.x : base.x);
    int east = west + 1 == size.x ? 0 : west + 1;
    int north = base.y * size.x;
    int south = min(base.y + 1, size.y - 1) * size.x;
    float nw = waterRawHeight(north + west, page);
    float ne = waterRawHeight(north + east, page);
    float sw = waterRawHeight(south + west, page);
    float se = waterRawHeight(south + east, page);
    float cellHigh = max(max(nw, ne), max(sw, se));
    float n = mix(nw, ne, f.x), s = mix(sw, se, f.x);
    // Subtract the datum at each corner before interpolation. A gentle beach
    // can vary by only a few centimetres across an entire kilometre-wide cell.
    vec4 depths = uWaterHeightDecode.x - vec4(nw, ne, sw, se) * uWaterHeightDecode.y;
    float depth = mix(mix(depths.x, depths.y, f.x), mix(depths.z, depths.w, f.x), f.y);
    vec2 slope = vec2(0.0);
    if (foamSlope && localSlope) {
      slope = vec2(mix(ne - nw, se - sw, f.y), mix(sw - nw, se - ne, f.x));
    } else if (foamSlope) {
      // Difference of the interpolated bed at +/- half a texel. Reuse the four
      // cell corners: each axis needs just the two samples on its missing side.
      bool before = f.x < 0.5;
      int outerX = before ? (west == 0 ? size.x - 1 : west - 1) : (east + 1 == size.x ? 0 : east + 1);
      float outer = mix(waterRawHeight(north + outerX, page), waterRawHeight(south + outerX, page), f.y);
      float adjacent = before ? mix(nw, sw, f.y) - outer : outer - mix(ne, se, f.y);
      slope.x = mix(mix(ne - nw, se - sw, f.y), adjacent, abs(f.x - 0.5));

      int middleY = min(int(fromNorth), size.y - 1);
      bool northIsMiddle = base.y == middleY;
      int outerRow = clamp(middleY + (northIsMiddle ? -1 : 1), 0, size.y - 1) * size.x;
      float outerY = mix(waterRawHeight(outerRow + west, page), waterRawHeight(outerRow + east, page), f.x);
      float middle = northIsMiddle ? n : s;
      float t = fromNorth - float(middleY);
      float loY = max(0.0, fromNorth - 0.5), hiY = min(uWaterHeightSize.y, fromNorth + 0.5);
      float lo = loY < 0.5 ? mix(uWaterHeightDecode.z, middle, 2.0 * loY)
                            : mix(northIsMiddle ? outerY : n, middle, t);
      float hi = uWaterHeightSize.y - hiY < 0.5 ? mix(uWaterHeightDecode.w, middle, 2.0 * (uWaterHeightSize.y - hiY))
                                               : mix(middle, northIsMiddle ? s : outerY, t);
      slope.y = (hi - lo) / (hiY - loY);
    }
    // Between the final texel centre and the pole, every meridian converges
    // on one row mean. The zonal slope fades by the same factor.
    float fromPole = min(fromNorth, uWaterHeightSize.y - fromNorth);
    if (fromPole <= 0.5) {
      bool northern = fromNorth <= 0.5;
      float pole = northern ? uWaterHeightDecode.z : uWaterHeightDecode.w;
      cellHigh = max(cellHigh, pole);
      slope.x *= 2.0 * fromPole;
      depth = mix(uWaterHeightDecode.x - pole * uWaterHeightDecode.y, depth, 2.0 * fromPole);
    }
    minCellDepth = uWaterHeightDecode.x - cellHigh * uWaterHeightDecode.y;
    return vec3(depth, slope * uWaterHeightDecode.y);
  }

  vec3 waterColumnAndSlope(vec2 uv, bool foamSlope, out float minCellDepth) {
    vec2 cell = vec2(fract(uv.x), 1.0 - uv.y) * uWaterHeightSize - 0.5;
    return waterCellAndSlope(cell, ivec2(0), foamSlope, false, minCellDepth);
  }

  float waterSignedDepth(vec2 uv) {
    float unused;
    return waterColumnAndSlope(uv, false, unused).x;
  }

`

export const waterBathymetryFunctions = /* glsl */ `
  ${waterHeightFunctions}
  // Within a bilinear DEM cell the signed depth along a straight transect
  // is a quadratic. Find the first zero, including a narrow strip of land
  // between two wet endpoints. A value of 1 means that the whole span is wet.
  float waterCoastRoot(float start, float middle, float end) {
    float a = 2.0 * (start + end - 2.0 * middle);
    float b = end - start - a;
    float t = a > 0.0 ? clamp(-b / (2.0 * a), 0.0, 1.0) : 1.0;
    if (min(end, start + t * (b + a * t)) > 0.0) return 1.0;
    return clamp(2.0 * start / max(-b + sqrt(max(0.0, b * b - 4.0 * a * start)), 1e-12), 0.0, 1.0);
  }

  // Search one metre-parameterised direction across the signed DEM. The caps
  // have their own half cell and waterSignedDepth wraps longitude.
  float waterShoreTransect(vec2 uv, float depth, float minCellDepth, vec2 velocity, float rangeMeters) {
    vec2 uvPerMeter = velocity * vec2(1.0, -1.0) / uWaterHeightSize;
    vec2 cell = vec2(fract(uv.x), 1.0 - uv.y) * uWaterHeightSize - 0.5;
    vec2 boundary = mix(ceil(cell) - 1.0, floor(cell) + 1.0, step(vec2(0.0), velocity));
    vec2 interval = 1.0 / max(abs(velocity), vec2(1e-15));
    vec2 next = abs(boundary - cell) * interval;
    float limit = rangeMeters;
    if (uvPerMeter.y > 0.0) limit = min(limit, (1.0 - uv.y) / uvPerMeter.y);
    if (uvPerMeter.y < 0.0) limit = min(limit, -uv.y / uvPerMeter.y);
    // A bilinear surface stays within its corner heights. A fully wet cell
    // containing this entire segment needs no further texture fetches. At an
    // exact boundary a negative step starts in the preceding cell instead.
    bool enteringPrevious = (cell.x == floor(cell.x) && velocity.x < 0.0)
                         || (cell.y == floor(cell.y) && velocity.y < 0.0);
    if (minCellDepth > 0.0 && limit <= min(next.x, next.y) && !enteringPrevious) return rangeMeters;
    float previous = 0.0;
    for (int i = 0; i < 6; ++i) {
      float distance = min(limit, min(next.x, next.y));
      float end = waterSignedDepth(uv + uvPerMeter * distance);
      float middle = waterSignedDepth(uv + uvPerMeter * (0.5 * (previous + distance)));
      float fraction = waterCoastRoot(depth, middle, end);
      if (fraction < 1.0 || end <= 0.0) return mix(previous, distance, fraction);
      if (distance >= limit) return rangeMeters;
      next += step(next, vec2(distance)) * interval;
      previous = distance;
      depth = end;
    }
    // Very wide authored surf or compressed polar texels can span many cells.
    // Bound the cost and require an actual dry sample for the remaining reach.
    float hi = limit;
    if (waterSignedDepth(uv + uvPerMeter * hi) > 0.0) return rangeMeters;
    for (int i = 0; i < 6; ++i) {
      float mid = 0.5 * (previous + hi);
      if (waterSignedDepth(uv + uvPerMeter * mid) > 0.0) previous = mid;
      else hi = mid;
    }
    return hi;
  }

  float waterShoreDistance(vec2 uv, vec3 column, float minCellDepth, vec2 texelMeters, float rangeMeters) {
    vec2 spacing = max(texelMeters, vec2(1e-5));
    vec2 gradient = column.yz / spacing;
    float rise = length(gradient);
    if (column.x <= 0.0) return rise > 0.0 ? 0.0 : rangeMeters;
    #ifdef USE_SHORE_RELIEF
      // The unperturbed DEM transect misses sub-cell coves. Use the
      // tangent to the displaced bed, as on the camera-relative grid.
      return rise > 1e-6 ? min(rangeMeters, column.x / rise) : rangeMeters;
    #else
    if (rise > 0.0) return waterShoreTransect(uv, column.x, minCellDepth, gradient / (rise * spacing), rangeMeters);
    // A level shelf has no preferred uphill direction. Check its four axial
    // transects, shrinking the search radius after each actual shoreline hit.
    float nearest = rangeMeters;
    for (int i = 0; i < 4; ++i) {
      vec2 axis = i < 2 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
      if (i == 1 || i == 3) axis = -axis;
      nearest = waterShoreTransect(uv, column.x, minCellDepth, axis / spacing, nearest);
    }
    return nearest;
    #endif
  }

  float waterCoastCoverage(float columnDepth, float pixelSpan) {
    if (pixelSpan <= 0.0) return step(0.0, columnDepth);
    return clamp(0.5 + columnDepth / pixelSpan, 0.0, 1.0);
  }
`
