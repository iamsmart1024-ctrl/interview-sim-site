// 1인칭 면접장 3D 장면 (Three.js). 외부 3D 모델 없이 절차적으로 만든다.
// 좌표: x 좌(-)우(+), y 위, z 앞(+: 문 쪽) 뒤(-: 면접관 쪽). 바닥 y=0.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const ROOM = { w: 8, d: 9, h: 3.0, front: 4.5, back: -4.5 };
const DOOR = { x: 1.9, w: 1.0, h: 2.15 };
const DESK_Z = -2.55;
const PANEL_Z = -3.05;
const SEATS = { 1: 0, 2: -1.2, 3: 1.2 }; // 면접관 1=가운데, 2=왼쪽, 3=오른쪽
const STUDENT_CHAIR = new THREE.Vector3(0, 0, 0.75);

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a, b, t) => a + (b - a) * t;

// ───────── 캔버스 텍스처 ─────────
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

function woodFloor() {
  return canvasTex(1024, 1024, (g, w, h) => {
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      let x = -Math.random() * 300;
      while (x < w) {
        const len = 260 + Math.random() * 260;
        const base = 120 + Math.random() * 30;
        g.fillStyle = `rgb(${base + 40},${base},${base - 45})`;
        g.fillRect(x, r * (h / rows), len, h / rows);
        for (let k = 0; k < 18; k++) {
          g.strokeStyle = `rgba(60,35,15,${0.05 + Math.random() * 0.08})`;
          g.beginPath();
          const yy = r * (h / rows) + Math.random() * (h / rows);
          g.moveTo(x, yy); g.bezierCurveTo(x + len / 3, yy + 4, x + len / 1.5, yy - 4, x + len, yy);
          g.stroke();
        }
        g.fillStyle = 'rgba(30,18,8,.55)';
        g.fillRect(x, r * (h / rows), 2, h / rows);
        x += len;
      }
      g.fillStyle = 'rgba(30,18,8,.6)';
      g.fillRect(0, r * (h / rows), w, 2);
    }
  }, [3, 3]);
}

function wallTex(color) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 8;
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
  }, [4, 2]);
}

function textTex(lines, { w = 1024, h = 256, bg = '#173a6b', fg = '#fff', font = 64, sub = 34 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    const fam = '"Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR",sans-serif';
    if (lines.length === 1) { g.font = `800 ${font}px ${fam}`; g.fillText(lines[0], w / 2, h / 2); }
    else {
      g.font = `600 ${sub}px ${fam}`; g.fillText(lines[0], w / 2, h * 0.3);
      g.font = `800 ${font}px ${fam}`; g.fillText(lines[1], w / 2, h * 0.64);
    }
  });
}

// ───────── 재질 ─────────
const M = {
  std: (color, rough = 0.7, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }),
};

function box(w, h, d, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  parent && parent.add(m);
  return m;
}

