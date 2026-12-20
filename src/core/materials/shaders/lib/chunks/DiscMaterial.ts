// Общий для сферы и патчей фрагмент. Все выборки остаются в UV исходной карты.
export const discMaterialFunctions = /* glsl */ `
  #ifdef USE_DISC_MATERIAL
    uniform vec4 uDiscTone;     // медианная яркость, контраст, локальный контраст, насыщенность
    uniform vec4 uDiscResponse; // яркость, рассеяние, иней, глянец

    float discLuma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    vec3 discAlbedo(vec3 source, vec2 uv, float pixel, float weight) {
      if (weight <= 0.0) return source;
      float pivot = uDiscTone.x;
      float y = discLuma(source);
      float delta = (y - pivot) * (uDiscTone.y - 1.0);

      // Контраст по соседнему масштабу той же карты. След считаем по направлению,
      // чтобы переход 1→0 на нулевом меридиане не сбрасывал его в последний mip.
      float texel = 6.28318530718 / float(textureSize(diffuseMap, 0).x);
      float resolved = 1.0 - smoothstep(0.018, 0.060, max(pixel, texel));
      if (resolved > 0.0) {
        float lod = log2(max(0.038, pixel * 2.8) / texel);
        float mean = discLuma(textureLod(diffuseMap, uv, lod).rgb);
        delta += (y - mean) * uDiscTone.z * resolved;
      }

      // Мягкие пределы у тёмных морей и у почти белых ледников.
      float room = max(0.025, delta < 0.0 ? y : 1.0 - y);
      float tone = y + delta * room / (room + abs(delta));
      vec3 color = mix(vec3(y), source, uDiscTone.w);
      color *= clamp(tone / max(y, 0.0001), 0.38, 1.8);
      float frost = uDiscResponse.z;
      float shade = 1.0 - smoothstep(0.62, 1.09, tone / pivot);
      color *= 1.0 + frost * mix(vec3(-0.035, 0.0, 0.038), vec3(-0.18, -0.035, 0.14), shade);
      return mix(source, clamp(color * uDiscResponse.x, 0.0, 1.0), weight);
    }

    float discReflectance(float direct, float nl, vec3 albedo, vec3 sun, vec3 eye, float weight) {
      if (weight <= 0.0 || nl <= 0.0) return direct;
      vec3 radial = normalize(vNormal);
      float mu = clamp(dot(radial, eye), 0.0, 1.0);
      float response = direct;
      #ifdef USE_REGOLITH
        // Сохраняем измеряемую по фазе вспышку реголита, добавляя рассеяние
        // на светлых зёрнах. На краю освещённого диска лёд не выгорает.
        float diffuse = uDiscResponse.y * uRegolithMix;
        response = mix(direct, nl, diffuse) * mix(1.0, 0.71 + 0.29 * mu, diffuse);
      #endif
      #ifdef USE_DISC_BANDS
        response *= 0.76 + 0.24 * mu;
      #endif
      if (uDiscResponse.z > 0.0) {
        float gloss = uDiscResponse.w;
        float fresh = smoothstep(0.54, 1.16, discLuma(albedo) / uDiscTone.x);
        vec3 h = sun + eye;
        float nh = clamp(dot(radial, h) * inversesqrt(max(dot(h, h), 1e-6)), 0.0, 1.0);
        float sheen = pow(nh, mix(6.0, 54.0, gloss * gloss));
        response += uDiscResponse.z * (0.12 + 0.42 * gloss) * fresh * sheen * nl;
      }
      return mix(direct, response, weight);
    }
  #endif
`
