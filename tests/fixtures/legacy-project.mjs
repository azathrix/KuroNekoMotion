// Rejected-format fixture only. Never imported by the application.
const EPS=1e-8;
const finite=(n,f=0)=>Number.isFinite(Number(n))?Number(n):f;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function createLegacyProject(imageSrc = '', imageWidth = 1024, imageHeight = 1536) {
  const w = Math.max(1, finite(imageWidth, 1024));
  const h = Math.max(1, finite(imageHeight, 1536));
  const b = (id, name, parent, x, y, tx, ty) => ({ id, name, parent, x: x * w, y: y * h,
    tipX: tx * w, tipY: ty * h, locked: false, visible: true });
  const bp = (id, name, parent, x, y, tx, ty) => b(id, name, parent, x / 1024, y / 1536, tx / 1024, ty / 1536);
  const bones = [
    bp('root', '骨盆 · Root', null, 527, 686, 546, 538),
    bp('chest', '胸腔 · Chest', 'root', 546, 538, 528, 269),
    bp('head', '头部 · Head', 'chest', 528, 269, 542, 176),
    bp('hair_l', '左侧长发', 'head', 434, 196, 371, 586),
    bp('hair_r', '右侧长发', 'head', 595, 206, 724, 512),
    bp('upper_arm_l', '左上臂', 'chest', 426, 315, 367, 479),
    bp('forearm_l', '左前臂', 'upper_arm_l', 367, 479, 281, 543),
    bp('hand_l', '左手 · 武器握点', 'forearm_l', 281, 543, 252, 551),
    bp('upper_arm_r', '右上臂', 'chest', 609, 339, 656, 512),
    bp('forearm_r', '右前臂', 'upper_arm_r', 656, 512, 724, 653),
    bp('hand_r', '右手', 'forearm_r', 724, 653, 786, 727),
    bp('thigh_l', '左大腿', 'root', 485, 713, 465, 1033),
    bp('shin_l', '左小腿', 'thigh_l', 465, 1033, 418, 1317),
    bp('thigh_r', '右大腿', 'root', 564, 705, 538, 1028),
    bp('shin_r', '右小腿', 'thigh_r', 538, 1028, 583, 1342),
    bp('skirt_l', '左衣摆', 'root', 465, 573, 246, 1232),
    bp('skirt_r', '右衣摆', 'root', 616, 599, 823, 1244),
    bp('sword', '剑 · 刚性附件', 'hand_l', 253, 548, 257, 1504),
  ];
  const key = (time, rotation = 0, x = 0, y = 0, easing = 'smooth') => ({ time, rotation, x: x * w, y: y * h, easing });
  const track = (duration, rows) => rows.map(row => key(row[0] * duration, ...row.slice(1)));
  const anim = (id, name, duration, loop, specification, events = []) => ({ id, name, duration, loop,
    tracks: Object.fromEntries(Object.entries(specification).map(([id, rows]) => [id, track(duration, rows)])), events });
  const idle = anim('idle', '待机 · 呼吸', 2.8, true, {
    root: [[0, 0], [.5, 0, 0, -.0035], [1, 0]],
    chest: [[0, -.45], [.5, .65], [1, -.45]],
    head: [[0, .45], [.55, -.55], [1, .45]],
    hair_l: [[0, -1.8], [.55, 2.1], [1, -1.8]],
    hair_r: [[0, 1.3], [.45, -1.8], [1, 1.3]],
    forearm_r: [[0, -.7], [.5, 1.5], [1, -.7]],
    skirt_l: [[0, -.5], [.5, 1], [1, -.5]],
    skirt_r: [[0, .6], [.5, -.9], [1, .6]],
  });
  const attack1 = anim('attack_01', '普攻 I · 横斩', 1.0, false, {
    root: [[0, 0], [.30, -2, -.008, .002], [.49, 3, .025, -.002], [.75, 1, .012, 0], [1, 0]],
    chest: [[0, 0], [.28, -8], [.49, 12], [.60, 12], [1, 0]],
    head: [[0, 0], [.28, 5], [.5, -6], [1, 0]],
    upper_arm_l: [[0, 0], [.30, 48], [.48, -78, 0, 0, 'linear'], [.60, -76], [1, 0]],
    forearm_l: [[0, 0], [.30, -30], [.48, 8, 0, 0, 'linear'], [.60, 6], [1, 0]],
    hand_l: [[0, 0], [.30, -6], [.48, 12], [1, 0]],
    upper_arm_r: [[0, 0], [.30, -12], [.50, 20], [1, 0]],
    forearm_r: [[0, 0], [.30, -14], [.50, -35], [1, 0]],
    hair_l: [[0, 0], [.35, 8], [.58, -13], [.8, 5], [1, 0]],
    hair_r: [[0, 0], [.35, 4], [.58, -8], [.8, 4], [1, 0]],
    skirt_l: [[0, 0], [.4, 7], [.65, -7], [1, 0]],
    skirt_r: [[0, 0], [.4, 4], [.65, -5], [1, 0]],
  }, [{ time: .48, name: 'hit_01' }, { time: .76, name: 'combo_window' }]);
  const attack2 = anim('attack_02', '普攻 II · 返斩', 1.1, false, {
    root: [[0, 0], [.28, 3, .012, .002], [.48, -4, -.016, -.003], [.70, -2, -.007, 0], [1, 0]],
    chest: [[0, 0], [.26, 10], [.47, -13], [.58, -12], [1, 0]],
    head: [[0, 0], [.26, -5], [.48, 7], [1, 0]],
    upper_arm_l: [[0, 0], [.27, -65], [.47, 45, 0, 0, 'linear'], [.60, 43], [1, 0]],
    forearm_l: [[0, 0], [.27, 12], [.47, -24, 0, 0, 'linear'], [.60, -22], [1, 0]],
    hand_l: [[0, 0], [.28, 9], [.47, -13], [1, 0]],
    upper_arm_r: [[0, 0], [.26, 18], [.48, -20], [1, 0]],
    hair_l: [[0, 0], [.30, -7], [.58, 14], [.82, -4], [1, 0]],
    hair_r: [[0, 0], [.30, -6], [.58, 11], [.82, -3], [1, 0]],
    skirt_l: [[0, 0], [.35, -5], [.65, 8], [1, 0]],
    skirt_r: [[0, 0], [.35, -3], [.65, 6], [1, 0]],
  }, [{ time: .517, name: 'hit_02' }, { time: .83, name: 'combo_window' }]);
  const attack3 = anim('attack_03', '普攻 III · 穿刺', 1.3, false, {
    root: [[0, 0], [.30, -3, -.018, .004], [.49, 5, .044, -.006], [.63, 5, .044, -.006], [1, 0]],
    chest: [[0, 0], [.30, -6], [.49, 9], [.63, 9], [1, 0]],
    head: [[0, 0], [.30, 4], [.49, -6], [1, 0]],
    upper_arm_l: [[0, 0], [.28, -26], [.49, -62, .035, -.025, 'linear'], [.63, -62, .035, -.025], [1, 0]],
    forearm_l: [[0, 0], [.28, 40], [.49, -18, .025, 0, 'linear'], [.63, -18, .025, 0], [1, 0]],
    hand_l: [[0, 0], [.30, -12], [.49, -6], [1, 0]],
    upper_arm_r: [[0, 0], [.30, 10], [.50, 30], [1, 0]],
    thigh_l: [[0, 0], [.30, 2], [.49, -5], [1, 0]],
    shin_l: [[0, 0], [.30, -3], [.49, 8], [1, 0]],
    hair_l: [[0, 0], [.35, 4], [.62, -12], [.82, 4], [1, 0]],
    hair_r: [[0, 0], [.35, 3], [.62, -9], [.82, 3], [1, 0]],
    skirt_l: [[0, 0], [.35, 3], [.65, -8], [1, 0]],
    skirt_r: [[0, 0], [.35, 2], [.65, -6], [1, 0]],
  }, [{ time: .637, name: 'hit_03' }, { time: 1.04, name: 'combo_end' }]);
  const heavy = anim('heavy_attack', '重击 · 破晓', 1.75, false, {
    root: [[0, 0], [.38, -3, -.008, -.009], [.58, 6, .020, .012], [.69, 5, .020, .012], [1, 0]],
    chest: [[0, 0], [.36, -10], [.58, 17], [.69, 16], [1, 0]],
    head: [[0, 0], [.38, 8], [.58, -10], [.69, -9], [1, 0]],
    upper_arm_l: [[0, 0], [.35, 112], [.47, 116], [.58, -30, 0, 0, 'linear'], [.69, -30], [1, 0]],
    forearm_l: [[0, 0], [.35, -65], [.47, -65], [.58, 18, 0, 0, 'linear'], [.69, 18], [1, 0]],
    hand_l: [[0, 0], [.38, -12], [.58, 12], [1, 0]],
    upper_arm_r: [[0, 0], [.38, -30], [.58, 15], [1, 0]],
    forearm_r: [[0, 0], [.38, -35], [.58, -15], [1, 0]],
    thigh_l: [[0, 0], [.38, 3], [.58, -4], [1, 0]],
    shin_l: [[0, 0], [.38, -4], [.58, 7], [1, 0]],
    hair_l: [[0, 0], [.48, 10], [.68, -18], [.84, 7], [1, 0]],
    hair_r: [[0, 0], [.48, 8], [.68, -14], [.84, 5], [1, 0]],
    skirt_l: [[0, 0], [.48, 5], [.68, -10], [.85, 3], [1, 0]],
    skirt_r: [[0, 0], [.48, 4], [.68, -8], [.85, 3], [1, 0]],
  }, [{ time: .84, name: 'charge_ready' }, { time: 1.015, name: 'heavy_hit' }, { time: 1.4, name: 'recover' }]);
  const cast = anim('cast', '技能 · 月蚀', 2.2, false, {
    root: [[0, 0], [.30, 0, 0, -.004], [.7, 0, 0, -.008], [1, 0]],
    chest: [[0, 0], [.35, -4], [.7, -4], [1, 0]],
    head: [[0, 0], [.35, 3], [.7, -3], [1, 0]],
    upper_arm_r: [[0, 0], [.3, -80], [.68, -82], [1, 0]],
    forearm_r: [[0, 0], [.32, -35], [.68, -42], [1, 0]],
    hand_r: [[0, 0], [.34, 15], [.55, -10], [.72, 12], [1, 0]],
    upper_arm_l: [[0, 0], [.38, 12], [.7, 12], [1, 0]],
    hair_l: [[0, 0], [.35, 7], [.6, 10], [.8, 5], [1, 0]],
    hair_r: [[0, 0], [.35, -7], [.6, -10], [.8, -5], [1, 0]],
    skirt_l: [[0, 0], [.4, 5], [.7, 7], [1, 0]],
    skirt_r: [[0, 0], [.4, -5], [.7, -7], [1, 0]],
  }, [{ time: .66, name: 'cast_start' }, { time: 1.32, name: 'skill_release' }, { time: 1.76, name: 'cast_end' }]);
  const hit = anim('hit', '受击 · 后仰', .65, false, {
    root: [[0, 0], [.18, -4, -.025, .003], [.35, -4, -.025, .003], [1, 0]],
    chest: [[0, 0], [.18, -12], [.35, -11], [.75, 3], [1, 0]],
    head: [[0, 0], [.24, -8], [.4, -8], [.78, 4], [1, 0]],
    upper_arm_l: [[0, 0], [.20, -12], [.4, -10], [1, 0]],
    upper_arm_r: [[0, 0], [.20, 16], [.4, 14], [1, 0]],
    hair_l: [[0, 0], [.28, 15], [.65, -6], [1, 0]],
    hair_r: [[0, 0], [.28, 11], [.65, -4], [1, 0]],
  }, [{ time: .117, name: 'hit_react' }]);
  const project = { format: 'atelier-motion', version: 1, id: 'char_selene', name: 'SELENE · 月蚀剑士',
    canvas: { width: w, height: h }, asset: { src: imageSrc, width: w, height: h }, bones,
    animations: [idle, attack1, attack2, attack3, heavy, cast, hit], appearance: 'normal',
    appearances: { normal: { name: '常态', src: null }, light: { name: '轻度战损', src: null }, heavy: { name: '重度战损', src: null } },
    mesh: { vertices: [], triangles: [] }, selectedBone: 'chest' };
  project.mesh = buildMesh(project);
  return project;
}

