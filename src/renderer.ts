import { FRAGMENT, VERTEX } from "./shaders";

export interface View {
  /** Image top-left in target pixels. */
  originX: number;
  originY: number;
  /** Target pixels per image pixel. */
  scale: number;
}

export interface Settings {
  /** 0 = original, 1 = full look. */
  strength: number;
  /** Grain standard deviation in 0..1 units. */
  grain: number;
  /** Grain clump size in image pixels. */
  grainSize: number;
  /** Before/after divider in image pixels; negative turns the split off. */
  splitX: number;
  seed: number;
}

const UNIFORMS = [
  "u_image", "u_lut", "u_lutSize", "u_strength", "u_grain", "u_grainSize", "u_seed", "u_imageSize",
  "u_origin", "u_scale", "u_targetHeight", "u_flip", "u_split", "u_background",
] as const;
type Uniform = (typeof UNIFORMS)[number];

/** Draws a photo through a 3D LUT plus grain with WebGL2, to the screen or to pixels. */
export class Renderer {
  readonly maxSize: number;
  imageWidth = 0;
  imageHeight = 0;
  background: [number, number, number] = [0.08, 0.08, 0.09];

  private readonly gl: WebGL2RenderingContext;
  private readonly u = {} as Record<Uniform, WebGLUniformLocation | null>;
  private imageTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private lutSize = 2;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, premultipliedAlpha: false });
    if (!gl) throw new Error("This browser does not support WebGL2.");
    this.gl = gl;
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));

    const program = gl.createProgram();
    if (!program) throw new Error("Could not create a shader program.");
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Could not create a shader.");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader error");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Link error");
    gl.useProgram(program);
    for (const name of UNIFORMS) this.u[name] = gl.getUniformLocation(program, name);
    gl.uniform1i(this.u.u_image, 0);
    gl.uniform1i(this.u.u_lut, 1);

    // One triangle that covers the whole target.
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  }

  setImage(image: ImageBitmap): void {
    const gl = this.gl;
    if (this.imageTex) gl.deleteTexture(this.imageTex);
    this.imageTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.imageWidth = image.width;
    this.imageHeight = image.height;
  }

  /** Upload an RGB LUT from buildLut into a new or existing 3D texture. */
  uploadLut(data: Float32Array<ArrayBuffer>, size: number, texture: WebGLTexture | null = null): WebGLTexture {
    const gl = this.gl;
    const tex = texture ?? gl.createTexture();
    if (!tex) throw new Error("Could not create a texture.");
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, size, size, size, 0, gl.RGB, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return tex;
  }

  useLut(texture: WebGLTexture, size: number): void {
    this.lutTex = texture;
    this.lutSize = size;
  }

  get hasImage(): boolean {
    return this.imageTex !== null;
  }

  render(view: View, settings: Settings): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (!this.imageTex || !this.lutTex) {
      gl.clearColor(...this.background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    this.draw(view, settings, true, this.canvas.height);
  }

  /** Render the image at `scale` into an offscreen target and read it back, top row first. */
  readPixels(width: number, height: number, scale: number, settings: Settings): ImageData {
    const gl = this.gl;
    const target = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, width, height);
    // Without the flip, framebuffer row 0 holds the image's top row, which readPixels returns first.
    this.draw({ originX: 0, originY: 0, scale }, settings, false, height);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(target);
    return new ImageData(new Uint8ClampedArray(pixels.buffer), width, height);
  }

  private draw(view: View, s: Settings, flip: boolean, targetHeight: number): void {
    const gl = this.gl;
    const u = this.u;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.uniform1f(u.u_lutSize, this.lutSize);
    gl.uniform1f(u.u_strength, s.strength);
    gl.uniform1f(u.u_grain, s.grain);
    gl.uniform1f(u.u_grainSize, s.grainSize);
    gl.uniform1ui(u.u_seed, s.seed >>> 0);
    gl.uniform2f(u.u_imageSize, this.imageWidth, this.imageHeight);
    gl.uniform2f(u.u_origin, view.originX, view.originY);
    gl.uniform1f(u.u_scale, view.scale);
    gl.uniform1f(u.u_targetHeight, targetHeight);
    gl.uniform1i(u.u_flip, flip ? 1 : 0);
    gl.uniform1f(u.u_split, s.splitX);
    gl.uniform3f(u.u_background, ...this.background);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
