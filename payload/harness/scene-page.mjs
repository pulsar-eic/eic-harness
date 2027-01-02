// Runs in the browser page of scene.mjs: a small path tracer on the graphics card. Boxes, one floor, one wall,
// one window. The light is computed, not drawn: shadows, reflections and the colour that bounces are real.
const TRACE = `#version 300 es
precision highp float;precision highp int;
uniform vec2 R;uniform int N,F,MODE;uniform vec4 A[90];uniform vec4 B[90];uniform vec4 MA[16];uniform vec4 MB[16];uniform vec3 WALL;uniform int FLOOR;uniform float YAW,CX,CY,DIST,LOOK,FOV;
uniform sampler2D P;out vec4 O;
uint s;float r(){s=s*747796405u+2891336453u;uint w=((s>>((s>>28u)+4u))^s)*277803737u;w=(w>>22u)^w;return float(w)/4294967296.;}
float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
mat2 ro(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
vec3 wood(vec3 p,vec3 a,vec3 b,float id){ // p.x along grain
 p+=id*7.3;float w=n(vec3(p.x*.7,p.y*5.,p.z*5.))*1.6;float g=sin((length(p.yz*vec2(1.,1.))*26.+w*7.+n(p*vec3(1.2,9.,9.))*3.));
 float f=n(vec3(p.x*5.,p.y*190.,p.z*190.));float t=.5+.28*g+.34*(f-.5)+.25*(n(vec3(p.x*.5,p.y*3.,p.z*3.))-.5);return mix(a,b,clamp(t,0.,1.));}
struct H{float t;vec3 n;vec3 p;int i;float e;};
bool hitAll(vec3 o,vec3 d,out H z){z.t=1e9;z.i=-9;mat2 m=ro(YAW);vec3 oo=o,dd=d;oo.xz=m*o.xz;dd.xz=m*d.xz;vec3 iv=1./dd;
 for(int i=0;i<N;i++){vec3 c=A[i].xyz,hf=B[i].xyz;vec3 a=(c-hf-oo)*iv,b=(c+hf-oo)*iv;vec3 mn=min(a,b),mx=max(a,b);float t0=max(max(mn.x,mn.y),mn.z),t1=min(min(mx.x,mx.y),mx.z);
  if(t0<t1&&t0>1e-4&&t0<z.t){z.t=t0;z.i=i;}}
 if(z.i>=0){vec3 p=oo+dd*z.t;vec3 c=A[z.i].xyz,hf=B[z.i].xyz;vec3 q=(p-c)/hf;vec3 aq=abs(q);vec3 nn=aq.x>aq.y&&aq.x>aq.z?vec3(sign(q.x),0,0):aq.y>aq.z?vec3(0,sign(q.y),0):vec3(0,0,sign(q.z));
  vec3 ed=smoothstep(vec3(.007),vec3(0.),hf-abs(p-c))*sign(p-c);nn=normalize(nn+ed*.8*(1.-abs(nn)));z.p=p-c;z.n=nn;z.n.xz=nn.xz*m;}
 if(d.y<0.){float t=-o.y/d.y;if(t<z.t&&t>1e-4){z.t=t;z.i=-1;z.n=vec3(0,1,0);z.p=o+d*t;}}
 if(MODE==1&&d.z<0.){float t=(-1.6-o.z)/d.z;if(t<z.t&&t>1e-4){z.t=t;z.i=-2;z.n=vec3(0,0,1);z.p=o+d*t;}}
 return z.i>-9;}
// Material m: MA = colour and kind (0 plain, 1 wood, 2 metal, 3 cloth), MB = second colour and gloss.
vec3 paint(int m,vec3 p,vec3 q,float id,out float gl){vec3 a=MA[m].rgb;int kind=int(MA[m].w+.5);gl=MB[m].w;
 if(kind==1)return wood(q,a,MB[m].rgb,id);if(kind==3)return a*(.9+.2*n(p*60.));return a;}
vec3 alb(H z,out float gl){gl=0.;
 if(z.i==-2){float pl=abs(fract(z.p.x/1.1)-.5),v=.9+.2*n(z.p*vec3(1.3,1.3,1.));v*=z.p.y<1.&&pl>.494?.55:1.;v*=abs(z.p.y-1.02)<.018?1.35:1.;v*=abs(z.p.y-1.045)<.006?.5:1.;return WALL*v;}
 if(z.i==-1){float w=.19,k=floor(z.p.z/w);vec3 q=vec3(z.p.x+k*1.7,0.,fract(z.p.z/w)*w);float l=floor(q.x/2.1);vec3 c=paint(FLOOR,z.p,vec3(q.x,q.z,h(vec3(k,l,1.))*3.),k+l*3.,gl);
  if(int(MA[FLOOR].w+.5)!=1)return c;c*=.8+.4*h(vec3(k,l,3.));return c*smoothstep(0.,.004,min(min(q.z,w-q.z),abs(q.x-l*2.1)));}
 vec3 hf=B[z.i].xyz,p=z.p,q=hf.x>=hf.y&&hf.x>=hf.z?p:hf.y>=hf.z?p.yxz:p.zyx;return paint(int(B[z.i].w+.5),p,q,float(z.i),gl);}
vec3 SUN=normalize(vec3(-.62,.62,.62));
float gobo(vec3 p,vec3 D){if(MODE==0)return 1.;float t=(3.4-p.z)/D.z;vec3 w=p+D*t;vec2 u=(w.xy-vec2(-5.3,2.9));if(u.x<0.||u.x>6.6||u.y<0.||u.y>4.4||abs(u.x-3.3)<.22)return 0.;vec2 f=abs(fract(u/vec2(.77,1.1)+vec2(u.x>3.3?-.57:0.,0.))-.5);return f.x<.45&&f.y<.46?1.:0.;}
vec3 sky(vec3 d){if(MODE==1)return vec3(.30,.36,.37)*(1.+.8*max(0.,-d.x*.5+d.y*.4+d.z*.5));
 float win=smoothstep(.55,.9,dot(d,normalize(vec3(-.5,.45,.75))));return mix(vec3(.17,.20,.19),vec3(.42,.47,.50),.5+.5*d.y)+win*vec3(1.1,1.05,.95);}
vec3 cosd(vec3 n){float a=6.2832*r(),z=2.*r()-1.;return normalize(n+vec3(sqrt(1.-z*z)*vec2(cos(a),sin(a)),z)*.999);}
float sun(vec3 p,vec3 n,out vec3 sd){sd=normalize(SUN+(vec3(r(),r(),r())-.5)*(MODE==1?.02:.11));float c=dot(n,sd);if(c<=0.)return 0.;H k;if(hitAll(p+n*.002,sd,k)&&k.i>=0)return 0.;return c*gobo(p,sd)*(MODE==1&&p.z<-1.59?.5:1.);}
void main(){ivec2 px=ivec2(gl_FragCoord.xy);s=uint(px.x)*1973u+uint(px.y)*9277u+uint(F)*26699u+1u;r();vec4 acc=F>0?texelFetch(P,px,0):vec4(0);
 for(int k=0;k<4;k++){vec2 uv=(gl_FragCoord.xy+vec2(r(),r())-.5-R*.5)/R.y;vec3 o=vec3(CX,CY,DIST);vec3 f=normalize(vec3(CX,LOOK,0.)-o),x=normalize(cross(f,vec3(0,1,0))),y=cross(x,f);vec3 d=normalize(f+(uv.x*x+uv.y*y)*FOV);
  vec3 col=vec3(0),T=vec3(1);bool fl=false,obj=false;float V=0.;
  for(int b=0;b<4;b++){H z;if(!hitAll(o,d,z)){if(b==0)break;col+=T*sky(d);break;}vec3 p=o+d*z.t;vec3 sd;float S=sun(p,z.n,sd);
   if(MODE==0&&b==0&&z.i==-1){vec3 dd=cosd(z.n);H q;float amb=(hitAll(p+z.n*.002,dd,q)&&q.i>=0)?0.:1.;V=(S/max(.01,SUN.y)*.62+amb*.5)/1.12;fl=true;break;}
   if(b==0)obj=true;float gl;vec3 a=alb(z,gl);vec3 sc=(MODE==1?vec3(4.2,3.3,2.15):vec3(2.3,2.05,1.65));bool met=z.i>=0&&int(MA[int(B[z.i].w+.5)].w+.5)==2;
   float fr=gl*(met?1.:(.25+.75*pow(1.-max(0.,dot(-d,z.n)),5.)))*(met?1.:1.);
   vec3 hv=normalize(sd-d);float sp=pow(max(0.,dot(hv,z.n)),met?60.:45.)*gl*1.6;
   col+=T*S*sc*(a+sp*(met?a:vec3(1)));
   if(r()<fr){d=normalize(reflect(d,z.n)+(vec3(r(),r(),r())-.5)*(met?.18:.3));if(dot(d,z.n)<=0.)break;T*=met?a:vec3(1);}else{d=cosd(z.n);T*=a;}
   o=p+z.n*.002;if(MODE==0&&z.i==-1){T*=.6;}}
  col=min(col,vec3(9));
  if(MODE==1)acc+=vec4(col,1);else if(obj)acc+=vec4(col,1.);else if(fl)acc.a+=(1.-V)*.82,acc.rgb+=vec3(0);
 }O=acc;}`;
