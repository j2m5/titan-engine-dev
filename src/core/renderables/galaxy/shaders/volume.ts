import { medium } from './medium'

export const volumeFragment = /* glsl */ `
${medium}
in vec2 vUV;
layout(location = 0) out vec4 hdr;
layout(location = 1) out vec4 depth1;
layout(location = 2) out vec4 depth2;
uniform int block;
uniform float texSize;
float rand(vec2 c) {
    uvec2 v = uvec2(c);
    uint h = v.x*0xb5297a4du+v.y*0x68e31da4u;
    h = (h^(h>>16u))*0x7feb352du;
    h = (h^(h>>15u))*0x846ca68bu;
    float j = float((h^(h>>16u))>>8u)*(1./16777216.);
    // Interleaved 2 x 2 stratification suppresses structured ray-march bands.
    vec2 g = mod(c-.5, 2.);
    return fract((g.y+mod(g.x+g.y, 2.)*2.+j)*.25);
}
void main() {
    vec3 rd = ray(vUV);
    vec2 ends = span(eye, rd);
    float D = ends.y-ends.x;
    vec3 L = vec3(0.);
    float tau = 0.; vec4 d1 = vec4(0.), d2 = vec4(0.);
    depth1 = vec4(0.);
    depth2 = vec4(0.);
    if (D<.00001) {hdr = vec4(0., 0., 0., 1.); return;}
    float w = warp(D, ends.x), delta = D/(exp(w)-1.);
    float jitter = rand(gl_FragCoord.xy);
    float du = .125/float(block);
    float proj = lens/res.y;
    vec3 color = vec3(.785, 1., 1.29);
    // Store accumulated optical depth at eight stops, four per RGBA8 target.
    for (int q = 0; q<8; q++) {
        for (int i = 0; i<64; i++) {
            if (i >= block || tau>9.6) break;
            float u = (float(q*block+i)+.5)*du;
            float e = exp(w*u);
            float dt = delta*w*e*du;
            float t = ends.x+delta*(e-1.)+(jitter-.5)*dt;
            vec3 p = eye+rd*t;
            float r = length(p.xy);
            if (r>edge) continue;
            float z = abs(p.z-plane(p.xy));
            vec2 b = bar(p.xy);
            float pixel = t*proj;
            float lod = max(0., log2(max(.001, pixel)*texSize/(edge*2.))-.37);
            vec4 mask = field(p.xy, lod);
            float old = .049*exp((8.15-r)*.294)*(exp(-z*3.3)+.094*exp(-z*1.15))*mask.r;
            float zb = length(vec3(b.x*.39, b.y*.99, p.z*1.69));
            float bulge = 1.68*exp(-2.01*zb)+2.32*exp(-2.05*length(vec3(p.xy, p.z*1.2)))+4.45*exp(-6.40*length(p));
            float ring = exp(-.51*sq((r-5.4)/.79));
            bulge += .183*gauss(b.y/.65)*gauss(p.z/.27)*(1.-smoothstep(3.55, 5.47, abs(b.x)));
            vec3 em = old*mix(vec3(1.23, .84, .64), vec3(.94, .93, 1.14), smoothstep(1.5, 12., r));
            em *= 1.+.14*ring; em += bulge*vec3(1.28, .884, .57);
            float dtau = 0.;
            if (z<.83) {
                float hz = .050+max(r-7., 0.)*.0053;
                float hyd = gauss(z/hz);
                float hzDust = gauss(z/(.078+.004*max(0., r-8.)));
                vec3 n = dusty(p);
                float corr = exp(.67*n.y+.55*n.z-.21);
                float young = .74*hyd*exp((7.5-r)*.155)*mask.g*corr;
                float hii = 3.73*mask.a*exp((7.-r)*.064)*gauss((z+.022*n.y)/.0175)*exp(.68*n.x-.17);
                float absorb = opacity(p, n, t, z, hzDust, mask);
                dtau = dt*absorb*extinction;
                em += vec3(.465, .81, 1.52)*young+vec3(2.40, .32, .49)*hii*clouds;
                em += vec3(.0012, .00072, .00054)*absorb;
                em *= smoothstep(.04, 2.52, t);
                if (p.y>7.90 && p.y<9.01 && p.x>-.8 && p.x<1.9 && clouds>0.)
                   em += region(p, n, dtau, dt);
            } else {
                em *= smoothstep(.04, 2.52, t);
            }
            vec3 tr = exp(-color*(tau+.5*dtau));
            L += em*tr*dt;
            tau += dtau;
        }
        if (q<4) d1[q] = min(tau/10., 1.);
        else d2[q-4] = min(tau/10., 1.);
    }
    depth1 = d1; depth2 = d2; hdr = vec4(L, 1.);
}
`
