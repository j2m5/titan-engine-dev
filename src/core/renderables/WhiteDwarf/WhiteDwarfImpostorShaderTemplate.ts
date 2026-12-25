import { ShaderProps } from '@/core/materials/shaders/AbstractShader'
import { Color, ShaderChunk, Uniform, Vector3 } from 'three'
import { STAR_CORE_INTENSITY } from '@/core/materials/shaders/lib/helpers'

/** Дальний LOD всегда использует точечную калибровку wdShade и общий тонмап композера. */
export const WhiteDwarfImpostorShaderTemplate: ShaderProps = {
  uniforms: {
    uColorBase: new Uniform(new Color()),
    uPlanckX: new Uniform(new Vector3()),
    uCoreIntensity: new Uniform(STAR_CORE_INTENSITY),
    uProximityExposure: new Uniform(1)
  },
  vertexShader: `
    varying vec2 vUv;

    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_vertex']}

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      ${ShaderChunk['logdepthbuf_vertex']}
    }
  `,
  fragmentShader: `
    ${ShaderChunk['common']}
    ${ShaderChunk['logdepthbuf_pars_fragment']}

    uniform vec3 uColorBase;
    uniform vec3 uPlanckX;
    uniform float uCoreIntensity;
    uniform float uProximityExposure;

    varying vec2 vUv;

    #include <planckLimb>
    #include <whiteDwarfSurface>

    void main() {
      ${ShaderChunk['logdepthbuf_fragment']}

      vec2 c = vUv * 2.0 - 1.0;
      float r = length(c);

      float alpha = wdCoverage(r);
      if (alpha <= 0.0) {
        gl_FragColor = vec4(0.0);
        return;
      }

      // Псевдосфера: mu — косинус к взгляду, точный, а не приближённый
      float mu = sqrt(max(1.0 - r * r, 0.0));

      vec3 color = wdShade(mu, uColorBase, uPlanckX, uCoreIntensity, uProximityExposure);

      gl_FragColor = vec4(color, alpha);
    }
  `
}
