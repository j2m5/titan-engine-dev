export const giantExtinctionPerKm = 0.045

// Distances in km from the camera. The uninterrupted interior is clipped
// against the first real object in the depth buffer, including moons.
export const giantMediumGLSL = `
uniform vec3 giantCenter;
uniform vec3 giantSun;
uniform vec3 giantTint;
uniform float giantRadius;
uniform float giantDeck;
uniform float giantDark;
uniform float giantDepth;
uniform float giantDetail;
uniform int giantSlot;

vec3 giantMedium(vec3 dir,float distanceKm,vec3 background) {
  float radius=giantRadius-giantDeck;
  float b=dot(dir,giantCenter);
  float q=length(giantCenter);
  float outerRadius=giantRadius-.1*giantDeck;
  float span=(outerRadius-radius)*(outerRadius+radius);
  float disc=b*b-(q-outerRadius)*(q+outerRadius);
  float viewFade=1.0-smoothstep(giantDeck,giantDark,giantDepth);
  if(disc<=0.0) return background*viewFade;
  float root=sqrt(disc);
  float start=max(0.0,b-root), end=min(distanceKm,b+root);
  if(end<=start) return background*viewFade;
  // A hard spherical cutoff makes the horizon look solid even without
  // a surface mesh. Integrate a cubic rise in density along the clipped
  // chord. Squared radial distances keep the inner region saturated.
  vec3 offset=vec3(start,(start+end)*.5,end)-b;
  vec3 mass=clamp((disc-offset*offset)/span,0.,1.);
  float opticalDepth=(end-start)*${giantExtinctionPerKm}*dot(mass*mass*mass,vec3(1.,4.,1.)/6.);
  float front=clamp(b-sqrt(max(0.,disc-span)),start,end);
  vec3 p=dir*(front+min(12.,(end-front)*.5))-giantCenter;
  float mu=dot(p,giantSun);
  float sunPath=max(0.,sqrt(max(0.,mu*mu+(radius-length(p))*(radius+length(p))))-mu);
  float light=exp(-sunPath*.027);
  float T=exp(-min(80.,opticalDepth));
  vec3 diffuse=giantTint*light*(.32+.35*max(0.,dot(normalize(p),giantSun)));
  return mix(diffuse,background,T)*viewFade;
}
`
