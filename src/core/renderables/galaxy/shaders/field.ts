import { fieldMath } from './medium'

export const fieldFragment = /* glsl */ `
${fieldMath}
vec2 rotate(vec2 p) { return mat2(.806, -.592, .592, .806)*p; }
in vec2 vUV;
out vec4 model;
float n(vec2 p, float seed) { return n3(vec3(p, seed)); }
float fb(vec2 p, float s) {
    float z = n(p, s);
    p = rotate(p)*2.09;
    z += .70*n(p, s+7.);
    p = rotate(p)*2.15;
    z += .53*n(p, s+12.);
    p = rotate(p)*1.98;
    z += .38*n(p, s+16.);
    p = rotate(p)*2.05;
    z += .27*n(p, s+21.);
    p = rotate(p)*1.92;
    z += .19*n(p, s+29.);
    return z;
}
void segment(inout vec3 tails, float r, float rad, float w, float amp) {
    float d = (r-rad)/w;
    tails.x += amp*gauss(d);
    tails.y += amp*(gauss((d+.96)*2.44)*1.7+.51*gauss((d+.34)*1.22));
    tails.z += amp*gauss(d*.54);
}
// Radius and pitch near the Sun follow the segments in Reid et al. (2019), Table 2.
// On the far side the continuation and the links between arms are conjectural.
void arms(inout vec3 tails, float r, float a) {
    float ra = radians(a);
    float x = ra-radians(18.);
    float norma = 4.46*exp(.01746*min(0., x)-.3541*max(0., x)+.213*max(0., -ra-.50));
    segment(tails, r, norma, clamp(.14+.034*(norma-4.46), .13, .50), .98*smoothstep(-196., -150., a)*(1.-smoothstep(27., 58., a)));
    float outer = 12.24*exp(-.0524*min(0., x)-.1656*max(0., x)-.047*max(0., ra-1.22)+.149*max(0., -ra-.27));
    segment(tails, r, outer, min(.65, .25+.032*outer), .85*(1.-smoothstep(164., 210., a))*smoothstep(-128., -62., a));
    x = ra-radians(23.);
    float scutum = 4.91*exp(-.2512*min(0., x)-.2144*max(0., x)-.041*max(0., -ra-.17));
    segment(tails, r, scutum, clamp(.23+.03*(scutum-4.91), .22, .52), 1.18*(1.-smoothstep(66., 115., a))*smoothstep(-340., -268., a));
    x = ra-radians(24.);
    float sgr = 6.04*exp(-.3076*min(0., x)-.01746*max(0., x)-.098*max(0., -ra-.25)-.207*max(0., ra-1.61));
    segment(tails, r, sgr, clamp(.27+.029*(sgr-6.04), .19, .55), .91*(1.-smoothstep(178., 216., a))*smoothstep(-277., -173., a));
    x = ra-radians(40.);
    float per = 8.87*exp(-.1817*min(0., x)-.153*max(0., x)-.063*max(0., ra-2.03)+.042*max(0., -ra-.4));
    segment(tails, r, per, clamp(.35+.03*(per-8.87), .18, .56), 1.15*(1.-smoothstep(248., 290., a))*smoothstep(-188., -111., a));
    float local = 8.26*exp(-.2016*(ra-radians(9.)));
    segment(tails, r, local, .31, .8*smoothstep(-30., -5., a)*(1.-smoothstep(31., 59., a)));
    float spur = 6.90*exp(-.43*(ra-.24));
    segment(tails, r, spur, .129, .56*smoothstep(-20., .2, a)*(1.-smoothstep(20., 34., a)));
}
void main() {
    vec2 p = (vUV-.5)*(2.*edge);
    float r = length(p);
    if (r>edge) {model = vec4(0.); return;}
    vec2 spiral = p/max(r, .5);
    float sw = fb(p*.35, 96.);
    vec2 shift = vec2(spiral.y, -spiral.x)-spiral*.19;
    vec2 drift = .36*shift*sw+.21*spiral*n(p*.39, 88.);
    vec2 P = p+drift+.176*vec2(fb(p*.80, 2.), fb(p*.78, 34.));
    float b = degrees(atan(P.x, P.y));
    vec3 armsAt = vec3(0.);
    for (int k = -1; k <= 1; k++) arms(armsAt, length(P), b+360.*float(k));
    vec2 q = bar(P);
    float bm = length(q*vec2(.216, .527));
    float hole = smoothstep(.71, 1.14, bm);
    float dustBar = gauss((q.y-.53*clamp(q.x, -1., 1.)+.031*q.x*q.x*q.x)/.17)*smoothstep(.0, .83, abs(q.x))*(1.-smoothstep(3.2, 5.6, abs(q.x)));
    float fade = (1.-smoothstep(12.1, 17.4, r));
    vec2 tangent = vec2(p.y, -p.x)/max(.4, r);
    vec2 A = .78*p+.22*P;
    float curl = fb(.88*P, 5.);
    float dense = n(p*.81, 64.)+.46*sw;
    float strands = fb(A*3.1+vec2(-1., 1.)*.22*curl, 20.);
    float macro = fb(rotate(A)*1.46, 63.);
    float wisps = fb(A*7.1+tangent*.43*macro, 82.);
    float fil = fb(rotate(A)*23., 44.);
    float knots = fb(p*9., 11.);
    float wave = fb(p*2.7, 66.);
    float sr = fb(P*.89, 20.);
    float thin = exp(.77*macro+.88*wisps+.49*fil+.36*strands-.44);
    float armsMask = armsAt.x*exp(.55*sr+.29*wave+.66*dense-.21);
    float old = clamp(.81+.45*armsAt.z*hole+.13*sr+.14*macro+.08*fil, .46, 2.4);
    float young = hole*(.044+.145*armsAt.z+.84*armsMask)*thin;
    float dust = (.018+.12*exp(-r*.21)+hole*(.18+1.62*armsAt.y+.16*armsAt.z)+dustBar*2.47);
    dust *= exp(.85*wave+.85*wisps+.70*fil+.48*macro+.52*strands-.59);
    float hii = sq(max(0., knots+.48*macro+.30*fil-1.10))*(.024+armsMask)*hole*5.;
    // Four density channels encoded in RGBA8. field() decodes after mip filtering.
    model = sqrt(vec4(old, young, dust, hii)*fade/vec4(3., 16., 16., 12.));
}
`
