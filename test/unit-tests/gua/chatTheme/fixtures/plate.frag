/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

precision highp float;
uniform vec2 u_res;
uniform float u_time;
uniform sampler2D u_plate;
vec3 plate(vec2 p){return texture2D(u_plate,p).rgb;}
void main(){gl_FragColor=vec4(plate(gl_FragCoord.xy/u_res+vec2(u_time,0.0)),1.0);}
