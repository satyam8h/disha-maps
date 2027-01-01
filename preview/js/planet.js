// The planet of the globe view: dark space with the real stars, a thin edge of air, and, zoomed far
// out in the satellite look, Earth itself in natural light. It is one custom layer under the names and
// routes. Zooming in, Earth fades into the satellite map; the sky and the air stay for as long as the
// edge of the globe is on screen.
//
// It looks natural because nothing in it is painted on: every effect is a formula for light, and the
// colours were matched to photographs of Earth by NASA, then made a little richer (LIFE), which is what the
// eye likes. Keep it that way: no glowing rings, no coloured band between day and night.
//
// It answers the hand: while the globe turns the stars leave short trails, and the light goes along with
// the ground under your finger before it swings back to its best side. Dhruv Tara, the Pole Star, stands
// over the North Pole; the layer only says where, and MapView puts the star there.
//
// When Disha opens on the whole globe, the sun comes up over its edge first (see _dawn). That has a shader of
// its own, with the sun in the picture, which is thrown away afterwards: it costs nothing the rest of the time.
//
// It can also show Earth as it is right now: the sun where it really stands, and today's clouds from weather
// satellites, which are made ready on the graphics chip (FS_TODAY).
//
// The layer is loaded when the globe is first switched on, and so are its pictures (globe/README.md).
// Lengths are in Earth radii. The world's axes are the map engine's: y is the North Pole, z is 0° 0°.

export const PLANET_ID = 'disha-planet';

/** Earth is drawn whole up to the first zoom and gone at the second (zoom levels as at the equator). */
export const EARTH_FADE = [2.75, 3.45];
/** Space fades out here. A little further in, the engine makes the globe flat. */
export const SPACE_FADE = [9.5, 10.5];
const CLOUD_FADE = [1.9, 3.0]; // clouds thin out on the way in, to make room for the map
/** Where the light comes from, as seen on screen: right, up, towards you. The eye expects upper left. */
const LIGHT = [-0.64, 0.46, 0.62];

/** While the globe is turned, the light stays behind with the ground, this many degrees at most. Then it
 *  swings back: slowly while a finger holds the globe, faster once it is let go (milliseconds). */
const LIGHT_LAG = 24, LIGHT_HELD_MS = 900, LIGHT_FREE_MS = 380;
/** The stars leave a trail as long as this moment of movement, and never longer than so many pixels. */
const TRAIL_MS = 105, TRAIL_MAX = 64;
/** A turn this big from one picture to the next (degrees) is a jump, not a movement: nothing trails behind. */
const JUMP = 30;
/** Dhruv Tara stands this far from the middle of Earth, straight over the North Pole, and leaves on the way in. */
const STAR_AT = 1.165, STAR_FADE = [3.2, 3.8];

/** Real time: how fast the light moves to another time or back (milliseconds), and how dark the night is on the drawn map. */
const SUN_MS = 170, NIGHT_ON_MAP = 0.46, NIGHT_FADE = [2.1, 2.85];
/** The bar and the button for the sun are for views from at least this far away. */
const SPACE_VIEW = 2.9;
/** Today's clouds: infrared pictures by weather satellites, joined and put online every three hours. */
const CLOUDS_URL = 'https://clouds.matteason.co.uk/images/{size}/clouds.jpg';
const CLOUDS_OLD_MS = 36 * 36e5, CLOUDS_AGAIN_MS = 36e5;
/** The sunrise: how long it takes, and from which part of it on the light is good enough to go on (names, a flight). */
const DAWN_MS = 3000, DAWN_ENOUGH = 0.74;
/** Names step back when the ground runs faster than this under the screen, and return below the second (pixels). */
const FAST = [20, 7];

/** How much richer the colours of the sunlit ground are than in a photograph. At zero Earth looks dull, at 0.8 painted. */
const LIFE = 0.36;
const AIR = 0.0020; // how fast the air thins out: 1.6 times thicker than life, so it shows on a phone
const SHARP = ['relief', 'day', 'clouds', 'lights'];
/** The sharp pictures take over 100 MB on the phone. They are fetched when Earth is about to be seen, from this zoom
 *  outwards, and given back when it has been out of sight for so long, on a trip for example (milliseconds). */
export const SHARP_ZOOM = 4.2, AWAY_MS = 120000;
/** On a slow phone Earth is drawn with fewer pixels while the map moves, a step at a time. At rest it is sharp. */
const STEPS = [1, 0.7, 0.5];
const WAIT_MS = 2500; // a sharp picture waits this long for the map to stop moving

// ---- shaders ----
// Phones differ in what they do with a sum that has no answer, so there must be none: no power of a number that can fall
// below zero (not even by a rounding error: clamp it), and no smoothstep from a higher to a lower value.

const COMMON = `#version 300 es
precision highp float;
uniform vec2 uC;uniform vec3 uO;uniform float uF;
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));} // fine noise: no rings in dark gradients
// how close the line of sight through this pixel passes to the middle of Earth, and how much of the pixel Earth fills
float missBy(vec3 rd,out float b,out vec3 pc){b=dot(uO,rd);pc=uO-b*rd;float r=length(pc);return b>0.?2.*length(uO)-r:r;}
float inside(float rho){float px=length(uO)/uF;return 1.-smoothstep(1.-px*.8,1.+px*.8,rho);}
`;

