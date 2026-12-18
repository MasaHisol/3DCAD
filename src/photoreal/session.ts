// 写真調レンダリング: path tracing (three-gpu-pathtracer, MIT) of the current view in its own
// WebGL2 canvas over the viewport, with progressive refinement, an optional denoise pass and
// high-resolution export. The viewport scene is not modified.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { DenoiseMaterial, WebGLPathTracer } from "three-gpu-pathtracer";
import type { Viewport } from "../viewer/viewport";
import { ENV_BACKGROUND, makeEnvironment, makeMaterial, type EnvPreset, type MaterialPreset } from "./presets";

export interface RenderBody {
  name: string;
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  color: string;
  preset: MaterialPreset;
}

/** WebGL2 is required by the path tracer. */
export function webgl2Available(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

export class PhotorealSession {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly tracer: WebGLPathTracer;
  readonly scene = new THREE.Scene();
  camera: THREE.Camera;
  env: EnvPreset = "studio";
  /** Samples per pixel to stop at. */
  targetSamples = 64;
  denoise = true;
  onProgress: ((samples: number) => void) | null = null;
  private meshes: THREE.Mesh[] = [];
  private ground: THREE.Mesh | null = null;
  private envTex: THREE.DataTexture | null = null;
  private raf = 0;
  private running = false;
  private denoiseQuad = new FullScreenQuad(new DenoiseMaterial());

  constructor(
    private vp: Viewport,
    readonly bodies: RenderBody[],
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "photoreal-canvas";
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:30;cursor:default";
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, preserveDrawingBuffer: true });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    vp.el.appendChild(this.canvas);
    this.camera = vp.camera.clone();
    this.tracer = new WebGLPathTracer(this.renderer);
    this.tracer.tiles.set(2, 2);
    this.tracer.minSamples = 1;
    this.tracer.renderDelay = 0;
    this.tracer.fadeDuration = 0;
    this.tracer.bounces = 6;
    this.tracer.filterGlossyFactor = 0.5;
    this.tracer.renderToCanvasCallback = (target, renderer, quad) => {
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      if (this.denoise && this.tracer.samples >= 2) {
        const m = this.denoiseQuad.material as DenoiseMaterial;
        m.map = target.texture;
        this.denoiseQuad.render(renderer);
      } else quad.render(renderer);
      renderer.autoClear = auto;
    };
    for (const b of bodies) {
      const mesh = new THREE.Mesh(b.geometry, makeMaterial(b.preset, b.color));
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(b.matrix);
      this.meshes.push(mesh);
      this.scene.add(mesh);
    }
    this.scene.updateMatrixWorld(true);
    this.addGround();
    this.setEnvironment(this.env, false);
    this.resize();
    this.tracer.setScene(this.scene, this.camera);
  }

  private addGround() {
    const box = new THREE.Box3();
    for (const m of this.meshes) box.expandByObject(m);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3()).length() || 100;
    const c = box.getCenter(new THREE.Vector3());
    const g = new THREE.Mesh(new THREE.PlaneGeometry(size * 20, size * 20), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 }));
    g.rotation.x = -Math.PI / 2;
    g.position.set(c.x, box.min.y - size * 0.001, c.z);
    g.updateMatrixWorld(true);
    this.ground = g;
    this.scene.add(g);
  }

  setEnvironment(p: EnvPreset, update = true) {
    this.env = p;
    this.envTex?.dispose();
    this.envTex = makeEnvironment(p);
    this.scene.environment = this.envTex;
    this.scene.background = new THREE.Color(ENV_BACKGROUND[p]);
    if (this.ground) (this.ground.material as THREE.MeshPhysicalMaterial).color.set(p === "softbox" ? 0x333438 : p === "outdoor" ? 0x9a9384 : 0xf2f2f2);
    if (update) {
      this.tracer.updateEnvironment();
      this.tracer.updateMaterials();
    }
  }

  /** Changes the material preset of a body. */
  setPreset(i: number, p: MaterialPreset) {
    const b = this.bodies[i], m = this.meshes[i];
    if (!b || !m) return;
    b.preset = p;
    (m.material as THREE.Material).dispose();
    m.material = makeMaterial(p, b.color);
    this.tracer.updateMaterials();
  }

  resize(w = this.vp.el.clientWidth, h = this.vp.el.clientHeight) {
    this.renderer.setSize(Math.max(1, w), Math.max(1, h), false);
    const cam = this.camera;
    if (cam instanceof THREE.PerspectiveCamera) cam.aspect = w / h;
    else if (cam instanceof THREE.OrthographicCamera) {
      const hh = (cam.top - cam.bottom) / 2, cx = (cam.left + cam.right) / 2;
      cam.left = cx - hh * (w / h);
      cam.right = cx + hh * (w / h);
    }
    (cam as THREE.PerspectiveCamera).updateProjectionMatrix();
    this.tracer.updateCamera();
  }

  get samples() {
    return Math.floor(this.tracer.samples);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      if (this.tracer.samples < this.targetSamples) {
        this.tracer.renderSample();
        this.onProgress?.(this.samples);
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  restart() {
    this.tracer.reset();
    this.start();
  }

  /**
   * Renders at width × height (e.g. 3840 × 2160) until `samples` and returns a PNG data URL.
   * The on-screen render restarts afterwards.
   */
  async renderImage(width: number, height: number, samples = this.targetSamples, onProgress?: (s: number) => void): Promise<string> {
    this.stop();
    const pr = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.resize(width, height);
    this.tracer.reset();
    while (this.tracer.samples < samples) {
      this.tracer.renderSample();
      onProgress?.(this.samples);
      // yield so the page stays responsive (tiles render one per call)
      await new Promise((r) => setTimeout(r, 0));
    }
    const url = this.canvas.toDataURL("image/png");
    this.renderer.setPixelRatio(pr);
    this.resize();
    this.restart();
    return url;
  }

  dispose() {
    this.stop();
    this.tracer.dispose();
    for (const m of this.meshes) (m.material as THREE.Material).dispose();
    if (this.ground) (this.ground.geometry.dispose(), (this.ground.material as THREE.Material).dispose());
    this.envTex?.dispose();
    this.denoiseQuad.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