const SHOW = `#version 300 es
precision highp float;uniform sampler2D P,Q;uniform float K;uniform int MODE;out vec4 O;
vec3 tm(vec3 x){x*=MODE==1?.95:.86;x=(x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);return pow(clamp(x,0.,1.),vec3(1./2.2));}
void main(){vec4 a=texelFetch(P,ivec2(gl_FragCoord.xy),0)/K;float gr=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;if(MODE==1){O=vec4(tm(a.rgb)+gr*.014,1);return;}vec2 e=gl_FragCoord.xy/vec2(textureSize(P,0));float ed=smoothstep(0.,.16,min(min(e.x,1.-e.x),min(e.y,1.-e.y)*1.6));if(a.a<.85){float k=max(0.,a.a-.03*(1.-a.a))*ed;a=vec4(a.rgb*(a.a>0.?k/a.a:0.),k);}
 vec3 c=a.a>0.?tm(a.rgb/max(a.a,.001))*a.a:vec3(0);O=vec4(c,a.a);}`;
const FULL = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID%2,gl_VertexID/2)*4.-1.;gl_Position=vec4(p,0,1);}`;

const canvas = document.querySelector('canvas');
const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true });
if (!gl?.getExtension('EXT_color_buffer_float')) throw new Error('questo browser non ha WebGL2 con numeri a virgola');

function program(fragment) {
  const made = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, FULL], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  return made;
}
const trace = program(TRACE);
const show = program(SHOW);

/** One picture as base64 webp. `boxes`: [cx, cy, cz, half width, half height, half depth, material]. */
globalThis.render = async ({ width, height, boxes, materials, wall, floor, camera, room, frames }) => {
  canvas.width = width;
  canvas.height = height;
  gl.viewport(0, 0, width, height);
  const sides = [0, 1].map(() => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer };
  });
  const at = (name) => gl.getUniformLocation(trace, name);
  const list = (name, size, rows) => {
    const all = new Float32Array(size * 4);
    rows.forEach((row, i) => all.set(row, i * 4));
    gl.uniform4fv(at(name), all);
  };
  gl.useProgram(trace);
  gl.uniform2f(at('R'), width, height);
  gl.uniform1i(at('N'), boxes.length);
  gl.uniform1i(at('MODE'), room ? 1 : 0);
  gl.uniform1i(at('FLOOR'), floor);
  gl.uniform3fv(at('WALL'), wall);
  list('A', 90, boxes.map((box) => box.slice(0, 3)));
  list('B', 90, boxes.map((box) => box.slice(3, 7)));
  list('MA', 16, materials.map(({ a, kind }) => [...a, kind]));
  list('MB', 16, materials.map(({ b, gloss }) => [...b, gloss]));
  for (const [name, value] of Object.entries(camera)) gl.uniform1f(at(name), value);
  for (let i = 0; i < frames; i += 1) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, sides[i % 2].buffer);
    gl.bindTexture(gl.TEXTURE_2D, sides[(i + 1) % 2].texture);
    gl.uniform1i(at('F'), i);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // The screen of who is working stays alive while this runs.
    if (i % 8 === 7) {
      gl.finish();
      await new Promise((done) => setTimeout(done));
    }
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(show);
  gl.uniform1i(gl.getUniformLocation(show, 'MODE'), room ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(show, 'K'), frames * 4);
  gl.bindTexture(gl.TEXTURE_2D, sides[(frames - 1) % 2].texture);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const url = canvas.toDataURL('image/webp', 0.86);
  for (const { texture, buffer } of sides) {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(buffer);
  }
  return url.split(',')[1];
};