const VS_FULL = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;gl_Position=vec4(p,0,1);}`;

const FS_SPACE = `#version 300 es
precision highp float;uniform vec2 uC,uV;uniform float uFs;uniform mat3 uSky;uniform sampler2D tMilky;out vec4 o;
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+1.,vec2(127.1,311.7))))*43758.5453);return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);}
void main(){vec3 d=normalize(vec3((gl_FragCoord.xy-uC)/uFs,-1.))*uSky;
 vec2 uv=vec2(fract(atan(d.y,d.x)/6.2831853),.5-asin(clamp(d.z,-1.,1.))/3.14159265);
 float m=textureLod(tMilky,uv,0.).r;vec2 q=uv*vec2(90.,45.);m*=.55+.9*(n2(q)*.55+n2(q*2.3)*.3+n2(q*5.1)*.15);
 vec3 c=mix(vec3(.013,.018,.036),vec3(.020,.026,.052),gl_FragCoord.y/uV.y);
 c+=mix(vec3(.10,.15,.30),vec3(.27,.25,.31),smoothstep(.15,.85,m))*m*.78;
 o=vec4(c+(ign(gl_FragCoord.xy)-.5)/1023.,1);}`;

const FS_COPY = `${COMMON}
uniform sampler2D tSpace;uniform vec2 uV;uniform float uShow;out vec4 o;
void main(){float b;vec3 pc;float k=uShow*(1.-inside(missBy(normalize(vec3((gl_FragCoord.xy-uC)/uF,-1.)),b,pc)));
 o=vec4((texture(tSpace,gl_FragCoord.xy/uV).rgb+(ign(gl_FragCoord.xy)-.5)/255.)*k,k);}`;

const FS_PASTE = `#version 300 es
precision highp float;uniform sampler2D tEarth;uniform vec2 uV;out vec4 o;
void main(){o=texture(tEarth,gl_FragCoord.xy/uV);}`;

// Each star is drawn as a line from where it is to where it was a moment ago. Its light is spread over that
// line, so a trail is never brighter than the star. At rest the line has no length: a round star.
const VS_STAR = `${COMMON}
layout(location=0)in vec4 a;uniform mat3 uSky,uPast;uniform vec2 uV;uniform float uFs,uDpr;out vec2 q;out float rr,L;out vec3 col;
bool hid(vec2 p){float b;vec3 pc;return missBy(normalize(vec3((p-uC)/uF,-1.)),b,pc)<1.;} // behind Earth
void main(){float ra=a.x*6.2831853,de=(a.y-.5)*3.14159265,m=a.z*255./28.-1.5,bv=a.w*2.55-.4;vec3 d=vec3(cos(de)*cos(ra),cos(de)*sin(ra),sin(de)),v=uSky*d,w=uPast*d;
 gl_Position=vec4(2,2,2,1);q=vec2(0);rr=1.;L=0.;col=vec3(0);if(v.z>-.15||w.z>-.10)return;
 vec2 p=uC+v.xy/-v.z*uFs,t=uC+w.xy/-w.z*uFs-p;L=length(t);t=L>.01?t/L:vec2(1,0);L=min(L,${TRAIL_MAX.toFixed(1)}*uDpr);
 if(hid(p)&&(L<1.||hid(p+t*L)))return;
 float f=pow(2.512,-m);rr=(.52+1.30*pow(f,.27))*uDpr;float e=rr*3.;
 q=vec2(mix(-e,L+e,float(gl_VertexID&1)),mix(-e,e,float(gl_VertexID>>1)));gl_Position=vec4((p+t*q.x+vec2(-t.y,t.x)*q.y)/uV*2.-1.,0,1);
 vec3 c=bv<.3?mix(vec3(.62,.76,1.),vec3(1.),clamp((bv+.3)/.6,0.,1.)):mix(vec3(1.),vec3(1.,.72,.46),clamp((bv-.3)/1.3,0.,1.));
 col=c*clamp(.15+1.9*pow(f,.50),0.,2.)*(rr*2.6/(rr*2.6+L*.075));}`;
const FS_STAR = `${COMMON}
in vec2 q;in float rr,L;in vec3 col;uniform float uShow;out vec4 o;
void main(){float x=q.x-clamp(q.x,0.,L),d2=(x*x+q.y*q.y)/(rr*rr),g=exp(-d2*1.9)+.10*exp(-d2*.42);
 if(L>1.){float b;vec3 pc;g*=mix(1.,.12,clamp(q.x/L,0.,1.))*(1.-inside(missBy(normalize(vec3((gl_FragCoord.xy-uC)/uF,-1.)),b,pc)));} // a trail may start behind Earth
 o=vec4(col*g*uShow,0);}`;

// dawn: with the sun itself, just behind the edge of Earth, and thicker air while it is there
const earthShader = (dawn) => `${COMMON}
uniform mat3 uR;uniform vec3 uS;uniform float uShow,uNight,uEarth,uClouds,uDetail;uniform vec4 uBias;
uniform sampler2D tDay,tClouds,tLights,tRelief;out vec4 o;
${dawn ? `uniform vec2 uAir;uniform vec3 uSunlight;uniform float uSeen;
#define H uAir.x
#define K uAir.y
` : `const float H=${AIR.toFixed(4)},K=${Math.sqrt(2 * AIR / Math.PI).toFixed(6)};`}               // K: 1 / (how much more air lies along the horizon than straight up)
const vec3 TR=vec3(.046,.108,.265),OZ=vec3(.020,.044,.004);const float TM=.022;  // what clear air, ozone and dust take out of red, green and blue
float chap(float m){return m>=0.?1./(m+K):2./K*exp(min(m*m/(2.*H),9.))-1./(K-m);} // amount of air on a slanting path
vec3 sunAt(float m,float dens){return exp(-(TR*1.1+OZ+TM)*max(chap(m)*dens-.9,-.05));}
vec2 toUv(vec3 w){return vec2(atan(w.x,w.z)/6.2831853+.5,.5-asin(clamp(w.y,-1.,1.))/3.14159265);}
// a camera's neutral curve: colours keep their hue, only the brightest parts are rolled off
vec3 film(vec3 x){x*=1.8748;float m=max(x.r,max(x.g,x.b)),s=.60;if(m>s){float n=s+(1.-s)*(1.-exp(-(m-s)/(1.-s)));x*=n/m;x=mix(x,vec3(n),clamp((m-n)*.30,0.,.6));}return pow(x,vec3(1./2.2));}
void main(){
 vec3 rd=normalize(vec3((gl_FragCoord.xy-uC)/uF,-1.)),pc;float b,rho=missBy(rd,b,pc),edge=inside(rho),cs=dot(rd,uS),ph=.75*(1.+cs*cs);
${dawn ? ` float ang=acos(clamp(cs,-1.,1.));vec3 glare=uSeen*(uSunlight*.00011/(ang*ang+.00007)*exp(-ang*7.)+vec3(1.,.66,.36)*.034*exp(-ang*34.)+vec3(1.,.74,.54)*.0022*exp(-ang*12.));
` : ''} // where the line of sight meets the ground (worked out for every pixel, so the picture slopes are right)
 float back=-b-sqrt(max(0.,1.-rho*rho));vec3 P=normalize(uO+rd*back),W=uR*P;vec2 uv=toUv(W),dx=dFdx(uv),dy=dFdy(uv);dx.x-=floor(dx.x+.5);dy.x-=floor(dy.x+.5);
 vec4 sky=vec4(0),ground=vec4(0);
 if(edge<1.){ // past the planet, through the air
  float h=max(rho-1.,0.);vec3 c=vec3(0);
  if(h<.085){float dn=exp(-h/H);vec3 acc=vec3(0);
   for(int i=0;i<3;i++){vec3 p=pc+rd*(float(i)-1.)*${(0.10 * Math.sqrt(AIR / 0.0072)).toFixed(5)};float r=length(p);acc+=(i==1?.44:.28)*sunAt(dot(p,uS)/r,exp(-(r-1.)/H));}
   c=(1.-exp(-TR*2./K*dn))*acc*ph*vec3(.205,.216,.234)+(1.-exp(-TM*2./K*exp(-h/H*2.4)))*acc*.027/pow(max(1.64-1.6*cs,.004),1.5)*vec3(1.,.93,.84);
   float g=(h-.0100)/.0050;c+=(vec3(.30,.46,.44)*.0018*exp(-g*g)+vec3(.05,.10,.22)*.026*dn)*(1.-clamp(acc.g*1.6,0.,1.));}
  float mt=dot(pc,uS)/length(pc);c*=mix(.60,1.,smoothstep(-.05,.45,mt));
  c+=vec3(.45,.62,1.)*(exp(-h*80.)*.0080+exp(-h*16.)*.0016)*smoothstep(-.25,.55,mt); // the faint bloom any lens, or eye, adds to a bright edge
${dawn ? `  // the low sun lights up the air next to it, gold close to the ground; then its own bright disc and the glare around it
  float arc=uSeen*exp((dot(normalize(pc.xy+1e-5),normalize(uS.xy+1e-5))-1.)*11.);
  c+=(vec3(1.,.52,.20)*exp(-h*170.)*.62+vec3(1.,.76,.56)*exp(-h*60.)*.12)*arc;
  c+=uSunlight*(1.-smoothstep(.0068,.0098,ang))*9.*uSeen*exp(-(TR+OZ+TM)*2./K*exp(-h/H))+glare;
` : ''}  c=film(c);sky=vec4(c,clamp(max(c.r,max(c.g,c.b))*1.25,0.,1.));
 }
 if(edge>0.){
  float nv=clamp(-dot(P,rd),0.,1.),mu=dot(P,uS),up=max(mu,0.),rise=mix(.30,1.,smoothstep(-.06,.50,mu));
  // air between the ground and the eye: sunlight scattered once, worked out exactly, so it fades by itself into dusk
  float Cs=chap(mu),Cv=chap(nv),share=Cv/(Cs+Cv);
  vec3 air=(1.-exp(-TR*(Cv+min(Cs,4.5))))*share*rise*mix(.44,1.,pow(1.-nv,1.4))*ph*vec3(.335,.345,.36)+(1.-exp(-.055*(Cs+Cv)))*share*rise*vec3(.056,.061,.072)
   +vec3(.00030,.00072,.00220)*(.75+1.6*pow(1.-nv,2.))*(1.-smoothstep(-.12,.45,mu)); // the night is a deep blue, not a hole
  float haze=.62*pow(1.-nv,3.);ground=vec4(film(air),1.)*haze;float nt=uNight*(1.-smoothstep(-.38,.62,mu))*(1.-haze);ground+=vec4(vec3(.010,.016,.032),1.)*nt;                        // over the ordinary map only the edge is hazy
  if(uEarth>0.){
   vec3 Sw=uR*uS,E=normalize(vec3(W.z,0.,-W.x)+1e-6),N=cross(W,E),al=pow(textureGrad(tDay,uv,dx*uBias.x,dy*uBias.x).rgb,vec3(2.2)),re=textureGrad(tRelief,uv,dx*uBias.w,dy*uBias.w).rgb;
   // ground colours as cameras in space record them: muted land, and a dark sea that gets its blue from the air
   float sea=re.b,lum=dot(al,vec3(.2126,.7152,.0722));
   vec3 soil=max(mix(vec3(lum),al,mix(.86,.64,smoothstep(.12,.38,lum))),0.)*vec3(1.02,.985,1.02);soil=soil*1.28/(1.+lum*1.35)+.004;
   al=mix(soil,mix(vec3(lum),al,.55)*.16+vec3(.0008,.0082,.0270),sea);
   vec2 g=re.xy-.498;g=sign(g)*g*g*.48;float nl=max(dot(normalize(W-2.6*(g.x*E-g.y*N)),Sw),0.);
   // direct sun, light from the sky, then a twilight that keeps fading long after sunset, and a little moonlight
   vec3 T=sunAt(mu,1.),skyl=(1.-T)*up*.46*vec3(.86,.95,1.08)+vec3(.52,.80,1.22)*.024*exp(min(mu,0.)/.075),night=vec3(.60,.80,1.16)*.0075*(.45+.55*nv);
   float cl=0.,sh=1.,cr=1.;
   if(uClouds>0.){vec3 Wc=uR*normalize(uO+rd*(-b-sqrt(max(0.,1.0090-rho*rho))));cl=textureGrad(tClouds,toUv(Wc),dx*uBias.y,dy*uBias.y).r;
    if(mu>-.12&&uDetail>.01){vec3 st=normalize(Sw-W*mu+1e-5);
     cr=mix(1.,clamp(1.+(cl-textureGrad(tClouds,toUv(normalize(Wc+st*.0042)),dx*uBias.y*1.4,dy*uBias.y*1.4).r)*.55,.72,1.22),uDetail);
     sh=1.-.42*smoothstep(.05,.85,textureGrad(tClouds,toUv(normalize(W+st*clamp(.0038/max(mu,.16),.004,.014))),dx*uBias.y*1.9,dy*uBias.y*1.9).r)*uClouds*uDetail;}}
   vec3 c=al*((T*nl*sh+skyl)*rise+night);
   // sunlight on rough water: a wide soft sheen, broken up by the wind, never a round spot
   vec3 hv=normalize(uS-rd);float nh=max(dot(P,hv),.05),t2=(1.-nh*nh)/(nh*nh);
   if(mu>-.05&&t2<.40){float s2=mix(.030,.085,clamp(textureLod(tClouds,uv*2.+.31,3.5).r*1.6,0.,1.)),fr=.02+.98*pow(1.-clamp(-dot(hv,rd),0.,1.),5.);
    c+=T*vec3(1.,.95,.87)*sea*sh*min(exp(-t2/s2)/s2*fr*.25/max(nv*nh*nh*nh*nh,.12),.35)*.55*smoothstep(-.02,.15,mu);}
   // city lights come on little by little through twilight
   if(mu<.06){float L0=textureGrad(tLights,uv,dx*uBias.z,dy*uBias.z).r,L1=textureLod(tLights,uv,3.6).r;
    c+=(vec3(1.,.77,.46)*pow(L0,1.7)*1.45+vec3(1.,.56,.26)*(L1*L1*.95+L1*.070))*(1.-smoothstep(-.17,.05,mu))*(.35+.65*nv);}
   // clouds stand above most of the dust, so only they catch the last warm light
   vec3 Tc=sunAt(mu,.50);c=mix(c,vec3(.80,.805,.81)*mix(.70,1.06,smoothstep(.05,.95,cl))*((Tc*pow(up,.78)*cr+skyl)*mix(.62,1.,smoothstep(-.05,.35,mu))+night*1.25)+Tc*vec3(1.,.66,.48)*.016*exp(-mu*mu/.0070),(1.-exp(-2.6*cl*cl-.55*cl))*uClouds);
   c=film(c*exp(-(TR*.42+OZ*.4+TM)*max(Cv-.5,0.))+air${dawn ? '+glare*.7' : ''});
   float li=dot(c,vec3(.2126,.7152,.0722)),lit=smoothstep(.06,.24,li)*smoothstep(-.06,.22,mu); // not the night, nor its lamps
   c=clamp(mix(vec3(li),c,1.+${LIFE.toFixed(2)}*lit),0.,1.)*(1.+.045*lit*(1.-li));
   ground=mix(ground,vec4(c,1.),uEarth);
  }
 }
 o=mix(sky,ground,edge);o.rgb+=(ign(gl_FragCoord.xy)-.5)/255.*o.a;o*=uShow;
}`;

// Today's clouds. An infrared picture shows how cold things are: high clouds are the coldest, but ground at night
// and everything near the poles is cold too. Clouds are told from ground by their rough look, and by standing out
// from what is around them. Near the poles, which these satellites cannot see, the usual clouds take over.
const FS_TODAY = `#version 300 es
precision highp float;uniform sampler2D tLive,tClouds,tRelief;uniform vec2 uV;out vec4 o;
void main(){vec2 uv=vec2(gl_FragCoord.x/uV.x,gl_FragCoord.y/uV.y);float la=abs(uv.y-.5)*180.;
 float v=textureLod(tLive,uv,0.).r,a=textureLod(tLive,uv,3.).r,b=textureLod(tLive,uv,5.).r,land=1.-textureLod(tRelief,uv,0.).b;
 float lo=.50+.30*smoothstep(18.,48.,la),c=smoothstep(lo,.985,v),rough=abs(v-a)+abs(a-b)*.7;
 float keep=max(smoothstep(.004,.10,rough),smoothstep(.90,.97,v)*(1.-smoothstep(28.,46.,la)));keep=1.-(1.-keep)*(.55+.40*land);
 c=clamp(c*keep+clamp((v-b)*(1.2+3.5*smoothstep(35.,55.,la)),-.5,.5)*.55*smoothstep(.35,.70,v),0.,1.);
 o=vec4(mix(pow(c,1.45)*.84,textureLod(tClouds,uv,0.).r,smoothstep(50.,64.,la)));}`;

// ---- where things are ----

const DEG = Math.PI / 180;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = ([from, to], x) => { const t = clamp01((x - from) / (to - from)); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The directions right, up and towards you on a map without tilt, as vectors in the world. */
export function axes(lat, lon, bearing) {
  const sl = Math.sin(lat * DEG), cl = Math.cos(lat * DEG), so = Math.sin(lon * DEG), co = Math.cos(lon * DEG), sb = Math.sin(bearing * DEG), cb = Math.cos(bearing * DEG);
  const east = [co, 0, -so], north = [-sl * so, cl, -sl * co];
  return [east.map((x, i) => cb * x - sb * north[i]), north.map((x, i) => cb * x + sb * east[i]), [cl * so, sl, cl * co]];
}

/**
 * The camera, read back from the engine's matrix for the globe (Earth's radius 1 to clip space), so that
 * the planet lies exactly on the map, also when it is tilted or moved aside by padding.
 * @returns axes: right, up and back in the world; at: the camera's place along those; focal: the lens,
 *   in widths of the picture; middle: the point of the picture it looks at, 0 to 1 from bottom left;
 *   radius: Earth's, in CSS pixels at the depth of the map's centre
 */
export function cameraFrom(m) {
  const row = (i) => [m[i], m[4 + i], m[8 + i]];
  const w = row(3), radius = Math.hypot(...w), back = w.map((v) => -v / radius), depth = m[15] / radius;
  const side = (i) => {
    const r = row(i), off = dot(r, back) / radius, own = r.map((v, k) => v - off * radius * back[k]), size = Math.hypot(...own);
    return { dir: own.map((v) => v / size), lens: size / radius, off, at: (-m[12 + i] - off * m[15]) / size };
  };
  const x = side(0), y = side(1);
  return { axes: [x.dir, y.dir, back], at: [x.at, y.at, depth], focal: x.lens / 2, middle: [(1 - x.off) / 2, (1 - y.off) / 2], radius };
}

/** The zoom level at which Earth would have this radius if you looked at the equator. */
export const zoomOf = (radius) => Math.log2(radius * 2 * Math.PI / 512);

/** How far out from the middle of Earth the corners of the picture look, at most: over 1 is past its edge. */
export function reach({ at, focal, middle }, width, height) {
  const f = focal * width, D = Math.hypot(...at);
  return Math.max(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => {
    const ray = [(x - middle[0]) * width / f, (y - middle[1]) * height / f, -1], n = Math.hypot(...ray), b = dot(at, ray) / n, miss = Math.sqrt(Math.max(0, D * D - b * b));
    return b > 0 ? 2 * D - miss : miss;
  }));
}

/** The direction of the sun from the middle of Earth, in the world, at this moment (good to a hundredth of a degree). */
export function sunAt(time) {
  const d = time / 864e5 + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * d) * DEG;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG, e = 23.439 * DEG;
  const lon = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) - (280.46061837 + 360.98564736629 * d) % 360 * DEG, up = Math.sin(e) * Math.sin(l), flat = Math.sqrt(1 - up * up);
  return [flat * Math.sin(lon), up, flat * Math.cos(lon)];
}

/** From the sky (x: where the sun crosses the equator in March, z: the celestial pole) to the camera, for this
 *  moment. Column by column, as WebGL wants it. */
export function skyMatrix(cam, time) {
  const turned = (280.46061837 + 360.98564736629 * (time / 864e5 + 2440587.5 - 2451545)) % 360 * DEG, c = Math.cos(turned), s = Math.sin(turned);
  return [[-s, 0, c], [c, 0, s], [0, 1, 0]].flatMap((column) => cam.map((axis) => dot(axis, column)));
}

const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const between = (a, b) => Math.acos(Math.min(1, Math.max(-1, dot(a, b)))) / DEG;

/** Turn direction a towards b: a share of the way, and at least so far that no more than `most` degrees are left. */
export function swing(a, b, share, most = 180) {
  const left = between(a, b);
  if (left < 0.05) return b;
  if (left > 179) return a.map((x, i) => (i ? x : x + 0.02)).map((x, _, v) => x / Math.hypot(...v)); // straight across: any way round will do
  const to = Math.min(left * (1 - share), most) / left, s = Math.sin(left * DEG), from = Math.sin(to * left * DEG) / s, on = Math.sin((1 - to) * left * DEG) / s;
  return unit(a.map((x, i) => x * from + b[i] * on));
}

/** From direction a to b, a share of the way. */
export function along(a, b, share) {
  const o = between(a, b) * DEG, s = Math.sin(o);
  return s < 1e-6 ? b : unit(a.map((x, i) => (Math.sin((1 - share) * o) * x + Math.sin(share * o) * b[i]) / s));
}

/**
 * Where the sun stands during the sunrise, as seen by the camera: hidden behind the edge of Earth, then up in
 * the gap between two mountains of air, then round to where the light is best.
 * @param k 0 to 1; from: where on the edge it comes up (right, up); distance: from the middle of Earth;
 *   end: where it goes, the best light unless told otherwise
 */
export function sunrise(k, from, distance, end = unit(LIGHT)) {
  const up = smooth([0, 0.36], k), side = (0.962 + 0.066 * up) / distance;
  const low = [from[0] * side, from[1] * side, -Math.sqrt(1 - side * side)], t = clamp01((k - 0.27) / 0.73) ** 0.85;
  return along(low, end, t * t * (3 - 2 * t));
}

/** Where on the edge of Earth the sun can come up in sight: upper left, or nearer the top when Earth is wide.
 *  @returns null if the edge is off the screen there */
export function sunriseSpot(radius, [x, y], width, height) {
  const left = Math.min(0.72, (x - width * 0.08) / radius);
  if (!(left > 0)) return null;
  const up = Math.sqrt(1 - left * left);
  return y + up * radius < height * 0.86 ? [-left, up] : null;
}

/** The camera's three directions a share of the way from one position to another. */
export function between3(a, b, share) {
  const mix = (i) => a[i].map((x, k) => x + (b[i][k] - x) * share);
  const z = unit(mix(2)), y0 = mix(1), off = dot(y0, z), y = unit(y0.map((v, i) => v - off * z[i]));
  return [[y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]], y, z];
}

/** How far one camera is turned from another, in degrees, seen in the direction that changed most. */
const turned = (a, b) => Math.max(...a.map((axis, i) => between(axis, b[i])));

/**
 * Where Dhruv Tara is on the screen, from the bottom left, and where its line to the pole meets Earth.
 * @returns null when it is behind Earth or behind you
 */
export function northStar({ axes: cam, at }, f, middle) {
  const see = (height) => {
    const p = cam.map((axis, i) => axis[1] * height - at[i]), far = Math.hypot(...p), b = dot(at, p) / -far, miss = Math.sqrt(Math.max(0, dot(at, at) - b * b));
    return { x: middle[0] + p[0] / -p[2] * f, y: middle[1] + p[1] / -p[2] * f, ahead: p[2] < 0, hidden: miss < 1 && far > b };
  };
  const star = see(STAR_AT), pole = see(1.004);
  if (!star.ahead || star.hidden) return null;
  if (!pole.hidden) return { x: star.x, y: star.y, foot: [pole.x, pole.y] };
  // the pole is round the back: the line goes behind the edge, found by halving
  let from = 1.004, to = STAR_AT;
  for (let i = 0; i < 12; i++) { const half = (from + to) / 2; if (see(half).hidden) from = half; else to = half; }
  const foot = see(to);
  return { x: star.x, y: star.y, foot: [foot.x, foot.y] };
}

// ---- the layer ----

/** Work that needs the internet. start() does it, unless that is going on already. If it fails it is done again: in a
 *  moment, then less and less often, and at once when the connection is back. */
export class Task {
  constructor(work, soon = 3000, most = 120000) {
    Object.assign(this, { work, soon, most, wait: soon, timer: 0, busy: false });
    this.online = () => { if (this.timer) { this.wait = this.soon; this._do(); } };
    globalThis.addEventListener?.('online', this.online);
  }

  start() { if (!this.busy && !this.timer && !this.stopped) this._do(); }

  async _do() {
    clearTimeout(this.timer);
    this.timer = 0; this.busy = true;
    try { await this.work(); this.wait = this.soon; } catch (e) {
      if (!this.stopped) {
        console.warn('The globe is waiting for the internet:', e?.message);
        this.timer = setTimeout(() => this._do(), this.wait);
        this.wait = Math.min(this.wait * 2, this.most);
      }
    }
    this.busy = false;
  }

  stop() { this.stopped = true; clearTimeout(this.timer); this.timer = 0; globalThis.removeEventListener?.('online', this.online); }
}

export class PlanetLayer {
  /**
   * @param earth draw Earth itself too, not only the sky around the map (the satellite look)
   * @param onNorth told in every picture where Dhruv Tara is, in CSS pixels from the top left:
   *   { x, y, foot: [x, y], show: 0 to 1 }, or null when it cannot be seen
   * @param dawn begin with a sunrise, if the view allows it
   * @param onDawn told 'start' (or 'none': there will be no sunrise), then 'light' when there is enough of it, or
   *   'touched' instead if somebody took hold of the globe before
   * @param sun null for the light that looks best, 'now' for the real one, or a time in milliseconds
   * @param onClouds told about today's clouds: null while they load, then { ok, at: Date or null }
   * @param onSpace told true when Earth is seen from space, and false when it no longer is
   * @param onSeen told true when the pictures of Earth are on screen, and false when they no longer are
   * @param onRush told true when the globe starts to turn fast, and false when it no longer does
   * @param step how much less it draws while it moves, from an earlier day on this phone: see ease()
   */
  constructor({ earth = false, base = 'globe/', onNorth = () => {}, dawn = false, onDawn = () => {}, onRush = () => {}, sun = null, onClouds = () => {}, onSpace = () => {}, onSeen = () => {}, step = 0 } = {}) {
    this.calm = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; // then nothing trails behind
    Object.assign(this, { onNorth, onDawn, onRush, rush: false, clock: sun, turning: false, onClouds, onSpace, onSeen, space: false, seen: false, dawn: dawn && !this.calm ? { k: 0 } : null, id: PLANET_ID, type: 'custom', renderingMode: '2d', earth, base, covers: false, step, on: {}, tasks: {}, waiting: [] });
    this.bias = { day: 1, clouds: 1, lights: 1, relief: 1 };
  }

  onAdd(map, gl) {
    this.map = map;
    // When the phone throws the drawing context away, the engine drops this layer without a word. Disha
    // adds a new one with the rest of its layers, once the map is back: see MapView._onStyleLoad().
    this.on = { moveend: () => map.triggerRepaint(), webglcontextlost: () => this.letGo() };
    for (const [event, does] of Object.entries(this.on)) map.on(event, does);
    this._begin(gl);
  }

  /** It is slow. Can Earth do with less while it moves? @returns false if it cannot */
  ease() {
    if (!this.now?.earth || this.step === STEPS.length - 1) return false;
    this.step++;
    return true;
  }

  /** Stop, without touching the drawing context: it may be gone. */
  letGo() {
    for (const [event, does] of Object.entries(this.on)) this.map?.off(event, does);
    for (const task of Object.values(this.tasks)) task.stop();
    this.map = null;
    this.covers = false;
    this._rest();
    clearTimeout(this.away);
    for (const { image } of [...this.waiting, ...(this.first?.pictures || [])]) image.close?.();
    this.waiting = []; this.first = null;
  }

  onRemove(map, gl) {
    this.letGo();
    for (const t of Object.values(this.tex)) gl.deleteTexture(t.texture);
    for (const { program } of Object.values(this.programs)) gl.deleteProgram(program);
    if (this.vao) { gl.deleteVertexArray(this.vao); gl.deleteBuffer(this.stars); } // not on a phone with the old WebGL
    for (const p of Object.values(this.plates)) { gl.deleteTexture(p.texture); gl.deleteFramebuffer(p.frame); }
    this.tex = {}; this.programs = {}; this.plates = {};
  }

  setEarth(on) {
    if (this.earth === on) return;
    this.earth = on;
    if (on) this.tasks.today?.start();
    if (this.dawn?.from) this._sunIsUp(); // another look, chosen in the middle of the sunrise
    this.map?.triggerRepaint();
  }

  /** Whose light: see the constructor. The sun moves there; it does not jump. */
  setSun(clock) {
    const real = clock !== null;
    if (this.dawn?.from) this._sunIsUp();
    if (real !== (this.clock !== null) && this.tex?.today) this.bias.clouds = 5; // the other clouds come into focus
    this.clock = clock; this.turning = true;
    if (real) this.tasks.today?.start();
    this.map?.triggerRepaint();
  }

  get time() { return typeof this.clock === 'number' ? this.clock : Date.now(); }

  _begin(gl) {
    Object.assign(this, { gl, tex: {}, programs: {}, waiting: [], first: null, plates: {}, ready: false, failed: false, sharp: new Set(), detail: 1, last: 0, fresh: 0, away: 0, wide: 0 });
    if (!gl.texStorage2D) { this.failed = true; this._noDawn(); return; } // needs WebGL 2
    this.compiled = gl.getExtension('KHR_parallel_shader_compile');
    this.blur = gl.getExtension('EXT_texture_filter_anisotropic');
    this.programs = { space: this._program(VS_FULL, FS_SPACE), copy: this._program(VS_FULL, FS_COPY), paste: this._program(VS_FULL, FS_PASTE), star: this._program(VS_STAR, FS_STAR), earth: this._program(VS_FULL, earthShader(false)) };
    if (this.dawn) this.programs.dawn = this._program(VS_FULL, earthShader(true));
    this.vao = gl.createVertexArray();
    this.stars = gl.createBuffer();
    this.tasks = { first: new Task(() => this._loadFirst()), sharp: new Task(() => this._loadSharp()), today: new Task(() => this._loadToday(), 60000, CLOUDS_AGAIN_MS) };
    this.tasks.first.start();
  }

  _program(vertex, fragment) {
    const { gl } = this, program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return { program };
  }

  /** One more shader, for something that not everybody uses. Is it there yet? Ask again in the next picture. */
  _extra(name, fragment) {
    this.programs[name] ||= this._program(VS_FULL, fragment());
    if (this.programs[name].at || this._linked([this.programs[name]])) return true;
    this.map.triggerRepaint();
    return false;
  }

  /** Are the shaders there? The phone prepares them on the side, so the map does not stop for them. */
  _linked(all = Object.values(this.programs)) {
    const { gl } = this;
    if (this.compiled && !all.every((p) => gl.getProgramParameter(p.program, this.compiled.COMPLETION_STATUS_KHR))) return false;
    for (const p of all) {
      if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p.program) || 'shader');
      p.at = {};
      for (let i = 0; i < gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p.program, i); p.at[name] = gl.getUniformLocation(p.program, name); }
    }
    return true;
  }

  // ---- pictures: small ones first, all at once; then the sharp ones, one by one ----

  async _get(name, most = 90000) {
    const res = await fetch(this.base + name, { signal: AbortSignal.timeout?.(most) });
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return res;
  }

  async _picture(name, options, most) {
    return createImageBitmap(await (await this._get(`${name}.webp`, most)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...options });
  }

  _small() { return Promise.all(SHARP.map((name) => this._picture(`${name}-small`))); }

  async _loadFirst() {
    try {
      const [stars, milkyway, small] = await Promise.all([this._get('stars.bin').then((r) => r.arrayBuffer()), this._picture('milkyway'), this._small()]);
      if (!this.map) return;
      this.first = { stars, pictures: [{ name: 'milkyway', image: milkyway }, ...SHARP.map((name, i) => ({ name, image: small[i] }))] };
      this.map.triggerRepaint();
    } catch (e) { this._noDawn(); throw e; } // the map does not wait for it any longer
  }

  /** The sharp pictures, for Earth itself. Asked for in every picture in which they would show: see _look(). */
  async _loadSharp() {
    const { gl } = this;
    // a phone with little memory gets them at half size
    const options = (navigator.deviceMemory || 8) < 4 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096 ? { resizeWidth: 2048, resizeHeight: 1024, resizeQuality: 'high' } : {};
    for (const name of SHARP) {
      if (this.sharp.has(name)) continue;
      if (!this.map || !this.earth || this.away) return; // nobody needs them now
      const image = await this._picture(name, options, 180000);
      if (!this.map || this.away) { image.close?.(); return; }
      this.sharp.add(name);
      this.waiting.push({ name, image, since: performance.now() });
      this.map.triggerRepaint();
    }
  }

  /** Earth has been out of sight for a while. Go back to the small pictures, which gives the phone its memory back. */
  async _forgetSharp() {
    if (!this.sharp.size) return;
    const small = await this._small();
    if (!this.map || !this.away) { for (const image of small) image.close?.(); return; } // it is back
    this.waiting.push(...SHARP.map((name, i) => ({ name, image: small[i], small: true })));
    this.sharp.clear();
    this.map.triggerRepaint();
  }

  /** Is Earth on screen, or about to be? Then its sharp pictures are wanted. */
  _near(yes) {
    if (yes !== !this.away) {
      clearTimeout(this.away);
      this.away = yes ? 0 : setTimeout(() => this._forgetSharp().catch(() => {}), AWAY_MS);
      if (!yes) { // on the way in, say right after the sunrise: what has not been used yet is not worth keeping
        const unused = this.waiting.filter((w) => !w.small && this.sharp.has(w.name));
        for (const w of unused) { w.image.close?.(); this.sharp.delete(w.name); }
        this.waiting = this.waiting.filter((w) => !unused.includes(w));
      }
    }
    if (yes && this.sharp.size < SHARP.length) this.tasks.sharp.start();
  }

  /** Today's clouds, for the real sun over Earth. Without them the usual ones stay. */
  async _loadToday() {
    if (this.clock === null || !this.earth || !this.space || performance.now() < this.fresh) return;
    const none = () => { if (!this.tex.today) this.onClouds({ ok: false, at: null }); };
    if (navigator.connection?.saveData) { none(); return; }
    if (!this.tex.today && !this.asked) this.onClouds(null);
    this.asked = true;
    try {
      const res = await fetch(CLOUDS_URL.replace('{size}', (navigator.deviceMemory || 8) < 4 ? '1024x512' : '2048x1024'), { signal: AbortSignal.timeout?.(60000) });
      const said = Date.parse(res.headers.get('last-modified')), at = said ? new Date(said) : null; // not every server says
      if (!res.ok || (at && Date.now() - at > CLOUDS_OLD_MS)) { res.body?.cancel?.(); throw new Error(`clouds: ${res.status}, ${res.headers.get('last-modified')}`); }
      const image = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (!this.map) { image.close?.(); return; }
      this.fresh = performance.now() + CLOUDS_AGAIN_MS;
      this.waiting.push({ name: 'live', image, at, since: performance.now() });
      this.map.triggerRepaint();
    } catch (e) { if (this.map) none(); throw e; }
  }

  /** Make clouds of the infrared picture, once both are there. */
  _makeToday(gl) {
    const { live, clouds, relief } = this.tex;
    if (!live || !this._extra('today', () => FS_TODAY)) return;
    const w = live.width, h = w / 2, texture = gl.createTexture(), frame = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texStorage2D(gl.TEXTURE_2D, Math.log2(w) + 1, gl.R8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0); gl.viewport(0, 0, w, h);
    this._plain(gl);
    const { program, at } = this.programs.today;
    gl.useProgram(program); gl.uniform2f(at.uV, w, h);
    [['tLive', live], ['tClouds', clouds], ['tRelief', relief]].forEach(([name, t], i) => this._texture(i, name, t.texture, 'today'));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(frame);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.generateMipmap(gl.TEXTURE_2D);
    if (this.tex.today) gl.deleteTexture(this.tex.today.texture);
    gl.deleteTexture(live.texture); delete this.tex.live; gl.deleteProgram(program); delete this.programs.today;
    this.tex.today = { texture, width: w };
    this.bias.clouds = 5;
    this.onClouds({ ok: true, at: live.at });
  }

  _upload({ name, image, at }) {
    const { gl } = this, grey = name !== 'day' && name !== 'relief', before = this.tex[name], texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    while (gl.getError()); // eslint-disable-line no-empty
    gl.texImage2D(gl.TEXTURE_2D, 0, grey ? gl.R8 : gl.RGB8, grey ? gl.RED : gl.RGB, gl.UNSIGNED_BYTE, image);
    if (gl.getError()) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image); // a few phones refuse the smaller formats
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.blur && (name === 'day' || name === 'lights')) gl.texParameterf(gl.TEXTURE_2D, this.blur.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    // a sharper picture starts as blurred as the one it replaces, and comes into focus
    if (before) { gl.deleteTexture(before.texture); this.bias[name] = Math.max(1, image.width / before.width); }
    this.tex[name] = { texture, width: image.width, at };
    image.close?.();
  }

  _start() {
    const { gl } = this, { stars, pictures } = this.first;
    this.first = null;
    for (const p of pictures) this._upload(p);
    // six bytes a star: right ascension, declination (two each), brightness, colour
    const view = new DataView(stars), n = this.count = stars.byteLength / 6, values = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) values.set([view.getUint16(i * 6, true) / 65535, view.getUint16(i * 6 + 2, true) / 65535, view.getUint8(i * 6 + 4) / 255, view.getUint8(i * 6 + 5) / 255], i * 4);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.stars); gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1); gl.bindVertexArray(null);
    this.ready = true;
    this.shown = this.dawn ? 1 : 0; // without a sunrise it fades in, over the map that is there already
  }

  // ---- drawing ----

  /** Before the map draws: work out what will be seen, and paint the soft background small. */
  prerender(gl, args) {
    this._draw(gl, args);
    if (!this.now) this._rest();
  }

  _draw(gl, args) {
    this.now = null;
    this.covers = false;
    const round = args.defaultProjectionData?.projectionTransition > 0; // close by the map is flat
    if (this.failed || !this.map || !(round || this.ready)) return;
    try {
      if (!this.ready) { if (!this.first) return; if (!this._linked()) { this.map.triggerRepaint(); return; } this._start(); }
      const moving = this.map.isMoving(), next = this.waiting.findIndex((w) => w.small || (round && !this.away && !this.dawn?.from && (!moving || performance.now() - w.since > WAIT_MS)));
      if (next >= 0) { this._upload(this.waiting.splice(next, 1)[0]); if (this.waiting.length) this.map.triggerRepaint(); }
      if (!round) { this._near(false); return; }
      if (this.tex.live) this._makeToday(gl);
      this._settle(moving);
      this._look(gl, args.defaultProjectionData.mainMatrix);
    } catch (e) { console.warn('No planet:', e); this.failed = true; this.now = null; this.covers = false; this._noDawn(); }
  }

  /** The globe is not to be seen: forget how it moved, and put Dhruv Tara away. */
  _rest() { this._say(false, false); this.past = this.sun = null; this.onNorth(null); this._hurry(0); if (this.dawn?.from) this._sunIsUp(); }

  /** Tell the app what is on screen, when that changes: Earth from space, for its buttons, and pictures of Earth, for the credits. */
  _say(space, seen) {
    if (space !== this.space) { this.space = space; this.onSpace(space); if (space) this.tasks.today?.start(); }
    if (seen !== this.seen) { this.seen = seen; this.onSeen(seen); }
  }

  /** @param pixels how far the ground moved under the screen in the last moment */
  _hurry(pixels) {
    const fast = pixels > FAST[this.rush ? 1 : 0];
    if (fast !== this.rush) { this.rush = fast; this.onRush(fast); }
  }

  get held() { return ['dragPan', 'dragRotate', 'touchZoomRotate'].some((k) => this.map?.[k]?.isActive?.()); }

  /** What stays behind while the globe turns: the stars for a moment, the light for longer. */
  _lag(cam, sun) {
    const jump = !this.past || !this.sun || this.calm || turned(this.before, cam) > JUMP;
    this.before = cam;
    if (jump) { this.past = cam; this.sun = sun; this._hurry(0); return; }
    const { map, dt } = this, { held } = this;
    this.past = turned(this.past, cam) < 0.02 ? cam : between3(this.past, cam, 1 - Math.exp(-dt / TRAIL_MS));
    // the real sun stays where it is while you turn the globe; only another time, or the way back, moves it
    const real = this.clock !== null || this.turning;
    this.sun = swing(this.sun, sun, 1 - Math.exp(-dt / (real ? SUN_MS : held ? LIGHT_HELD_MS : LIGHT_FREE_MS)), real ? 180 : LIGHT_LAG);
    if (this.sun === sun) this.turning = false;
    if (this.past !== cam || (this.sun !== sun && !held)) map.triggerRepaint();
  }

  // ---- the sunrise ----

  _noDawn() { if (this.dawn) { this.dawn = null; this.onDawn('none'); } }

  _sunIsUp() {
    const { enough } = this.dawn, { gl, programs } = this;
    this.dawn = null;
    if (!enough) this.onDawn('light');
    if (this.clock !== null) { this.map?.triggerRepaint(); return; } // the real sun needs that shader as well
    if (programs.dawn && !gl.isContextLost()) gl.deleteProgram(programs.dawn.program);
    delete programs.dawn;
    this.map?.triggerRepaint();
  }

  /** One picture of the sunrise. It follows the clock, not the pictures, so a slow phone does not make it longer.
   *  Whoever touches the globe does not have to wait for it. */
  _dawn(cam) {
    const { now, dawn } = this, distance = Math.hypot(...cam.at);
    if (!dawn.from) {
      dawn.end = this.clock === null ? undefined : cam.axes.map((axis) => dot(axis, sunAt(this.time)));
      dawn.from = now.round && now.far > 1 && !(dawn.end?.[2] < 0.1) ? sunriseSpot(now.round, now.middle, now.width, now.height) : null;
      if (!dawn.from) { this._noDawn(); return; }
      this.onDawn('start');
    }
    const t = performance.now(), { held } = this;
    dawn.k += Math.min(120, t - (dawn.last || t)) / DAWN_MS * (dawn.touched ? 4 : 1);
    dawn.last = t;
    if (held && !dawn.touched) { dawn.touched = true; if (!dawn.enough) { dawn.enough = true; this.onDawn('touched'); } }
    if (dawn.k >= DAWN_ENOUGH && !dawn.enough) { dawn.enough = true; this.onDawn('light'); }
    const at = sunrise(Math.min(1, dawn.k), dawn.from, distance, dawn.end);
    this.sun = [0, 1, 2].map((i) => at.reduce((sum, v, k) => sum + v * cam.axes[k][i], 0));
    if (dawn.k >= 1) { this._sunIsUp(); return; }
    now.sun = at;
    this._sunInView(at, distance);
    if (!this.earth) now.night = Math.max(now.night, 0.93 * (1 - smooth([0.55, 1], dawn.k)));
    this.map.triggerRepaint();
  }

  /** What the shader with the sun in it needs, for a sun in this direction. @returns how much of the sun can be seen */
  _sunInView(at, distance) {
    const { now } = this, out = distance * Math.sqrt(1 - at[2] ** 2);
    // how much of its disc clears the edge; and it no longer counts once it has left the picture
    const seen = at[2] < 0 ? clamp01((out - 0.965) / 0.06) * (1 - smooth([1.25, 3.2], out)) : 0, low = clamp01((1.09 - out) / 0.10), air = AIR + (0.0046 - AIR) * seen;
    now.dawn = { uAir: [air, Math.sqrt(2 * air / Math.PI)], uSunlight: [1, 0.95 - 0.22 * low, 0.87 - 0.37 * low], uSeen: seen };
    now.starlight = 1 - 0.45 * seen;
    return seen;
  }

  /** Cloud shadows rest while the map moves, and a new picture comes into focus. */
  _settle(moving) {
    const t = performance.now(), dt = Math.min(64, t - this.last || 16), to = moving ? 0 : 1;
    this.last = t; this.dt = dt;
    this.detail = Math.abs(to - this.detail) > 0.01 ? this.detail + (to - this.detail) * (1 - Math.exp(-dt / 90)) : to;
    for (const k in this.bias) this.bias[k] = Math.max(1, this.bias[k] * Math.exp(-dt / 170) - 0.002);
    if (this.detail !== to || Object.values(this.bias).some((b) => b > 1)) this.map.triggerRepaint();
  }

  _look(gl, matrix) {
    const cam = cameraFrom(matrix), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, zoom = zoomOf(cam.radius);
    this._near(this.earth && zoom < SHARP_ZOOM);
    if (this.shown < 1) { this.shown = Math.min(1, this.shown + this.dt / 450); this.map.triggerRepaint(); }
    const there = smooth([0, 1], this.shown), show = there * (1 - smooth(SPACE_FADE, zoom)), earth = this.earth ? there * (1 - smooth(EARTH_FADE, zoom)) : 0, far = reach(cam, width, height);
    if (!show || (!earth && far < 0.75)) return; // only the map itself is on screen
    if (width !== this.wide) { this.wide = width; this.scale = this.map.getCanvas().clientWidth / width; } // measuring the page in every picture would cost time
    const { lat, lng } = this.map.getCenter(), flat = axes(lat, lng, this.map.getBearing());
    const best = unit([0, 1, 2].map((i) => LIGHT.reduce((sum, v, k) => sum + v * flat[k][i], 0)));
    const f = cam.focal * width, { time } = this;
    this._lag(cam.axes, this.clock === null ? best : sunAt(time));
    this.covers = earth === 1;
    this._say(zoom < SPACE_VIEW, earth > 0);
    this.now = {
      night: this.clock === null || this.earth ? 0 : NIGHT_ON_MAP * (1 - smooth(NIGHT_FADE, zoom)),
      width, height, show, earth, far, f, clouds: 1 - 0.62 * smooth(CLOUD_FADE, zoom),
      middle: [cam.middle[0] * width, cam.middle[1] * height], at: cam.at, turn: cam.axes.flat(),
      sun: cam.axes.map((axis) => dot(axis, this.sun)), sky: skyMatrix(cam.axes, time), past: skyMatrix(this.past, time),
      lens: f * 0.7, // the sky is drawn a little wider than life, so more of it fits
      round: Math.hypot(cam.at[0], cam.at[1]) < 1e-3 ? f / Math.sqrt(Math.max(dot(cam.at, cam.at) - 1, 1e-6)) : 0, // radius of the disc, if you look straight down
    };
    if (this.dawn) this._dawn(cam);
    else if (this.clock !== null && this.now.round && this.now.sun[2] < 0 && this._extra('dawn', () => earthShader(true))) {
      const distance = Math.hypot(...cam.at);
      if (!this._sunInView(this.now.sun, distance)) this.now.dawn = null; // behind Earth, or far outside the picture
    }
    this._hurry(earth || !this.earth ? between(this.past[2], cam.axes[2]) * DEG * cam.radius * (1 - smooth(EARTH_FADE, zoom)) : 0);
    this._north(cam, zoom);
    if (far > 0.98) this._space(gl);
    this.now.small = earth && !this.now.dawn && this.map.isMoving() && this.step ? STEPS[this.step] : 0;
    if (this.now.small) {
      const { w, h } = this._plate(gl, 'earth', this.now.small, gl.RGBA8);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      this._earth(gl, w / width, [w, h]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  _north(cam, zoom) {
    const { now } = this, show = (1 - smooth(STAR_FADE, zoom)) * (this.dawn ? smooth([DAWN_ENOUGH - 0.15, 1], this.dawn.k) : 1), star = show && northStar(cam, now.f, now.middle), k = this.scale;
    const px = ([x, y]) => [x * k, (now.height - y) * k];
    if (!star) { this.onNorth(null); return; }
    const [x, y] = px([star.x, star.y]);
    this.onNorth({ x, y, foot: px(star.foot), show });
  }

  _use(name, values) {
    const { gl, now } = this, { program, at } = this.programs[name];
    gl.useProgram(program);
    const all = { uC: now.middle, uO: now.at, uF: now.f, uV: [now.width, now.height], uFs: now.lens, uSky: now.sky, uPast: now.past, uShow: now.show, ...values };
    for (const [key, v] of Object.entries(all)) {
      if (!at[key]) continue;
      if (typeof v === 'number') gl.uniform1f(at[key], v);
      else if (v.length === 9) gl.uniformMatrix3fv(at[key], false, v);
      else gl[`uniform${v.length}fv`](at[key], v);
    }
  }

  _texture(unit, uniform, texture, program) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(this.programs[program].at[uniform], unit);
  }

  /** A smaller canvas of our own to draw on, at this share of the size of the screen. */
  _plate(gl, name, share, format) {
    const w = Math.ceil(this.now.width * share), h = Math.ceil(this.now.height * share), old = this.plates[name];
    if (old?.w !== w || old?.h !== h) {
      if (old) { gl.deleteTexture(old.texture); gl.deleteFramebuffer(old.frame); }
      const texture = gl.createTexture(), frame = gl.createFramebuffer();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      this.plates[name] = { texture, frame, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.plates[name].frame); gl.viewport(0, 0, w, h);
    this._plain(gl);
    return this.plates[name];
  }

  _plain(gl) {
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE); gl.colorMask(true, true, true, true);
    gl.bindVertexArray(null);
  }

  /** The dark of space and the Milky Way are soft, so a sixteenth of the pixels is enough for them. */
  _space(gl) {
    const { now } = this, { w, h } = this._plate(gl, 'space', 1 / 4, gl.RGB10_A2), k = w / now.width;
    this._use('space', { uC: now.middle.map((v) => v * k), uV: [w, h], uFs: now.lens * k });
    this._texture(0, 'tMilky', this.tex.milkyway.texture, 'space');
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Earth and the air around it, at a share k of full size. */
  _earth(gl, k, uV) {
    const { now, tex, bias } = this, shader = now.dawn ? 'dawn' : 'earth';
    this._use(shader, { ...now.dawn, uC: now.middle.map((v) => v * k), uF: now.f * k, uV, uR: now.turn, uS: now.sun, uNight: now.night, uEarth: now.earth, uClouds: now.clouds, uDetail: this.detail, uBias: [bias.day, bias.clouds * 1.5, bias.lights, bias.relief] });
    ['tDay:day', 'tClouds:clouds', 'tLights:lights', 'tRelief:relief'].forEach((s, i) => { const [uniform, name] = s.split(':'); this._texture(i, uniform, (name === 'clouds' && this.clock !== null && tex.today ? tex.today : tex[name]).texture, shader); });
    // nothing is drawn far from the planet, so leave those pixels alone
    const box = now.dawn ? 0 : now.round * 1.36 * k; // the glare of the sun goes further
    if (box) { gl.enable(gl.SCISSOR_TEST); gl.scissor(Math.floor(now.middle[0] * k - box), Math.floor(now.middle[1] * k - box), Math.ceil(box * 2), Math.ceil(box * 2)); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
  }

  render(gl) {
    const { now, plates } = this;
    if (!now) return;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD);
    gl.bindVertexArray(null);
    if (now.far > 0.98) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this._use('copy'); this._texture(0, 'tSpace', plates.space.texture, 'copy'); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.blendFunc(gl.ONE, gl.ONE);
      this._use('star', { uShow: now.show * (now.starlight ?? 1), uDpr: 1 / this.scale });
      gl.bindVertexArray(this.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count); gl.bindVertexArray(null);
    }
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (now.small) { this._use('paste'); this._texture(0, 'tEarth', plates.earth.texture, 'paste'); gl.drawArrays(gl.TRIANGLES, 0, 3); } else this._earth(gl, 1, [now.width, now.height]);
  }
}
