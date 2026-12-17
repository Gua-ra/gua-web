/*
Copyright 2026 Gua

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

interface FakeDraw {
    /** The drawing canvas and its size at the time. */
    canvas: HTMLCanvasElement;
    width: number;
    height: number;
    time: number;
    dark: boolean;
    pulse: number;
    tilt: [number, number];
    resolution: [number, number];
    /** The picture on texture unit 0. */
    plate: unknown;
}

interface FakeWebGlOptions {
    /** The sources whose programs are not built yet. Gives the contexts KHR_parallel_shader_compile. */
    isBuilding?: (source: string) => boolean;
}

/** Gives each canvas its own WebGL context, which records what it draws, and leaves the 2D contexts alone. */
export function fakeWebGl(options: FakeWebGlOptions = {}) {
    const draws: FakeDraw[] = [];
    const contexts: { gl: WebGLRenderingContext; isLost: () => boolean }[] = [];
    const builds: string[] = [];
    const loseContext = jest.fn();
    const nothing = (): void => {};

    function context(canvas: HTMLCanvasElement) {
        let isLost = false;
        let program: { source?: string } | null = null;
        let texture: { image?: unknown } | null = null;
        const uniforms = new Map<{ source?: string } | null, Record<string, number[]>>();
        const setUniform = (name: string, ...values: number[]): void => {
            uniforms.set(program, { ...uniforms.get(program), [name]: values });
        };
        const gl = {
            COMPLETION_STATUS: 1,
            LINK_STATUS: 2,
            NO_ERROR: 0,
            drawingBufferWidth: 0,
            drawingBufferHeight: 0,
            createProgram: () => ({}),
            createShader: () => ({}),
            createBuffer: () => ({}),
            createTexture: () => ({}),
            shaderSource: (shader: { source?: string }, source: string) => (shader.source = source),
            attachShader: (into: { source?: string }, shader: { source?: string }) => (into.source = shader.source),
            linkProgram: ({ source }: { source: string }) => builds.push(source),
            useProgram: (next: { source?: string }) => (program = next),
            bindTexture: (_target: number, next: { image?: unknown }) => (texture = next),
            texImage2D: (...args: unknown[]) => (texture!.image = args.at(-1)),
            getError: () => 0,
            getExtension: (name: string) => {
                if (isLost) return null;
                if (name === "WEBGL_lose_context") {
                    return {
                        loseContext: () => {
                            isLost = true;
                            loseContext();
                        },
                    };
                }
                return options.isBuilding ? { COMPLETION_STATUS_KHR: 1 } : null;
            },
            getProgramParameter: ({ source }: { source: string }, parameter: number) =>
                parameter === 2 || !options.isBuilding?.(source),
            getShaderParameter: () => true,
            getUniformLocation: (_program: unknown, name: string) => name,
            isContextLost: () => isLost,
            uniform1f: setUniform,
            uniform2f: setUniform,
            drawArrays: () => {
                const values = uniforms.get(program)!;
                draws.push({
                    canvas,
                    width: canvas.width,
                    height: canvas.height,
                    time: values["u_time"][0],
                    dark: values["u_dark"][0] === 1,
                    pulse: values["u_pulse"][0],
                    tilt: values["u_tilt"] as [number, number],
                    resolution: values["u_res"] as [number, number],
                    plate: texture?.image,
                });
            },
            ...Object.fromEntries(
                [
                    "compileShader",
                    "detachShader",
                    "deleteShader",
                    "bindAttribLocation",
                    "bindBuffer",
                    "bufferData",
                    "enableVertexAttribArray",
                    "vertexAttribPointer",
                    "texParameteri",
                    "viewport",
                    "deleteProgram",
                    "deleteBuffer",
                    "deleteTexture",
                ].map((name) => [name, nothing]),
            ),
        };
        contexts.push({ gl: gl as unknown as WebGLRenderingContext, isLost: () => isLost });
        return gl;
    }

    const byCanvas = new Map<HTMLCanvasElement, unknown>();
    // jest-canvas-mock's own mock function, which a spy changes in place.
    const getContext = jest.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation()!;
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
        this: HTMLCanvasElement,
        ...args: Parameters<HTMLCanvasElement["getContext"]>
    ) {
        if (args[0] !== "webgl") return getContext.apply(this, args);
        if (!byCanvas.has(this)) byCanvas.set(this, context(this));
        return byCanvas.get(this) as RenderingContext;
    });
    return { draws, contexts, builds, loseContext };
}
