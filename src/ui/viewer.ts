import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Workshop, LightingPlan, Lamp } from '../types';
import { buildScene } from '../core/geometry';

export class WorkshopViewer {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  group = new THREE.Group();
  raf = 0;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, failIfMajorPerformanceCaveat: false });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x10151d);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
    this.camera.position.set(7, 5, 9);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1.6, 0);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.65));
    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(6, 10, 4);
    this.scene.add(dir);
    this.scene.add(this.group);
    const grid = new THREE.GridHelper(20, 40, 0x2a3646, 0x1c2632);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    this.scene.add(grid);
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    this.loop();
  }

  resize() {
    const el = this.canvas.parentElement!;
    const w = el.clientWidth, h = el.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.renderer.dispose();
  }

  private clearGroup() {
    while (this.group.children.length) {
      const c = this.group.children.pop()!;
      c.traverse((o) => {
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      });
    }
  }

  render(workshop: Workshop, plan: LightingPlan, lamps: Map<string, Lamp>) {
    this.clearGroup();
    const { roomW, roomD, roomH } = workshop;

    // 房间地面与墙
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(roomW, roomD),
      new THREE.MeshStandardMaterial({ color: 0x24303f, roughness: 0.9 })
    );
    floor.rotation.x = -Math.PI / 2;
    this.group.add(floor);
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x8fa3b8, roughness: 0.7,
      transparent: true, opacity: 0.16, side: THREE.DoubleSide
    });
    const wallGeo = new THREE.PlaneGeometry(roomW, roomH);
    const w1 = new THREE.Mesh(wallGeo, wallMat);
    w1.position.set(0, roomH / 2, -roomD / 2);
    const w2 = w1.clone(); w2.position.z = roomD / 2;
    const wallGeo2 = new THREE.PlaneGeometry(roomD, roomH);
    const w3 = new THREE.Mesh(wallGeo2, wallMat);
    w3.rotation.y = Math.PI / 2; w3.position.set(-roomW / 2, roomH / 2, 0);
    const w4 = w3.clone(); w4.position.x = roomW / 2;
    this.group.add(w1, w2, w3, w4);

    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(roomW, roomH, roomD)),
      new THREE.LineBasicMaterial({ color: 0x4a5d72 })
    );
    frame.position.y = roomH / 2;
    this.group.add(frame);

    const scene = buildScene(workshop, plan, lamps);

    // 栽培架
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x5c6b7d, metalness: 0.6, roughness: 0.4 });
    const filmMat = new THREE.MeshStandardMaterial({
      color: 0xdfe9f2, metalness: 0.9, roughness: 0.15,
      transparent: true, opacity: 0.28, side: THREE.DoubleSide
    });
    const trayMat = new THREE.MeshStandardMaterial({ color: 0x2f6b45, roughness: 0.8 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4caf5a, roughness: 0.7 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff2cc, emissive: 0xffd988, emissiveIntensity: 1.4
    });

    for (const tier of scene.tiers) {
      const rack = tier.rack;
      // 立柱（每架只画一次的简化：在第 0 层画）
      if (tier.tierIndex === 0) {
        const postH = rack.baseHeight + rack.tiers * rack.tierPitch;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, postH, 0.04), steelMat);
          post.position.set(rack.x + sx * rack.width / 2, postH / 2, rack.z + sz * rack.depth / 2);
          this.group.add(post);
        }
      }
      // 栽培槽
      const tray = new THREE.Mesh(new THREE.BoxGeometry(rack.width, 0.03, rack.depth), trayMat);
      tray.position.set(rack.x, tier.canopyY - 0.18, rack.z);
      this.group.add(tray);
      // 冠层（实例化小球代表植株）
      const n = tier.plantX.length;
      const plantGeo = new THREE.SphereGeometry(0.035, 6, 5);
      const inst = new THREE.InstancedMesh(plantGeo, leafMat, n);
      const m = new THREE.Matrix4();
      for (let p = 0; p < n; p++) {
        m.setPosition(tier.plantX[p], tier.canopyY + 0.01, tier.plantZ[p]);
        inst.setMatrixAt(p, m);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      // 灯条
      for (const bar of tier.bars) {
        const lampMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.035, 0.02, bar.length), lampMat
        );
        lampMesh.position.set(bar.x, bar.y, bar.z);
        this.group.add(lampMesh);
      }
      // 反光膜（架侧两面）
      if (rack.film && tier.tierIndex === 0) {
        const filmH = rack.tiers * rack.tierPitch;
        for (const sx of [-1, 1]) {
          const f = new THREE.Mesh(new THREE.PlaneGeometry(rack.depth, filmH), filmMat);
          f.rotation.y = Math.PI / 2;
          f.position.set(rack.x + sx * rack.width / 2, rack.baseHeight + filmH / 2, rack.z);
          this.group.add(f);
        }
      }
    }
  }
}
