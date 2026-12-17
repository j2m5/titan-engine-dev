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
  float disc=b*b-(q-radius)*(q+radius);
  float viewFade=1.0-smoothstep(giantDeck,giantDark,giantDepth);
  if(disc<=0.0) return background*viewFade;
  float root=sqrt(disc);
  float start=max(0.0,b-root), end=min(distanceKm,b+root);
  if(end<=start) return background*viewFade;
  // Approximate scattering by the first optical depth inside the deck.
  vec3 p=dir*(start+min(12.,(end-start)*.5))-giantCenter;
  float mu=dot(p,giantSun);
  float sunPath=max(0.,sqrt(max(0.,mu*mu+(radius-length(p))*(radius+length(p))))-mu);
  float light=exp(-sunPath*.027);
  float T=exp(-min(80.,(end-start)*.045));
  vec3 diffuse=giantTint*light*(.32+.35*max(0.,dot(normalize(p),giantSun)));
  return mix(diffuse,background,T)*viewFade;
}
`
