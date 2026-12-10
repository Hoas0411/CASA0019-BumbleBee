import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { applyViewportToThreeCamera } from "./viewport.js";

const MODEL_URL = "./models/qeop_lowpoly_block.glb";

const DEFAULT_CAM_POS = new THREE.Vector3(0, 3.2, 6.0);
const DEFAULT_TARGET = new THREE.Vector3(0, 0.3, 0);

export class StageAdapter {
  constructor(hostEl) {
    this.hostEl = hostEl || document.getElementById("ar-canvas-host");
    this.externalMounted = false;
    this.latestViewport = null;

    this._initScene();
  }

  // Allows your teammate's final WebAR Three.js code to take over #ar-canvas-host cleanly
  handOffToTeammate() {
    this.externalMounted = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    if (this.controls) this.controls.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    return this.hostEl;
  }

  resetView() {
    if (!this.camera || !this.controls) return;
    this.camera.position.copy(DEFAULT_CAM_POS);
    this.controls.target.copy(DEFAULT_TARGET);
    this.controls.update();
  }

  _initScene() {
    const w = window.innerWidth;
    const h = window.innerHeight;

    // Clear any leftover <canvas> tags so only one WebGL canvas mounts
    this.hostEl.innerHTML = "";

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#4e695c");

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 500);
    this.camera.position.copy(DEFAULT_CAM_POS);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.touchAction = "none";
    this.hostEl.appendChild(this.renderer.domElement);

    // Orbit, Pan, and Zoom controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(DEFAULT_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = false; // Pans horizontally across the park ground plane
    this.controls.panSpeed = 1.0;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.04; // Keeps camera above ground
    this.controls.update();

    // Even lighting for any PBR / untextured .glb
    this.scene.add(new THREE.HemisphereLight(0xf6f9f4, 0x2a3b32, 1.2));
    const sun = new THREE.DirectionalLight(0xfff5dc, 1.5);
    sun.position.set(6, 10, 5);
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xcfe5d8, 0.6);
    fill.position.set(-5, 4, -6);
    this.scene.add(fill);

    // Subtle ground reference grid
    const grid = new THREE.GridHelper(12, 24, 0x2e453a, 0x3b5448);
    this.scene.add(grid);

    // Load the .glb model
    this._loadModel(MODEL_URL);

    // Press "R" anywhere (when not typing) to reset camera pan/zoom
    window.addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() === "r" && e.target.tagName !== "INPUT") {
        this.resetView();
      }
    });

    window.addEventListener("resize", () => {
      if (this.externalMounted) return;
      const nw = window.innerWidth;
      const nh = window.innerHeight;
      this.camera.aspect = nw / nh;
      this.renderer.setSize(nw, nh);
      if (this.latestViewport) applyViewportToThreeCamera(this.camera, this.latestViewport);
      else this.camera.updateProjectionMatrix();
    });

    window.addEventListener("pollinator:viewport", (e) => {
      this.latestViewport = e.detail;
      if (!this.externalMounted) applyViewportToThreeCamera(this.camera, e.detail);
    });

    const animate = () => {
      if (this.externalMounted) return;
      this.rafId = requestAnimationFrame(animate);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  _loadModel(url) {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;

        // Auto-center and normalize scale so any .glb (mm, m, or km) fits cleanly on screen
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 4.2 / maxDim;

        model.scale.setScalar(scale);
        model.position.set(
          -center.x * scale,
          -box.min.y * scale, // Sits flush on y = 0 ground grid
          -center.z * scale
        );

        this.scene.add(model);
        console.log("[Stage] Loaded 3D model:", url);
      },
      undefined,
      (err) => {
        console.warn(`[Stage] Could not load ${url}, showing fallback box:`, err);
        const fallback = new THREE.Mesh(
          new THREE.BoxGeometry(1.4, 1.4, 1.4),
          new THREE.MeshStandardMaterial({ color: 0xf5bc1a, roughness: 0.45 })
        );
        fallback.position.y = 0.7;
        this.scene.add(fallback);
      }
    );
  }
}