import { medium } from './medium'

export const starsVertex = /* glsl */ `
${medium}
uniform float strength;
uniform int refine;
uniform sampler2D closeDust;
uniform sampler2D farDust;
float column(vec3 rd, float d, int count) {
    vec2 ends = span(eye, rd);
    float entry = ends.x;
    float D = min(d, ends.y)-entry;
    if (D <= .00001) return 0.;
    float tau = 0.;
    float dt = D/float(count);
    for (int k = 0; k<1024; k++) {
        if (k >= count || tau>10.) break;
        float t = entry+(float(k)+.5)*dt;
        vec3 p = eye+rd*t;
        float r = length(p.xy);
        float z = abs(p.z-plane(p.xy));
        if (r>edge || z>.83) continue;
        float hzDust = gauss(z/(.078+.004*max(0., r-8.)));
        vec3 n = dusty(p);
        float dust = opacity(p, n, t, z, hzDust, field(p.xy, 0.))*extinction*dt;
        if (p.y>7.90 && p.y<9.01 && p.x>-.8 && p.x<1.9 && clouds>0.)
            region(p, n, dust, dt);
        tau += dust;
    }
    return tau;
}
float obscuration(vec3 dir, float d, vec2 uv) {
    vec2 ends = span(eye, dir);
    if (ends.y <= ends.x || d <= ends.x) return 0.;
    float a = sat((d-ends.x)/max(.000001, ends.y-ends.x));
    float w = warp(ends.y-ends.x, ends.x);
    float u = log(1.+a*(exp(w)-1.))/w;
    vec4 lo = textureLod(closeDust, uv, 0.);
    vec4 hi = textureLod(farDust, uv, 0.);
    float x = 8.*sat(u);
    int i = min(7, int(x));
    float va = i == 0?0.:(i <= 4?lo[i-1]:hi[i-5]);
    float vb = i<4?lo[i]:hi[i-4];
    float coarse = 10.*mix(va, vb, x-float(i));
    if (refine>0 && d<.84 && extinction>0.) {
        int count = int(2.*floor(10.5+34.*min(1., d)));
        float fine = column(dir, d, count);
        return mix(fine, coarse, smoothstep(.38, .84, d));
    }
    return coarse;
}
out vec3 star;
out float size;
out float sigma;
out float halo;
uniform int population;
uvec3 hash3(uvec3 v) {
    v = v*1664525u+1013904223u;
    v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
    v ^= v>>16u;
    v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
    return v;
}
vec3 unit(uvec3 v) { return vec3(v>>8u)*(1./16777216.); }
vec3 temp(float n) {
    vec3 warm = mix(vec3(1.57, .54, .225), vec3(1.27, .91, .65), smoothstep(.0, .32, n));
    vec3 cool = mix(vec3(1.14, 1., .98), vec3(.48, .75, 1.58), smoothstep(.45, 1., n));
    return mix(warm, cool, smoothstep(.22, .6, n));
}
void main() {
    gl_PointSize = 1.; gl_Position = vec4(3., 3., 3., 1.);
    uint i = uint(gl_VertexID);
    vec3 p, a, b;
    bool young = false;
    float localFade = 1.;
    float base = 1.;
    if (population == 0) {
        uvec3 h = hash3(uvec3(i, 7235, 7928));
        a = unit(h); b = unit(hash3(h));
        float r = sqrt(a.x)*17.36, phi = 2.*pi*a.y;
        p.xy = r*vec2(cos(phi), sin(phi));
        young = b.x<.57;
        float z = log(max(.000025, min(1.-a.z, a.z)*2.))*sign(.5-a.z);
        p.z = plane(p.xy)+z*(young?.071:.288);
    } else if (population == 2) {
        uint g = i>>10u;
        uvec3 h = hash3(uvec3(i, 2580, 9233));
        a = unit(h); b = unit(hash3(h));
        vec3 ori = g == 0u?cloudA:(g == 1u?cloudB:cloudC);
        vec3 swarm = unit(hash3(uvec3(i>>7u, 19u, 217u)))-.5;
        float spread = mix(.005, .059, sq(a.x));
        vec3 v = unit(hash3(h+75u))+unit(hash3(h+45u))+unit(hash3(h+118u))-1.5;
        p = ori+swarm*.044+v*spread;
        float d = distance(eye, p);
        base = .291*pow(.24/max(.014, d), 1.83);
        base *= i%128u<5u?38.:1.;
        base *= .98-.56*a.x;
    } else {
        // Three 64³ grids. Hash the absolute cell so crossing its boundary preserves every visible star.
        uint level = i>>18u;
        ivec3 cell = ivec3(int(i&63u), int((i>>6u)&63u), int((i>>12u)&63u))-32;
        float pitch = level == 0u?.083:(level == 1u?.024:.0045);
        ivec3 address = ivec3(floor(eye/pitch))+cell;
        uvec3 h = hash3(uvec3(address)+uvec3(level)*7853u);
        p = (vec3(address)+unit(h))*pitch;
        a = unit(hash3(h)); b = unit(hash3(hash3(h)));
        float d = distance(p, eye)/pitch;
        if (d>30.8) return;
        localFade = 1.-smoothstep(20., 30.8, d);
        base = level == 0u?.054:(level == 1u?.083:.063);
        base *= pow(17./max(d, .23), 1.64);
    }
    vec3 dp = p-eye;
    vec3 view = dp*basis;
    if (view.z<.00002) return;
    vec2 ndc = view.xy*(2.*res.y/(lens*view.z*res));
    if (max(abs(ndc.x), abs(ndc.y))>1.) return;
    float d = length(dp), r = length(p.xy);
    float bright = .265*pow(.00004+b.z, -.81);
    vec4 mask = field(p.xy, 0.);
    vec3 col = temp(b.y);
    if (population == 0) {
        float attenuation = exp((8.-r)*.195);
        base = young?(.0145*mask.g+.0015*mask.r):(.0037*mask.r);
        base *= attenuation*sq(36./max(1.7, d))*smoothstep(.18, 1.8, d);
        col = young?temp(.51+.49*b.y):temp(b.y*.77);
        col += young?vec3(1., .04, .10)*min(3., mask.a*.79):vec3(0.);
    } else if (population == 2) {
        col = mix(vec3(.39, .66, 1.52), temp(.35+.45*a.y), a.z*a.z);
    } else {
        float dz = abs(p.z-plane(p.xy));
        base *= localFade*exp(-dz*3.07)*mask.r;
        base *= .88+.56*mask.g;
    }
    float mag = base*bright*strength;
    if (mag<.00032) return;
    float tau = obscuration(dp/d, d, ndc*.5+.5);
    float px = clamp(res.y/900., .72, 2.4);
    float power = mag*exp(-tau);
    if (power<.00031) return;
    sigma = clamp(.431+.22*log(1.+power), .43, 1.04)*sqrt(px);
    halo = smoothstep(.15, 5.7, power);
    size = ceil(sigma*(6.8+halo*24.));
    star = col*exp(-vec3(.785, 1., 1.29)*tau)*mag*(.151*px*px/(sigma*sigma));
    gl_Position = vec4(ndc, 0., 1.); gl_PointSize = size;
}
`

export const starsFragment = /* glsl */ `
precision highp float;
in vec3 star;
in float size;
in float sigma;
in float halo;
out vec4 addLight;
void main() {
    vec2 p = (gl_PointCoord-.5)*(size/sigma);
    float r2 = dot(p, p);
    float energy = exp(-r2*.5)+.011*halo*exp(-.027*r2);
    addLight = vec4(min(star*energy, vec3(16.)), 0.);
}
`
