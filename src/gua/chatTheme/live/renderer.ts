/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { logger } from "matrix-js-sdk/src/logger";

import { type ArtworkId } from "../model/artworks";
import { nextAnimationFrame } from "./frameLoop";
import { OFFSET_UNIFORM, withFrameOffset } from "./shaderSource";

const VERTEX_SHADER = "attribute vec2 p;void main(){gl_Position=vec4(p,0.0,1.0);}";
/** Covers the viewport with one triangle, like the Lab, the bake and the goldens. */
const FULL_SCREEN_TRIANGLE = new Float32Array([-1, -1, 3, -1, -1, 3]);

/**
 * The Lab's context, but without a preserved drawing buffer, which changes no pixel. A software renderer would be too
 * slow to animate, so it is refused.
 */
export const CONTEXT_ATTRIBUTES: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
};

/** An artwork whose shader or plate cannot be used stays still for the rest of the session. */
const failedArtworks = new Set<ArtworkId>();

export function hasArtworkFailed(artwork: ArtworkId): boolean {
    return failedArtworks.has(artwork);
}

export function failArtwork(artwork: ArtworkId, reason: unknown): void {
    failedArtworks.add(artwork);
    logger.warn(`Live wallpaper ${artwork} stays still for this session: ${reason}`);
}

export function openContext(canvas: HTMLCanvasElement): WebGLRenderingContext | null {
    return canvas.getContext("webgl", CONTEXT_ATTRIBUTES);
}

/** Frees the context now rather than at garbage collection: past about 16 live contexts browsers drop the oldest. */
export function releaseContext(gl: WebGLRenderingContext): void {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
}

export interface LiveUniforms {
    resolution: [number, number];
    offset: [number, number];
    time: number;
    dark: boolean;
    pulse: number;
    origin: [number, number];
}

const UNIFORM_NAMES = ["u_res", "u_time", "u_dark", "u_pulse", "u_tilt", "u_origin", OFFSET_UNIFORM] as const;

type UniformLocations = Record<(typeof UNIFORM_NAMES)[number], WebGLUniformLocation | null>;

export class LiveWallpaperRenderer {
    private plate: WebGLTexture | null = null;

    private constructor(
        private readonly gl: WebGLRenderingContext,
        private readonly program: WebGLProgram,
        private readonly buffer: WebGLBuffer | null,
        private readonly uniforms: UniformLocations,
    ) {}

    /**
     * Null when the shader does not build or the context is lost. With KHR_parallel_shader_compile the status is
     * polled once a frame, so a large shader does not stall the page.
     */
    public static async create(
        gl: WebGLRenderingContext,
        artwork: ArtworkId,
        frag: string,
        nextFrame: () => Promise<void> = nextAnimationFrame,
    ): Promise<LiveWallpaperRenderer | null> {
        if (failedArtworks.has(artwork) || gl.isContextLost()) return null;
        const build = startProgram(gl, withFrameOffset(frag));
        if (!build) return null;

        const parallel = gl.getExtension("KHR_parallel_shader_compile");
        if (parallel) {
            while (!gl.isContextLost() && !gl.getProgramParameter(build.program, parallel.COMPLETION_STATUS_KHR)) {
                await nextFrame();
            }
        }
        if (gl.isContextLost()) return null;

        const program = finishProgram(gl, build);
        if (typeof program === "string") {
            if (!gl.isContextLost()) failArtwork(artwork, program);
            return null;
        }

        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, FULL_SCREEN_TRIANGLE, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);

        const uniforms = Object.fromEntries(
            UNIFORM_NAMES.map((name) => [name, gl.getUniformLocation(program, name)]),
        ) as UniformLocations;
        const renderer = new LiveWallpaperRenderer(gl, program, buffer, uniforms);
        renderer.bind();
        return renderer;
    }

    /** Makes the context draw this artwork. Only needed again where several renderers share one context. */
    public bind(): void {
        const { gl } = this;
        gl.useProgram(this.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        if (this.plate) gl.bindTexture(gl.TEXTURE_2D, this.plate);
    }

    /**
     * Replaces the picture the shader reads. It stays on texture unit 0, where a sampler looks by default. WebGL ignores
     * its own unpack settings for an ImageBitmap, so it arrives flipped.
     */
    public setPlate(plate: ImageBitmap): void {
        const { gl } = this;
        this.plate ??= gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.plate);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plate);
        // A size that is no power of two needs clamped edges and no mipmaps.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const error = gl.getError();
        if (error !== gl.NO_ERROR && !gl.isContextLost()) throw new Error(`WebGL error ${error}`);
    }

    public draw(u: LiveUniforms): void {
        const { gl, uniforms } = this;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        if (uniforms.u_res) gl.uniform2f(uniforms.u_res, u.resolution[0], u.resolution[1]);
        if (uniforms.u_time) gl.uniform1f(uniforms.u_time, u.time);
        if (uniforms.u_dark) gl.uniform1f(uniforms.u_dark, u.dark ? 1 : 0);
        if (uniforms.u_pulse) gl.uniform1f(uniforms.u_pulse, u.pulse);
        if (uniforms.u_tilt) gl.uniform2f(uniforms.u_tilt, 0, 0);
        if (uniforms.u_origin) gl.uniform2f(uniforms.u_origin, u.origin[0], u.origin[1]);
        if (uniforms[OFFSET_UNIFORM]) gl.uniform2f(uniforms[OFFSET_UNIFORM], u.offset[0], u.offset[1]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /** The context belongs to the canvas's owner, which releases it. */
    public dispose(): void {
        this.gl.deleteBuffer(this.buffer);
        this.gl.deleteProgram(this.program);
        this.gl.deleteTexture(this.plate);
    }
}

interface ProgramBuild {
    program: WebGLProgram;
    vertex: WebGLShader;
    fragment: WebGLShader;
}

/** Reads no status, which would block on the driver. Null once the context is lost. */
function startProgram(gl: WebGLRenderingContext, frag: string): ProgramBuild | null {
    const program = gl.createProgram();
    const vertex = gl.createShader(gl.VERTEX_SHADER);
    const fragment = gl.createShader(gl.FRAGMENT_SHADER);
    if (!program || !vertex || !fragment) return null;
    gl.shaderSource(vertex, VERTEX_SHADER);
    gl.shaderSource(fragment, frag);
    gl.compileShader(vertex);
    gl.compileShader(fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    return { program, vertex, fragment };
}

/** The linked program, or why it failed. A linked program no longer needs its shaders. */
function finishProgram(gl: WebGLRenderingContext, { program, vertex, fragment }: ProgramBuild): WebGLProgram | string {
    const linked = !!gl.getProgramParameter(program, gl.LINK_STATUS);
    const reason = linked
        ? ""
        : [fragment, vertex]
              .filter((shader) => !gl.getShaderParameter(shader, gl.COMPILE_STATUS))
              .map((shader) => gl.getShaderInfoLog(shader) || "compile failed")[0] ||
          gl.getProgramInfoLog(program) ||
          "link failed";
    for (const shader of [vertex, fragment]) {
        gl.detachShader(program, shader);
        gl.deleteShader(shader);
    }
    if (linked) return program;
    gl.deleteProgram(program);
    return reason;
}
