export const screenVertex = /* glsl */ `
precision highp float;
out vec2 vUV;
void main() {
    vUV = vec2(float((gl_VertexID << 1)&2), float(gl_VertexID&2));
    gl_Position = vec4(2.*vUV-1., 0., 1.);
}
`

export const copyFragment = /* glsl */ `
precision highp float;
in vec2 vUV;
out vec4 result;
uniform sampler2D inputTex;
uniform vec2 offset;
uniform float scale;
void main() {
  vec2 d = offset;
  result = .25*scale*(texture(inputTex, vUV+d)+texture(inputTex, vUV-d)+texture(inputTex, vUV+vec2(-d.x, d.y))+texture(inputTex, vUV+vec2(d.x, -d.y)));
}
`

export const postFragment = /* glsl */ `
precision highp float;
in vec2 vUV;
out vec4 result;
uniform sampler2D mainTex;
uniform sampler2D shine;
uniform float exposure;
uniform float bloom;
void main() {
    vec2 p = vUV;
    vec3 light = texture(mainTex, p).rgb;
    vec3 haze = texture(shine, p).rgb;
    light = (light+haze*bloom)*exposure;
    light *= 1.-.54*dot(p-.5, p-.5);
    vec3 c = light*(2.51*light+.017)/(light*(2.43*light+.59)+.14);
    float dither = fract(52.982*.99999*fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))-.5;
    result = vec4(pow(clamp(c, 0., 1.), vec3(.4545))+dither*(1./255.), 1.);
}
`