function segmentDistance(x, y, bone) {
  const vx = bone.tipX - bone.x, vy = bone.tipY - bone.y;
  const lengthSq = vx * vx + vy * vy;
  const u = lengthSq > EPS ? clamp(((x - bone.x) * vx + (y - bone.y) * vy) / lengthSq, 0, 1) : 0;
  return Math.hypot(x - bone.x - vx * u, y - bone.y - vy * u);
}

function vertexWeights(project, x, y) {
  // Group and attachment markers share the transform hierarchy, but must not
  // acquire skin influence when a legacy image mesh is rebuilt.
  const bones = (project.bones || []).filter(b => (b.kind ?? 'bone') === 'bone'), w = project.canvas.width, h = project.canvas.height;
  if (!bones.length) return [];
  const nx = x / w, ny = y / h;
  const sword = bones.find(b => b.id === 'sword');
  if (sword && ((ny > 548 / 1536 && nx < 310 / 1024) ||
      (ny > .395 && ny < .46 && nx < .352))) return [{ bone: sword.id, weight: 1 }];
  const head = bones.find(b => b.id === 'head');
  if (head && ny < .19 && Math.abs(nx - head.x / w) < .104) return [{ bone: head.id, weight: 1 }];
  let candidates = bones.filter(b => {
    if (b.id === 'sword') return nx < .36 && ny > .35;
    if (b.id.startsWith('hair_')) return ny < .415 && (nx < .44 || nx > .62);
    if (b.id.startsWith('skirt_')) return ny > .37 && !(ny > .50 && nx > .40 && nx < .63);
    if (b.id.startsWith('thigh_') || b.id.startsWith('shin_')) return ny > .445;
    if (b.id === 'root') return ny > .35 && ny < .54 && nx > .38 && nx < .65;
    return true;
  });
  if (!candidates.length) candidates = bones;
  const ranked = candidates.map(b => ({ bone: b.id, distance: segmentDistance(x, y, b) }))
    .sort((a, b) => a.distance - b.distance).slice(0, 3);
  const raw = ranked.map(a => 1 / Math.pow(a.distance + w * .014, 3));
  const total = raw.reduce((a, b) => a + b, 0);
  return ranked.map((a, i) => ({ bone: a.bone, weight: raw[i] / total }));
}

export function buildMesh(project, options = {}) {
  const cols = clamp(Math.round(options.columns ?? 18), 2, 80);
  const rows = clamp(Math.round(options.rows ?? 28), 2, 100);
  const w = project.canvas.width, h = project.canvas.height;
  const vertices = [], triangles = [];
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
    const x = col / cols * w, y = row / rows * h;
    vertices.push({ x, y, weights: vertexWeights(project, x, y) });
  }
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const a = row * (cols + 1) + col, b = a + 1, c = a + cols + 1, d = c + 1;
    if ((row + col) % 2) triangles.push([a, b, c], [b, d, c]);
    else triangles.push([a, b, d], [a, d, c]);
  }
  return { vertices, triangles };
}