// ───────── 사람(면접관) ─────────
function makePerson(opt) {
  const g = new THREE.Group();
  const skin = M.std(opt.skin, 0.55);
  const suit = M.std(opt.suit, 0.75);
  const shirt = M.std(opt.shirt || '#f4f4f2', 0.6);
  const hairM = M.std(opt.hair, 0.85);
  const dark = M.std('#1a1414', 0.4);

  // 의자(사무용)
  const chairM = M.std('#22252b', 0.6, 0.1);
  box(0.52, 0.08, 0.5, chairM, 0, 0.48, 0.02, g);
  const back = box(0.5, 0.7, 0.07, chairM, 0, 0.9, 0.28, g);
  back.rotation.x = -0.08;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42), M.std('#777', 0.3, 0.8));
  pole.position.set(0, 0.24, 0.02); g.add(pole);

  const body = new THREE.Group(); // 상체 (숨쉬기·기울기)
  body.position.set(0, 0.55, 0.05);
  g.add(body);
  // 허벅지
  for (const sx of [-0.11, 0.11]) {
    const th = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.36, 4, 10), suit);
    th.rotation.x = Math.PI / 2; th.position.set(sx, -0.02, -0.2); th.castShadow = true; body.add(th);
  }
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.34, 6, 16), suit);
  torso.scale.set(1.3, 1, 0.72); torso.position.y = 0.36; torso.castShadow = true;
  body.add(torso);
  // 셔츠 V + 넥타이
  const vee = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 3), shirt);
  vee.rotation.set(Math.PI, 0, 0); vee.position.set(0, 0.55, -0.115); vee.scale.z = 0.3; body.add(vee);
  if (opt.tie) {
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.01), M.std(opt.tie, 0.5));
    tie.position.set(0, 0.47, -0.128); body.add(tie);
  }
  // 팔: 위팔 → 아래팔(책상 위)
  for (const s of [-1, 1]) {
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.24, 4, 10), suit);
    up.position.set(s * 0.25, 0.42, -0.08); up.rotation.set(0.5, 0, s * 0.12); up.castShadow = true; body.add(up);
    const fo = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.26, 4, 10), suit);
    fo.position.set(s * 0.19, 0.24, -0.36); fo.rotation.set(Math.PI / 2, 0, s * -0.55); fo.castShadow = true; body.add(fo);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), skin);
    hand.scale.set(1, 0.6, 1.3); hand.position.set(s * 0.08, 0.22, -0.5); body.add(hand);
  }
  // 목·머리
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 12), skin);
  neck.position.y = 0.6; body.add(neck);
  const head = new THREE.Group();
  head.position.set(0, 0.74, 0);
  body.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 24, 20), skin);
  skull.scale.set(0.95, 1.2, 1.05); skull.castShadow = true; head.add(skull);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), skin);
    ear.scale.set(0.5, 1, 0.8); ear.position.set(s * 0.1, 0, 0.005); head.add(ear);
  }
  const eyes = [];
  for (const s of [-1, 1]) {
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), M.std('#f4f1ea', 0.3));
    white.scale.set(1.3, 0.8, 0.5); white.position.set(s * 0.036, 0.022, -0.096); head.add(white);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 8), dark);
    pupil.position.set(s * 0.036, 0.022, -0.103); head.add(pupil);
    eyes.push(white, pupil);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.007, 0.01), hairM);
    brow.position.set(s * 0.036, 0.05, -0.1); brow.rotation.z = s * -0.08; head.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.04, 8), skin);
  nose.rotation.x = -Math.PI / 2 + 0.3; nose.position.set(0, -0.005, -0.118); head.add(nose);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.008, 0.01), M.std('#5a2a2a', 0.5));
  mouth.position.set(0, -0.052, -0.103); head.add(mouth);
  // 머리카락
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.112, 24, 16, 0, Math.PI * 2, 0, Math.PI * (opt.hairStyle === 'bald' ? 0.28 : 0.52)), hairM);
  cap.scale.set(0.98, 1.2, 1.08); cap.position.y = 0.012; cap.rotation.x = 0.25; head.add(cap);
  if (opt.hairStyle === 'bob') {
    const side = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.125, 0.16, 24, 1, true, Math.PI * 0.15, Math.PI * 1.7), hairM);
    side.position.set(0, -0.03, 0.01); side.rotation.y = Math.PI; head.add(side);
  }
  if (opt.glasses) {
    const gm = M.std('#222', 0.3, 0.6);
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.003, 6, 20), gm);
      ring.position.set(s * 0.037, 0.02, -0.112); head.add(ring);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.003, 0.003), gm);
    bridge.position.set(0, 0.024, -0.113); head.add(bridge);
  }
  g.userData = { body, torso, head, mouth, eyes, speaking: 0, level: 0, blinkT: 2 + Math.random() * 3,
    lookDown: 0, lookDownTarget: 0, nextGlance: 3 + Math.random() * 4, phase: Math.random() * 10 };
  return g;
}

