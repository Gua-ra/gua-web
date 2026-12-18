/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.

hash12 and hash22 are "Hash without Sine" by David Hoskins, used under the MIT licence; see THIRD_PARTY_NOTICES.md.
*/

precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_pulse;
uniform vec2 u_tilt;
uniform vec2 u_origin;
uniform sampler2D u_plate;
vec3 plate(vec2 p){return texture2D(u_plate,p).rgb;}
float hash12(vec2 p){vec3 p3=fract(vec3(p.xyx)*0.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
vec2 hash22(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.xx+p3.yz)*p3.zy);}
float sq(float x){return x*x;}
vec3 dither(vec3 c){float n=hash12(gl_FragCoord.xy)+hash12(gl_FragCoord.yx+17.17)-1.0;return c+n*(1.5/255.0);}
vec2 sendAt(float asp){return (u_origin.x+u_origin.y>0.5)?u_origin/u_res.y:vec2(asp*0.83,0.113);}
float sendGlow(vec2 q,vec2 o,float asp){vec2 v=(q-o)/(0.45*asp);return u_pulse*exp(-3.0*dot(v,v));}
float ringR(float asp){return 0.02+0.75*asp*pow(max(1.0-u_pulse,0.0),0.6);}
float bubbleBand(float y){return smoothstep(0.03,0.12,y)*smoothstep(0.62,0.50,y);}
float vnoise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash12(i),hash12(i+vec2(1.0,0.0)),f.x),mix(hash12(i+vec2(0.0,1.0)),hash12(i+vec2(1.0,1.0)),f.x),f.y);}

