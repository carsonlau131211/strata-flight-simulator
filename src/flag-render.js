import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const qualityScale = { high: 1, medium: .8, low: .62 };
const observable = (key, value) => {
  const el = typeof document !== 'undefined' && document.getElementById('sim');
  if (el) el.dataset[key] = String(value);
};

// The addon RoomEnvironment's capture/disposal contract, with its enclosed room
// replaced by a very small outdoor set. Linear radiance; never a visible sky.
class OutdoorRoomEnvironment extends RoomEnvironment {
  constructor() {
    super();
    super.dispose();
    this.clear();
    this.name = 'STRATA outdoor reflection room';
    const sky = new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 ray;
        void main(){vec3 d=normalize(ray);float h=max(d.y,0.);
        vec3 c=mix(vec3(.52,.62,.65),vec3(.10,.27,.48),pow(h,.55));
        c=mix(vec3(.10,.14,.12),c,smoothstep(-.18,.03,d.y));
        float sun=pow(max(dot(d,normalize(vec3(-.38,.78,-.50))),0.),220.);
        c+=vec3(1.0,.86,.64)*sun*1.8;gl_FragColor=vec4(c,1.);}`
    });
    this.add(new T.Mesh(new T.SphereGeometry(70, 24, 12), sky));
    const ground = new T.Mesh(new T.PlaneGeometry(130, 130), new T.MeshBasicMaterial({ color: '#536156', toneMapped: false }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -5; this.add(ground);
    const geometry = new T.BoxGeometry(1, 1, 1);
    const material = new T.MeshBasicMaterial({ color: '#65777d', toneMapped: false });
    for (let i = 0; i < 6; i++) {
      const mesh = new T.Mesh(geometry, material), a = i * Math.PI / 3;
      mesh.position.set(Math.sin(a) * 32, -3, Math.cos(a) * 32);
      mesh.scale.set(7 + i % 3, 3 + i % 2, 6); this.add(mesh);
    }
  }
}

export class FlagRenderer {
  constructor(r, scene, camera) {
    this.renderer = r; this.scene = scene; this.camera = camera;
    this.quality = 'high'; this.composer = null; this.bloomPass = null;
    this.width = 1; this.height = 1; this.dpr = 1; this.disposed = false;
    this.bloomFailed = false; this.environmentTarget = null;
    this.previousEnvironment = scene.environment;
    this.previousEnvironmentIntensity = scene.environmentIntensity;
    this.nightUniform = null;
    scene.traverse(o => { if (o.material?.uniforms?.night) this.nightUniform = o.material.uniforms.night; });
    // Generate once per renderer lifetime, not at resize/quality/weather changes.
    let pmrem, room;
    try {
      room = new OutdoorRoomEnvironment(); pmrem = new T.PMREMGenerator(r);
      this.environmentTarget = pmrem.fromScene(room, .045, .1, 120);
      scene.environment = this.environmentTarget.texture;
      observable('environment', 'pmrem');
    } catch (error) {
      this.environmentError = String(error); observable('environment', 'fallback');
    } finally { room?.dispose(); pmrem?.dispose(); }
    this.setQuality('high');
  }

  setQuality(q) {
    if (this.disposed || !['auto', 'high', 'medium', 'low'].includes(q)) return false;
    this.quality = q === 'auto' ? 'high' : q;
    if (this.quality !== 'high') this._disposeComposer();
    else if (!this.composer && !this.bloomFailed) {
      let composer;
      try {
        // EffectComposer targets are linear HDR. OutputPass alone applies the
        // host renderer's existing ACES and sRGB settings; no extra gamma pass.
        composer = new EffectComposer(this.renderer);
        composer.addPass(new RenderPass(this.scene, this.camera));
        const bloom = new UnrealBloomPass(new T.Vector2(1, 1), .18, .22, 2.2);
        bloom.highPassUniforms.smoothWidth.value = .15;
        composer.addPass(bloom); composer.addPass(new OutputPass());
        this.composer = composer; this.bloomPass = bloom;
      } catch (error) {
        if (composer) { for (const pass of composer.passes) pass.dispose?.(); composer.dispose(); }
        this.bloomFailed = true; this.bloomError = String(error);
      }
    }
    this.resize(this.width, this.height, this.dpr);
    this._environmentIntensity(); this._publish(); return true;
  }

  resize(w, h, dpr = 1) {
    if (this.disposed) return;
    this.width = Math.max(1, Number.isFinite(w) ? w : 1);
    this.height = Math.max(1, Number.isFinite(h) ? h : 1);
    this.dpr = Math.max(.5, Math.min(2, Number.isFinite(dpr) ? dpr : 1));
    this.renderScale = qualityScale[this.quality];
    this.pixelRatio = this.dpr * this.renderScale;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    // Keep CSS viewport constant even when drawing-buffer resolution is cheap.
    if (this.renderer.domElement?.style) {
      this.renderer.domElement.style.width = `${this.width}px`;
      this.renderer.domElement.style.height = `${this.height}px`;
    }
    if (this.composer) {
      this.composer.setPixelRatio(this.pixelRatio);
      this.composer.setSize(this.width, this.height);
    }
    this._publish();
  }

  _environmentIntensity() {
    if (this.environmentTarget && this.scene.environment === this.environmentTarget.texture) {
      const night = T.MathUtils.clamp(this.nightUniform?.value || 0, 0, 1);
      this.scene.environmentIntensity = ({ high: .36, medium: .29, low: .22 }[this.quality]) * (1 - .82 * night);
    }
  }

  _publish() {
    observable('bloom', this.composer && this.quality === 'high' ? 'on' : 'off');
    observable('renderQuality', this.quality);
    observable('quality', this.quality);
    observable('renderScale', this.renderScale);
    observable('renderDpr', this.pixelRatio);
  }

  render() {
    if (this.disposed) return;
    this._environmentIntensity();
    if (this.composer) {
      try { this.composer.render(); return; }
      catch (error) {
        this.bloomError = String(error); this.bloomFailed = true;
        this._disposeComposer(); this._publish(); this.renderer.setRenderTarget(null);
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  _disposeComposer() {
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose?.();
      this.composer.dispose(); this.composer = null; this.bloomPass = null;
    }
  }

  dispose() {
    if (this.disposed) return;
    this._disposeComposer();
    if (this.environmentTarget && this.scene.environment === this.environmentTarget.texture) {
      this.scene.environment = this.previousEnvironment;
      this.scene.environmentIntensity = this.previousEnvironmentIntensity;
    }
    this.environmentTarget?.dispose(); this.environmentTarget = null;
    this.disposed = true; observable('bloom', 'off');
  }
}