// ───────── 장면 ─────────
export class InterviewScene {
  constructor(container, { university = '', department = '' } = {}) {
    this.container = container;
    this.university = university;
    this.department = department;
    this.tasks = [];
    this.people = {};
    this.speaker = null;
    this.studentTalking = false;
    this.camState = { pos: new THREE.Vector3(DOOR.x, 1.62, 8.2), look: new THREE.Vector3(DOOR.x, 1.5, 0), bob: 0, walking: false, seated: false };
  }

  init() {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.setSize(this.container.clientWidth, this.container.clientHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(r.domElement);

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color('#202631');
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.45;

    this.camera = new THREE.PerspectiveCamera(52, this.container.clientWidth / this.container.clientHeight, 0.05, 60);
    this.camera.position.copy(this.camState.pos);
    this.camera.lookAt(this.camState.look);

    this._buildRoom();
    this._buildHallway();
    this._buildFurniture();
    this._buildPeople();
    this._buildLights();

    this.clock = new THREE.Clock();
    this._onResize = () => {
      const w = this.container.clientWidth, h = this.container.clientHeight;
      this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); r.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);
    r.setAnimationLoop(() => this._frame());
  }

  _buildRoom() {
    const s = this.scene;
    const wall = M.std('#e9e4da', 0.92, 0, { map: wallTex('#e9e4da') });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.std('#ffffff', 0.55, 0, { map: woodFloor() }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; s.add(floor);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.std('#f2f1ee', 0.95));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = ROOM.h; s.add(ceil);
    // 천장 조명 패널
    const lightPanel = M.std('#ffffff', 0.4, 0, { emissive: '#fff8ea', emissiveIntensity: 1.6 });
    for (const x of [-2, 2]) for (const z of [-2.8, 0, 2.8]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.55), lightPanel);
      p.rotation.x = Math.PI / 2; p.position.set(x, ROOM.h - 0.01, z); s.add(p);
    }
    // 벽: 뒤, 좌, 우
    const back = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.h), wall);
    back.position.set(0, ROOM.h / 2, ROOM.back); back.receiveShadow = true; s.add(back);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.d, ROOM.h), wall);
    left.rotation.y = Math.PI / 2; left.position.set(-ROOM.w / 2, ROOM.h / 2, 0); left.receiveShadow = true; s.add(left);
    const right = left.clone(); right.rotation.y = -Math.PI / 2; right.position.x = ROOM.w / 2; s.add(right);
    // 앞벽(문 구멍)
    const fw = M.std('#e9e4da', 0.92, 0, { map: wallTex('#e9e4da'), side: THREE.DoubleSide });
    const lw = DOOR.x - DOOR.w / 2 + ROOM.w / 2;
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(lw, ROOM.h), fw);
    fl.position.set(-ROOM.w / 2 + lw / 2, ROOM.h / 2, ROOM.front); fl.rotation.y = Math.PI; s.add(fl);
    const rw = ROOM.w / 2 - (DOOR.x + DOOR.w / 2);
    const fr = new THREE.Mesh(new THREE.PlaneGeometry(rw, ROOM.h), fw);
    fr.position.set(ROOM.w / 2 - rw / 2, ROOM.h / 2, ROOM.front); fr.rotation.y = Math.PI; s.add(fr);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(DOOR.w, ROOM.h - DOOR.h), fw);
    top.position.set(DOOR.x, DOOR.h + (ROOM.h - DOOR.h) / 2, ROOM.front); top.rotation.y = Math.PI; s.add(top);
    // 걸레받이 + 웨인스코팅
    const trim = M.std('#8a6a4a', 0.6);
    box(ROOM.w, 0.1, 0.02, trim, 0, 0.05, ROOM.back + 0.01, s);
    box(0.02, 0.1, ROOM.d, trim, -ROOM.w / 2 + 0.01, 0.05, 0, s);
    box(0.02, 0.1, ROOM.d, trim, ROOM.w / 2 - 0.01, 0.05, 0, s);
    const panelM = M.std('#d8d0c2', 0.8);
    box(ROOM.w, 0.9, 0.015, panelM, 0, 0.45, ROOM.back + 0.008, s);
    box(ROOM.w, 0.04, 0.03, trim, 0, 0.92, ROOM.back + 0.02, s);
    // 현수막
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.62),
      new THREE.MeshStandardMaterial({ map: textTex(['2027학년도 수시모집 학생부종합전형', `${this.university} 면접고사장`], { w: 1600, h: 280, font: 92, sub: 46 }), roughness: 0.8 }));
    banner.position.set(0, 2.32, ROOM.back + 0.02); s.add(banner);
    // 시계
    const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 40), M.std('#fafafa', 0.4));
    clock.rotation.x = Math.PI / 2; clock.position.set(2.9, 2.3, ROOM.back + 0.03); s.add(clock);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.015, 8, 40), M.std('#333', 0.4, 0.5));
    rim.position.set(2.9, 2.3, ROOM.back + 0.05); s.add(rim);
    this.clockHands = [];
    for (const [len, w] of [[0.1, 0.012], [0.14, 0.007]]) {
      const pivot = new THREE.Group(); pivot.position.set(2.9, 2.3, ROOM.back + 0.06);
      const hnd = new THREE.Mesh(new THREE.BoxGeometry(w, len, 0.004), M.std('#111', 0.5));
      hnd.position.y = len / 2; pivot.add(hnd); s.add(pivot); this.clockHands.push(pivot);
    }
    // 왼쪽 창문(밝은 빛) + 블라인드
    const win = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.5), M.std('#ffffff', 1, 0, { emissive: '#dff0ff', emissiveIntensity: 1.5 }));
    win.rotation.y = Math.PI / 2; win.position.set(-ROOM.w / 2 + 0.02, 1.75, -0.8); s.add(win);
    const frameM = M.std('#d9d9d9', 0.4, 0.3);
    for (let i = 0; i < 18; i++) box(0.02, 0.025, 3.2, M.std('#f3f3f0', 0.6), -ROOM.w / 2 + 0.05, 2.45 - i * 0.04, -0.8, s).castShadow = false;
    box(0.06, 1.6, 0.06, frameM, -ROOM.w / 2 + 0.04, 1.75, -0.8, s);
    box(0.06, 0.06, 3.3, frameM, -ROOM.w / 2 + 0.04, 0.98, -0.8, s);
    // 화분
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.4, 20), M.std('#efece6', 0.6));
    pot.position.set(-3.3, 0.2, ROOM.back + 0.6); pot.castShadow = true; s.add(pot);
    const leafM = M.std('#3f7a45', 0.7);
    for (let i = 0; i < 14; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), leafM);
      leaf.scale.set(0.5, 1.4, 0.25);
      const a = (i / 14) * Math.PI * 2;
      leaf.position.set(-3.3 + Math.cos(a) * 0.12, 0.6 + Math.random() * 0.5, ROOM.back + 0.6 + Math.sin(a) * 0.12);
      leaf.rotation.set(Math.sin(a) * 0.5, a, Math.cos(a) * 0.5); leaf.castShadow = true; s.add(leaf);
    }
  }

  _buildHallway() {
    const s = this.scene;
    const hallFloor = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5), M.std('#9aa1a8', 0.35, 0.05));
    hallFloor.rotation.x = -Math.PI / 2; hallFloor.position.set(DOOR.x, 0, ROOM.front + 2.5); hallFloor.receiveShadow = true; s.add(hallFloor);
    const hw = M.std('#d9dde2', 0.9, 0, { side: THREE.DoubleSide });
    for (const sx of [-1.6, 1.6]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(5, ROOM.h), hw);
      w.rotation.y = Math.PI / 2; w.position.set(DOOR.x + sx, ROOM.h / 2, ROOM.front + 2.5); s.add(w);
    }
    const hc = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 5), M.std('#eeeeee', 0.9));
    hc.rotation.x = Math.PI / 2; hc.position.set(DOOR.x, ROOM.h, ROOM.front + 2.5); s.add(hc);
    const hl = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 2.2), M.std('#fff', 0.5, 0, { emissive: '#ffffff', emissiveIntensity: 1.2 }));
    hl.rotation.x = Math.PI / 2; hl.position.set(DOOR.x, ROOM.h - 0.01, ROOM.front + 2.6); s.add(hl);
    const hallLight = new THREE.PointLight('#fff6e8', 6, 7, 1.6);
    hallLight.position.set(DOOR.x, 2.6, ROOM.front + 2.2); s.add(hallLight);
    // 문틀 + 문(경첩 피벗)
    const frameM = M.std('#5b4330', 0.55);
    box(0.08, DOOR.h + 0.08, 0.16, frameM, DOOR.x - DOOR.w / 2 - 0.04, (DOOR.h + 0.08) / 2, ROOM.front, s);
    box(0.08, DOOR.h + 0.08, 0.16, frameM, DOOR.x + DOOR.w / 2 + 0.04, (DOOR.h + 0.08) / 2, ROOM.front, s);
    box(DOOR.w + 0.16, 0.08, 0.16, frameM, DOOR.x, DOOR.h + 0.04, ROOM.front, s);
    this.doorPivot = new THREE.Group();
    this.doorPivot.position.set(DOOR.x - DOOR.w / 2, 0, ROOM.front);
    s.add(this.doorPivot);
    const doorM = M.std('#7a5536', 0.5, 0, { map: canvasTex(256, 512, (g, w, h) => {
      const grd = g.createLinearGradient(0, 0, w, 0); grd.addColorStop(0, '#80593a'); grd.addColorStop(1, '#6d4a2e');
      g.fillStyle = grd; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(40,22,10,${Math.random() * 0.12})`; g.beginPath(); const x = Math.random() * w; g.moveTo(x, 0); g.lineTo(x + Math.random() * 6 - 3, h); g.stroke(); }
      g.strokeStyle = 'rgba(30,18,8,.4)'; g.lineWidth = 4; g.strokeRect(28, 230, w - 56, h - 260);
    }) });
    const door = box(DOOR.w, DOOR.h, 0.05, doorM, DOOR.w / 2, DOOR.h / 2, 0, this.doorPivot);
    door.castShadow = true;
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.5), new THREE.MeshPhysicalMaterial({ color: '#cfe3ef', roughness: 0.15, transmission: 0.6, transparent: true, opacity: 0.55 }));
    glass.position.set(DOOR.w / 2, 1.55, 0.027); this.doorPivot.add(glass);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.14), new THREE.MeshStandardMaterial({ map: textTex(['면접실'], { w: 512, h: 170, bg: '#f4efe4', fg: '#2a1d10', font: 96 }) }));
    sign.position.set(DOOR.w / 2, 1.18, 0.028); this.doorPivot.add(sign);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), M.std('#c9a25a', 0.25, 0.9));
    knob.position.set(DOOR.w - 0.1, 1.0, 0.06); this.doorPivot.add(knob);
    // 복도 벽 안내문
    const notice = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.4), new THREE.MeshStandardMaterial({ map: textTex(['면접 진행 중', '정숙'], { w: 600, h: 400, bg: '#ffffff', fg: '#9b1c1c', font: 110, sub: 60 }) }));
    notice.position.set(DOOR.x + 0.95, 1.55, ROOM.front + 0.09); s.add(notice);
  }

  _buildFurniture() {
    const s = this.scene;
    // 면접관 책상 (테이블보)
    const cloth = M.std('#1f3557', 0.85);
    const desk = box(3.9, 0.74, 0.85, cloth, 0, 0.37, DESK_Z, s);
    box(3.96, 0.03, 0.9, M.std('#f2efe8', 0.5), 0, 0.755, DESK_Z, s);
    // 명패·서류·물병·노트북
    const plateTex = (t) => textTex([t], { w: 512, h: 128, bg: '#fbf8f1', fg: '#1d2a44', font: 64 });
    const labels = { 1: '면접위원장', 2: '면접위원', 3: '면접위원' };
    for (const [k, x] of Object.entries(SEATS)) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.05), [
        M.std('#d9d2c2'), M.std('#d9d2c2'), M.std('#d9d2c2'), M.std('#d9d2c2'),
        new THREE.MeshStandardMaterial({ map: plateTex(labels[k]) }), M.std('#d9d2c2')]);
      plate.position.set(x, 0.82, DESK_Z + 0.3); plate.rotation.x = -0.25; s.add(plate);
      const paper = box(0.3, 0.004, 0.4, M.std('#fdfdfb', 0.9), x - 0.12, 0.773, DESK_Z - 0.05, s);
      paper.rotation.y = 0.15 * (Math.random() - 0.5);
      const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.15, 8), M.std('#222', 0.3));
      pen.rotation.set(Math.PI / 2, 0, 0.6); pen.position.set(x + 0.12, 0.78, DESK_Z - 0.05); s.add(pen);
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 16),
        new THREE.MeshPhysicalMaterial({ color: '#cfe8ff', roughness: 0.05, transmission: 0.8, transparent: true, opacity: 0.6 }));
      bottle.position.set(x + 0.32, 0.88, DESK_Z + 0.1); s.add(bottle);
    }
    const lap = box(0.34, 0.02, 0.24, M.std('#9aa0a8', 0.3, 0.7), 1.65, 0.78, DESK_Z - 0.05, s);
    const screen = box(0.34, 0.22, 0.01, M.std('#2a2d33', 0.3, 0.5), 1.65, 0.9, DESK_Z - 0.17, s);
    screen.rotation.x = -0.2; lap.castShadow = true;
    // 지원자 의자
    const chairM = M.std('#3b4252', 0.6);
    const legM = M.std('#9aa0a8', 0.3, 0.8);
    const c = new THREE.Group(); c.position.copy(STUDENT_CHAIR); s.add(c);
    box(0.46, 0.05, 0.44, chairM, 0, 0.46, 0, c);
    box(0.44, 0.42, 0.04, chairM, 0, 0.72, 0.21, c);
    for (const [lx, lz] of [[-0.2, -0.19], [0.2, -0.19], [-0.2, 0.19], [0.2, 0.19]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.46), legM);
      leg.position.set(lx, 0.23, lz); c.add(leg);
    }
    this.studentChair = c;
  }

  _buildPeople() {
    const styles = {
      1: { suit: '#262a33', skin: '#e2bc9c', hair: '#8f8f8f', hairStyle: 'short', glasses: true, tie: '#7a2532' },
      2: { suit: '#3a3f4a', skin: '#e8c6a8', hair: '#1b1612', hairStyle: 'bob', shirt: '#f1ece4' },
      3: { suit: '#1d2635', skin: '#d9b190', hair: '#231a15', hairStyle: 'short', tie: '#1f4a7a' },
    };
    for (const k of [1, 2, 3]) {
      const p = makePerson(styles[k]);
      p.position.set(SEATS[k], 0, PANEL_Z);
      p.rotation.y = Math.PI; // 지원자 쪽(+z)을 바라봄
      this.scene.add(p);
      this.people[k] = p;
    }
  }

  _buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#fff7ea', '#5c5146', 0.55));
    const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
    sun.position.set(-6, 4.5, 0.5);
    sun.target.position.set(0, 0.5, -1.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 4, bottom: -2, near: 0.5, far: 16 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    s.add(sun, sun.target);
    for (const z of [-2.8, 0, 2.8]) {
      const pl = new THREE.PointLight('#fff4e2', 5, 6.5, 1.5);
      pl.position.set(0, 2.85, z); s.add(pl);
    }
  }

  // ───────── 애니메이션 도구 ─────────
  tween(duration, fn) {
    return new Promise((resolve) => this.tasks.push({ t: 0, duration, fn, resolve }));
  }
  wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

  async openDoor() {
    await this.tween(1.4, (t) => { this.doorPivot.rotation.y = ease(t) * 1.75; });
  }

  async walkIn() {
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(DOOR.x, 1.62, 8.2),
      new THREE.Vector3(DOOR.x, 1.62, 6.0),
      new THREE.Vector3(DOOR.x - 0.05, 1.62, ROOM.front),
      new THREE.Vector3(1.35, 1.62, 2.6),
      new THREE.Vector3(0.62, 1.62, 1.35),
    ]);
    const lookStart = new THREE.Vector3(DOOR.x, 1.5, 0);
    const lookEnd = new THREE.Vector3(0, 1.3, PANEL_Z);
    this.camState.walking = true;
    await this.tween(6.2, (t) => {
      const e = ease(t);
      this.camState.pos.copy(path.getPointAt(e));
      const tan = path.getTangentAt(Math.min(0.999, e));
      const ahead = this.camState.pos.clone().add(tan.multiplyScalar(3)).setY(1.45);
      const lookMix = THREE.MathUtils.smoothstep(e, 0.45, 1);
      this.camState.look.copy(ahead.lerp(lookEnd, lookMix));
      if (e < 0.1) this.camState.look.lerp(lookStart, 1 - e / 0.1);
      this.camState.bob = Math.sin(t * 6.2 * 2 * Math.PI * 0.95) * 0.022 * Math.sin(Math.PI * Math.min(1, t * 1.05));
    });
    this.camState.walking = false;
    this.camState.bob = 0;
  }

  async bow() {
    const p0 = this.camState.pos.clone();
    const l0 = this.camState.look.clone();
    await this.tween(0.8, (t) => {
      const k = Math.sin(Math.PI * t);
      this.camState.pos.set(p0.x, p0.y - 0.12 * k, p0.z - 0.12 * k);
      this.camState.look.set(l0.x, l0.y - 2.6 * k, l0.z + 0.8 * k);
    });
    await this.wait(250);
    await this.tween(0.7, (t) => { this.camState.pos.lerpVectors(this.camState.pos, p0, ease(t)); this.camState.look.lerpVectors(this.camState.look, l0, ease(t)); });
  }

  async sitDown() {
    const p0 = this.camState.pos.clone();
    const target = new THREE.Vector3(STUDENT_CHAIR.x, 1.2, STUDENT_CHAIR.z + 0.05);
    const l0 = this.camState.look.clone();
    const l1 = new THREE.Vector3(0, 1.3, PANEL_Z);
    await this.tween(2.0, (t) => {
      const e = ease(t);
      this.camState.pos.lerpVectors(p0, target, e);
      this.camState.pos.y = lerp(p0.y, target.y, ease(Math.min(1, t * 1.3))) + Math.sin(Math.PI * t) * 0.04;
      this.camState.look.lerpVectors(l0, l1, e);
    });
    this.camState.seated = true;
  }

  /** 말하는 면접관 지정 (null = 없음) */
  setSpeaker(n) { this.speaker = n; }
  setLevel(n, level) { if (this.people[n]) this.people[n].userData.level = level; }
  setStudentTalking(v) { this.studentTalking = v; }

  fade(to = 1, ms = 1200) {
    this.fadeEl && (this.fadeEl.style.transition = `opacity ${ms}ms`, this.fadeEl.style.opacity = String(to));
    return this.wait(ms);
  }

  _frame() {
    const dt = Math.min(0.1, this.clock.getDelta());
    const time = this.clock.elapsedTime;
    // 트윈
    for (const task of [...this.tasks]) {
      task.t += dt;
      const p = Math.min(1, task.t / task.duration);
      task.fn(p);
      if (p >= 1) { this.tasks.splice(this.tasks.indexOf(task), 1); task.resolve(); }
    }
    // 카메라: 앉은 뒤엔 말하는 면접관 쪽으로 살짝 시선 이동 + 미세한 흔들림
    const cam = this.camera;
    const look = this.camState.look.clone();
    if (this.camState.seated) {
      const tx = this.speaker ? SEATS[this.speaker] * 0.55 : 0;
      this._lookX = lerp(this._lookX ?? 0, tx, 1 - Math.pow(0.02, dt));
      look.x = this._lookX;
      look.y += Math.sin(time * 0.6) * 0.01;
    }
    cam.position.set(this.camState.pos.x + Math.sin(time * 0.4) * 0.004, this.camState.pos.y + this.camState.bob + Math.sin(time * 0.9) * 0.003, this.camState.pos.z);
    cam.lookAt(look);

    // 면접관
    const camPos = cam.position;
    for (const [k, p] of Object.entries(this.people)) {
      const u = p.userData;
      const speaking = Number(k) === this.speaker;
      u.speaking = lerp(u.speaking, speaking ? 1 : 0, 1 - Math.pow(0.01, dt));
      u.torso.scale.y = 1 + Math.sin(time * 1.6 + u.phase) * 0.012;
      // 시선: 기본은 지원자, 지원자가 답할 때 가끔 서류를 봄
      u.nextGlance -= dt;
      if (u.nextGlance <= 0) {
        u.lookDownTarget = (!speaking && this.studentTalking && Math.random() < 0.55) || (!speaking && Math.random() < 0.15) ? 1 : 0;
        u.nextGlance = 2.5 + Math.random() * 4;
      }
      if (speaking) u.lookDownTarget = 0;
      u.lookDown = lerp(u.lookDown, u.lookDownTarget, 1 - Math.pow(0.05, dt));
      const headWorld = new THREE.Vector3(); u.head.getWorldPosition(headWorld);
      const dx = camPos.x - headWorld.x, dz = camPos.z - headWorld.z;
      // 몸이 +z를 보도록 PI 회전되어 있으므로, 머리 로컬 yaw = atan2(dx, dz) 이면 카메라를 바라본다
      const yaw = THREE.MathUtils.clamp(Math.atan2(dx, dz), -0.6, 0.6);
      u.head.rotation.y = lerp(u.head.rotation.y, yaw * (1 - u.lookDown * 0.5), 0.08);
      const nod = speaking ? Math.sin(time * 5.2) * 0.03 * u.level + Math.sin(time * 1.3) * 0.02 : 0;
      u.head.rotation.x = lerp(u.head.rotation.x, u.lookDown * 0.42 + nod - 0.03, 0.12);
      u.head.rotation.z = Math.sin(time * 0.7 + u.phase) * 0.025;
      u.body.rotation.x = lerp(u.body.rotation.x, speaking ? -0.06 : 0.02 + u.lookDown * 0.05, 0.05); // 말할 때 앞으로
      // 입
      const open = speaking ? 0.15 + u.level * 3.4 : 1;
      u.mouth.scale.y = lerp(u.mouth.scale.y, speaking ? open : 1, 0.5);
      // 눈 깜빡임
      u.blinkT -= dt;
      const blink = u.blinkT < 0.12 && u.blinkT > 0 ? 0.1 : 1;
      for (const e of u.eyes) e.scale.y = (e.geometry.parameters.radius > 0.012 ? 0.8 : 1) * blink;
      if (u.blinkT <= 0) u.blinkT = 2.5 + Math.random() * 4;
    }
    // 시계 바늘
    const d = new Date();
    if (this.clockHands) {
      this.clockHands[0].rotation.z = -((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2;
      this.clockHands[1].rotation.z = -(d.getMinutes() + d.getSeconds() / 60) / 60 * Math.PI * 2;
    }
    this.renderer.render(this.scene, cam);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