float ihm(float x){return x-1019.0*floor((x+0.5)*(1.0/1019.0));}
float icube(float n){return ihm(ihm(n*n)*n);}
float ih(vec2 c,float s){return icube(ihm(icube(ihm(c.x*19.0+c.y*56.0+s*211.0+101.0))+c.x*233.0+s*331.0+13.0));}
float turn(float k){return 6.2831853*fract(u_time*k/1800.0);}
float swellAt(float i,float j,float s,float slow){
  float h=ih(vec2(ihm(i),j),s);
  float k=floor((130.0+h-131.0*floor(h/131.0))*slow);
  return 0.5+0.5*sin(6.2831853*fract(h/1019.0+u_time*k/1800.0));
}
float waveRow(float j,float n,float x,float wide,float s,float slow){
  float c=j-n*floor(j/n);
  float q=x/wide+ih(vec2(c,7.0),s+3.0)/97.0;
  float i=floor(q);
  float f=q-i;
  return mix(swellAt(i,c,s,slow),swellAt(i+1.0,c,s,slow),f*f*(3.0-2.0*f));
}
float rowSize(float v){return 0.0019*exp(0.013*v);}
float waves(float x,float v,float scale,float n,float aspect,float s,float slow){
  float move=n*u_time/1800.0;
  float r=v/scale-move;
  float j=floor(r);
  float f=r-j;
  float a=waveRow(j,n,x,aspect*scale*rowSize((j+move)*scale),s,slow);
  float b=waveRow(j+1.0,n,x,aspect*scale*rowSize((j+1.0+move)*scale),s,slow);
  return mix(a,b,f*f*(3.0-2.0*f))-0.28*(1.0-sq(2.0*f-1.0));
}
void main(){
  vec2 p=gl_FragCoord.xy/u_res;
  float asp=u_res.x/u_res.y;
  float hz=0.3;
  float px=1.0/u_res.y;
  vec2 lean=vec2(4.0*p.x*(1.0-p.x),1.0);
  vec3 col;
  if(p.y>hz){
    float up=p.y-hz;
    vec2 s=p-u_tilt*lean*vec2(0.0035/asp,0.0035)*vec2(1.0,smoothstep(0.06,0.2,up)*(1.0-smoothstep(0.58,0.7,up)));
    float bx=(s.x-0.23)*asp;
    float win=(1.0-smoothstep(0.017,0.03,abs(bx)))*(1.0-smoothstep(0.026,0.042,up));
    float roll=0.045*sin(turn(283.0))+0.025*sin(turn(419.0)+1.3);
    s.x-=roll*up*win/asp;
    s.y-=(0.0005*sin(turn(347.0)+0.6))*win*smoothstep(0.0,0.0025,up);
    col=plate(s);
    vec2 g=vec2(s.x*5.0,(s.y-0.52)*5.0/asp);
    vec2 c=floor(g);
    float hs=ih(c,31.0);
    float dice=ih(c,37.0);
    vec2 at=c+vec2(0.16+0.68*fract(hs/37.0),0.16+0.68*fract(hs/5.3));
    float dist=length(g-at)*asp/5.0;
    float core=max(0.00085,0.75*px);
    float tw=0.5+0.5*sin(turn(150.0+floor(dice*0.22))+hs);
    float star=exp(-sq(dist/core))+0.16*exp(-sq(dist/(core*3.6)));
    float clear=smoothstep(0.12,0.26,length(vec2((s.x-0.5)*asp,s.y-0.66)))*smoothstep(0.5,0.62,s.y);
    col+=u_dark*vec3(0.86,0.91,1.0)*star*clear*step(dice,430.0)*(0.2+0.7*tw*tw);
  }else{
    float d=hz-p.y;
    float depth=d/hz;
    float x=(p.x-0.5)*asp-u_tilt.x*(0.0035+0.0025*depth);
    float v=log(1.0+d*6.84)/0.013;
    float size=rowSize(v);
    float sharp=smoothstep(0.4,1.9,size*u_res.y);

    vec2 o=sendAt(asp);
    vec2 ro=vec2(p.x*asp-o.x,(p.y-o.y)*2.7);
    float rad=length(ro);
    float rise=smoothstep(0.0,0.14,1.0-u_pulse);
    float edge=(rad-ringR(asp))/(0.011+0.034*(1.0-u_pulse));
    float ring=u_pulse*rise*exp(-edge*edge)*smoothstep(0.0,0.05,d);

    float swell=waves(x,v,9.0,30.0,11.0,11.0,0.45);
    float big=waves(x,v,1.15,225.0,6.6,23.0,0.75);
    float fine=waves(x,v,0.8,300.0,6.2,47.0,0.9);
    float w=0.62*big+0.38*fine+0.13*(swell-0.5)+0.26*ring;
    w=mix(0.37,w,sharp*mix(0.45,1.0,smoothstep(0.0,0.3,depth)));

    vec2 s=p;
    s.x-=u_tilt.x*lean.x*0.0035/asp;
    s.x+=(0.012*(fine-0.5)+0.008*(big-0.5))*smoothstep(0.0,0.02,d)*asp;
    col=plate(clamp(s,0.0,1.0));

    col*=1.0+(swell-0.5)*mix(0.05,0.12,u_dark)*smoothstep(0.0,0.1,d);
    vec3 sheen=mix(vec3(0.86,0.95,0.97),vec3(0.42,0.50,0.80),u_dark);
    float ripple=smoothstep(0.57,0.9,w)*smoothstep(0.0,0.06,d);
    col=mix(col,sheen,ripple*mix(0.16,0.10,u_dark));

    float reach=asp*(0.015+0.095*pow(depth,0.9));
    float q=x/reach;
    float lift=0.16*rise*sendGlow(vec2(0.5*asp,p.y),vec2(0.5*asp,0.12),asp);
    float t=mix(0.06,0.32,pow(smoothstep(0.0,0.45,depth),0.7))+0.13*q*q-0.4*lift;
    float soft=smoothstep(t-0.06,t+0.10,w);
    float core=smoothstep(t+0.08,t+0.26,w);
    float glowing=exp(-0.28*q*q);
    vec3 pale=mix(vec3(0.93,0.98,0.99),vec3(0.66,0.73,0.95),u_dark);
    vec3 warm=mix(vec3(1.0,0.995,0.965),mix(vec3(0.97,0.955,0.90),vec3(0.82,0.87,1.0),smoothstep(0.0,0.7,depth)),u_dark);
    float fade=mix(1.0,0.68,depth);
    vec3 haze=mix(pale,vec3(0.48,0.57,0.93),u_dark);
    col=mix(col,haze,(0.12+0.14*(1.0-depth)+lift)*glowing);
    col=mix(col,pale,soft*fade*mix(0.5,0.42,u_dark));
    col=mix(col,warm,core*fade*mix(0.75,0.68+0.2*sq(1.0-depth),u_dark));
    col=mix(col,sheen,ring*mix(0.28,0.24,u_dark));
  }
  gl_FragColor=vec4(dither(col),1.0);
}