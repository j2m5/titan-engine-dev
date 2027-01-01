export const fieldMath = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
uniform sampler3D lattice;
const float edge = 17.5;
const float pi = 3.14159265;
float sat(float v) { return clamp(v, 0., 1.); }
float sq(float v) { return v*v; }
float gauss(float v) { return exp(-0.5*v*v); }
float n3(vec3 p) {
   vec3 f = fract(p);
   vec3 v = floor(p)+f*f*(3.-2.*f);
   return textureLod(lattice, (v+.5)/128., 0.).r*2.-1.;
}
vec2 bar(vec2 p) {
   return mat2(.484, .875, .875, -.484)*p;
}
`

export const medium = /* glsl */ `
${fieldMath}
uniform highp sampler2D disk;
uniform vec3 eye;
uniform mat3 basis;
uniform vec2 res;
uniform float lens;
uniform float extinction;
uniform float clouds;
// Synthetic young associations placed at emission maxima in the procedural disk.
const vec3 cloudA = vec3(1.653, 8.156, .104);
const vec3 cloudB = vec3(-.551, 8.737, -.013);
const vec3 cloudC = vec3(.124, 8.806, .024);
vec2 uvMap(vec2 p) { return p*(.5/edge)+.5; }
vec4 field(vec2 p, float m) {
   vec4 v = textureLod(disk, uvMap(p), m);
   return v*v*vec4(3., 16., 16., 12.);
}
float v3(vec3 p) { return textureLod(lattice, (p+.5)/128., 0.).r*2.-1.; }

float plane(vec2 p) {
   float r = length(p);
   return .018*n3(vec3(p*1.6, 67.))+.047*n3(vec3(p*.49, 79.))
   +.40*sq(sat((r-8.)*.116))*dot(p, vec2(.975, .221))/max(1., r);
}
vec2 span(vec3 ro, vec3 rd) {
    vec3 inv = 1./(sign(rd+vec3(1e-10))*max(vec3(1e-8), abs(rd)));
    vec3 sa = (-vec3(edge, edge, 2.95)-ro)*inv;
    vec3 sb = ( vec3(edge, edge, 2.95)-ro)*inv;
    vec3 mn = min(sa, sb), mx = max(sa, sb);
    return vec2(max(0., max(max(mn.x, mn.y), mn.z)), min(min(mx.x, mx.y), mx.z));
}
vec3 ray(vec2 uv) { return normalize(basis*vec3((uv-.5)*res/res.y*lens, 1.)); }
vec3 dusty(vec3 p) {
    vec3 a = p*5.7;
    float n = v3(a);
    float h = v3(p.yzx*13.8+vec3(31., -23., 55.)+n*.87);
    float g = v3(p.zxy*32.6+43.+vec3(n, h, h)*1.41);
    float k = v3(p*85.6+g*1.41);
    return vec3(1.06*n+1.23*h+1.19*g+.81*k, n+.5*h+.4*k, g);
}
// Emissive shells and clumpy dust around three young associations.
vec3 region(vec3 p, vec3 n, inout float tauStep, float dt) {
    vec3 q = p-cloudA;
    if (abs(p.x)<1.) {
        q = p.x<-.22?p-cloudB:p-cloudC;
    }
    float d = length(q);
    if (d>.195) return vec3(0.);
    float x = length(q*vec3(.86, .917, 1.08))/.056;
    float w = exp(-x*x*.75);
    vec3 u = q*21.;
    float c = v3(u+25.37);
    float h = v3(u*3.1+vec3(n.x, c, n.z)*.64);
    float b = v3(u.yzx*7.16+12.+vec3(h, c, h)*.70);
    float f = v3(u.zxy*21.6+17.+b);
    float micro = v3(u*43.91+vec3(f, f, c)*.87);
    float ridge = v3(u.zxy*12.23+vec3(c, h, b)*.77);
    float dustRidge = v3(u.zxy*3.35+vec3(h, c, h)*.6);
    float offset = x+.19*n.x+.35*c+.21*h+.18*b+.12*f+.063*micro;
    float knots = exp(1.09*c+1.35*h+1.46*b+1.35*f+micro*.95-.95);
    float line = sq(gauss((offset-.81)/.181));
    float clump = gauss((offset-1.07)/.27)*exp(2.1*dustRidge+ridge);
    tauStep *= mix(.056, 1., smoothstep(.096, .195, d));
    tauStep += dt*73.*clump*knots*extinction;
    vec3 emission = vec3(2.42, .51, .51)*line*knots*exp(-1.3*dustRidge)*2.9;
    emission += vec3(.30, 1.6, 2.55)*gauss(x/.46)*knots*2.25;
    emission += vec3(.22, .15, .39)*w;
    return emission*(1.-smoothstep(.115, .194, d))*clouds;
}

float opacity(vec3 p, vec3 n, float t, float z, float hzDust, vec4 mask) {
    float small = 0.;
    if (t<4.2) {
        float fractal = v3(p.zxy*185.3+32.+n.y);
        small = (.93*fractal+.74*v3(p.xyz*435.2+fractal)-.17)*(1.-smoothstep(1.6, 4.2, t));
    }
    float density = exp(1.34*n.x+1.01*n.y-1.10+small);
    float absorb = 6.65*mask.b*hzDust*density+.059*mask.r*exp(-z*5.);
    return absorb;
}
// The same nonlinear ray spacing is used for the volume and the stellar dust lookup.
float warp(float D, float start) {
    return max(.013, log(1.+D/.14)*(1.-smoothstep(.15, 2.65, abs(eye.z)))*(1.-smoothstep(.0, 1.3, start)));
}
`
