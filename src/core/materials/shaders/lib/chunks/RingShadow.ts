export const ringShadowUniforms = `
  uniform float shadowRingsInnerRadius;
  uniform float shadowRingsOuterRadius;
  uniform sampler2D shadowRingsTexture;
  uniform float uRingSunTan;
`

export const ringShadowFunctions = `
  // Тень кольца с полутенью: ширина по радиусу кольца растёт с расстоянием d до плоскости
  // вдоль луча к солнцу (d·tg углового радиуса солнца); 5 выборок треугольным ядром
  // (CPU-зеркало — src/core/eclipse/ringPenumbraMath.ts; щелей лунок оно не моделирует —
  // маска ringGapShadowMask тапа есть только здесь); вне кольца — прозрачно
  vec3 getShadowFromRings(vec3 lightColor, vec3 lightDir) {
    vec3 ringNormal = vec3(0.0, 1.0, 0.0);
    float directionOnNormal = dot(lightDir, ringNormal);
    vec3 surfacePoint = vPosition;
    #ifdef USE_BODY_FIGURE
      surfacePoint *= uBodyAxes;
    #endif
    float d = directionOnNormal == 0.0 ? 0.0 : dot(surfacePoint, ringNormal) / directionOnNormal;
    vec3 pointOnRingPlane = -d * lightDir + surfacePoint;
    float distanceOnPlane = length(pointOnRingPlane - dot(pointOnRingPlane, ringNormal) * ringNormal);
    float span = shadowRingsOuterRadius - shadowRingsInnerRadius;
    float u = (distanceOnPlane - shadowRingsInnerRadius) / span;
    float du = min(d * uRingSunTan / span, 4.0);
    // Производные до неоднородного return: иначе implicit LOD не определён.
    // Смещение каждого тапа тоже меняется по экрану вместе с шириной полутени.
    vec2 ringDx = dFdx(vec2(u, du));
    vec2 ringDy = dFdy(vec2(u, du));
    // На D3D11 один ранний выход внутри группы 2×2 может обнулить градиент
    // у соседнего освещённого пикселя. Оставляем полосу шириной в производную,
    // маску стороны плоскости применяем после выборок.
    if (d < -fwidth(d)) return lightColor;
    float opacity = 0.0;
    for (int k = 0; k < 5; k++) {
      float weight = k == 2 ? 3.0 : (k == 1 || k == 3 ? 2.0 : 1.0);
      float offset = (float(k) - 2.0) * 0.5;
      float uk = u + offset * du;
      // Тот же градиент задаёт и уровень mip, и радиальную ширину пикселя для щелей.
      vec2 gradient = vec2(ringDx.x + offset * ringDx.y, ringDy.x + offset * ringDy.y);
      float a = texture2DGradEXT(shadowRingsTexture, vec2(uk, 0.0),
        vec2(gradient.x, 0.0), vec2(gradient.y, 0.0)).a
        * step(0.0, uk) * step(uk, 1.0)
        * ringGapShadowMask(shadowRingsInnerRadius + uk * span, length(gradient) * span);
      opacity += weight * a;
    }
    return d > 0.0 ? lightColor * (1.0 - opacity / 9.0) : lightColor;
  }
`

export const ringShadowFragment = `
  lightColor = getShadowFromRings(lightColor, normalize(vLocalLightDirection));
  finalColor *= lightColor;
`
