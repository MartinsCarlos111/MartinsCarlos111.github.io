// Cena 3D da seção "O caminho de um Pix". Carregada sob demanda por index.html,
// só quando a seção se aproxima. Sem WebGL, o construtor lança e a página fica no diagrama em CSS.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js';

const FOV = 35;
const TAN_HALF_FOV = Math.tan((FOV / 2) * Math.PI / 180);
const PEDESTAL_HEIGHT = 0.14;
const PULSE_SPAN = 0.03; // trecho de progresso em que o anel de entrega se abre
const CENTER = { x: 0.1, z: -6.3 };
const FOCUS_SIDE = 0.25; // quanto a câmera acompanha o nó para os lados; abaixo de 1, o vizinho continua no quadro
const OVERVIEW_PITCH = 1.0;

// port: altura em que as mensagens chegam e saem; top: altura do rótulo; labelX: desvio lateral do rótulo,
// para ele não cobrir o vizinho no plano geral.
const NODES = [
  { name: 'App / Internet Banking', x: -1.6, z: 0, radius: 0.95, port: 1.0, portZ: 0.25, top: 1.55 },
  { name: 'Antifraude', x: 1.6, z: -2.2, radius: 0.95, port: 0.78, portZ: 0, top: 1.6 },
  { name: 'Core bancário', x: -1.6, z: -4.4, radius: 0.95, port: 1.25, portZ: 0, top: 1.3 },
  { name: 'Cabine SPI · PSTI Gokei', x: 1.6, z: -6.6, radius: 0.95, port: 1.2, portZ: 0.2, top: 1.75, labelX: 0.9 },
  { name: 'Banco Central (SPI)', x: -1.2, z: -9.8, radius: 1.4, port: 1.2, portZ: 1.0, top: 3.1 },
  { name: 'PSP recebedor', x: 1.8, z: -12.6, radius: 0.95, port: 1.3, portZ: 0.2, top: 1.45, labelX: 1.1 },
  { name: 'DICT', x: -2.7, z: -6.4, radius: 0.68, port: 0.95, portZ: 0.1, top: 1.1 }, // fora do caminho: acessado por API própria
];
const PATH_NODES = 6; // os seis primeiros formam o caminho da ordem
const DICT = 6, BCB = 4;

// Cada trecho: etapa (1 a 7), janela dentro da etapa, origem, destino, rótulo e tipo do envelope.
const LEGS = [
  { step: 2, from: 0.08, to: 0.62, a: 0, b: 1, label: 'ordem', kind: 'int' },
  { step: 3, from: 0.08, to: 0.62, a: 1, b: 2, label: 'ordem', kind: 'int' },
  { step: 4, from: 0.04, to: 0.4, a: 2, b: 3, label: 'ordem', kind: 'int' },
  { step: 4, from: 0.5, to: 0.96, a: 3, b: 4, label: 'pacs.008', kind: 'msg' },
  { step: 5, from: 0.04, to: 0.42, a: 4, b: 5, label: 'pacs.008', kind: 'msg' },
  { step: 5, from: 0.54, to: 0.94, a: 5, b: 4, label: 'pacs.002', kind: 'ack' },
  { step: 6, from: 0.36, to: 0.84, a: 4, b: 3, label: 'pacs.002', kind: 'ack' },
  { step: 6, from: 0.36, to: 0.84, a: 4, b: 5, label: 'pacs.002', kind: 'ack', side: true },
  // Devolução por fraude (MED): a notificação de infração e a resposta passam pelo DICT antes da pacs.004.
  { step: 7, from: 0.03, to: 0.15, a: 2, b: DICT, label: 'infração', kind: 'int' },
  { step: 7, from: 0.17, to: 0.3, a: 5, b: DICT, label: 'aceite', kind: 'int' },
  { step: 7, from: 0.33, to: 0.5, a: 5, b: 4, label: 'pacs.004', kind: 'ret' },
  { step: 7, from: 0.52, to: 0.68, a: 4, b: 3, label: 'pacs.004', kind: 'ret' },
  { step: 7, from: 0.7, to: 0.78, a: 3, b: 2, label: 'devolução', kind: 'ret' },
  { step: 7, from: 0.79, to: 0.87, a: 2, b: 0, label: 'devolução', kind: 'ret' },
];
// Pulsos que não vêm de uma entrega: a consulta ao DICT no app e a liquidação no SPI.
const EXTRA_PULSES = [
  { step: 1, at: 0.25, node: 0, strong: false },
  { step: 1, at: 0.25, node: DICT, strong: false },
  { step: 6, at: 0.04, node: 4, strong: true },
  { step: 6, at: 0.16, node: 4, strong: true },
];
const ACTIVE_BY_STEP = [[0, DICT], [1], [2], [3], [4, 5], [4], [0, 2, 3, 4, 5, DICT]];
// Quadro estático (movimento reduzido): uma mensagem de cada tipo parada no meio do caminho.
const PARKED = [
  { a: 3, b: 4, u: 0.5, label: 'pacs.008', kind: 'msg' },
  { a: 5, b: 4, u: 0.3, label: 'pacs.002', kind: 'ack' },
  { a: 3, b: 2, u: 0.5, label: 'pacs.004', kind: 'ret' },
];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

export function createPixScene(host, stepEnds, assets, onContextLost) {
  const view = host.querySelector('.pix-view');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  view.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  scene.add(new THREE.AmbientLight(0xffffff, 2.3));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(4, 8, 6);
  scene.add(sun);

  const face = () => new THREE.MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const mats = {
    surface: face(), raised: face(), accent: face(),
    edge: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6 }),
    accentLine: new THREE.LineBasicMaterial(),
    path: new THREE.LineDashedMaterial({ dashSize: 0.16, gapSize: 0.12, transparent: true, opacity: 0.7 }),
  };
  const pulseMats = [];

  function applyTheme() {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    mats.surface.color.set(color('--surface'));
    mats.raised.color.set(color('--raised'));
    mats.accent.color.set(color('--accent'));
    mats.edge.color.set(color('--ink-3'));
    mats.accentLine.color.set(color('--accent'));
    mats.path.color.set(color('--ink-3'));
    pulseMats.forEach((m) => m.color.set(color('--accent')));
  }

  function solid(geometry, material, withEdges) {
    const mesh = new THREE.Mesh(geometry, material);
    if (withEdges !== false) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 35), mats.edge));
    return mesh;
  }
  function at(mesh, x, y, z) { mesh.position.set(x, y, z); return mesh; }

  // Textura do logotipo: o SVG é desenhado num canvas com fundo branco para a placa ficar legível nos dois temas.
  function loadLogo(material) {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024; canvas.height = 512;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const width = 800, height = width * (image.naturalHeight / image.naturalWidth || 0.558);
      ctx.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      material.map = texture;
      material.needsUpdate = true;
      redraw();
    };
    image.src = assets.logo;
  }

  const builders = [
    function app(body) { // celular
      const phone = at(solid(new THREE.BoxGeometry(0.62, 1.1, 0.09), mats.surface), 0, 0.62, 0);
      phone.rotation.x = -0.14;
      phone.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.9), mats.raised), 0, 0.02, 0.047));
      phone.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.1), mats.accent), 0, -0.26, 0.049));
      body.add(phone);
    },
    function antifraud(body) { // portal: a ordem passa por dentro do anel
      body.add(at(new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, 12, 48), mats.accent), 0, 0.78, 0));
      body.add(at(solid(new THREE.BoxGeometry(0.5, 0.14, 0.3), mats.surface), 0, 0.07, 0));
    },
    function core(body) { // discos de banco de dados
      for (let i = 0; i < 3; i++) body.add(at(solid(new THREE.CylinderGeometry(0.5, 0.5, 0.24, 40), i === 1 ? mats.raised : mats.surface), 0, 0.12 + i * 0.3, 0));
    },
    function cabin(body) { // rack com antena para a RSFN
      body.add(at(solid(new THREE.BoxGeometry(1.0, 0.8, 0.7), mats.surface), 0, 0.4, 0));
      body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.12), mats.raised), 0, 0.56, 0.352));
      body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.12), mats.raised), 0, 0.36, 0.352));
      body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.06), mats.accent), -0.28, 0.17, 0.352));
      body.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 8), mats.accent), 0.34, 1.1, -0.2));
      body.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), mats.accent), 0.34, 1.42, -0.2));
    },
    function centralBank(body) { // sede em Brasília: núcleo em cruz, blocos de vidro nos cantos em dois níveis, base larga
      const BASE = 0.14, CORE_HEIGHT = 2.7, BLOCK = 0.5, OFFSET = 0.42;
      body.add(at(solid(new THREE.BoxGeometry(1.9, BASE, 1.5), mats.surface), 0, BASE / 2, 0));
      body.add(at(solid(new THREE.BoxGeometry(0.42, CORE_HEIGHT, 1.2), mats.surface), 0, BASE + CORE_HEIGHT / 2, 0));
      body.add(at(solid(new THREE.BoxGeometry(1.2, CORE_HEIGHT, 0.42), mats.surface), 0, BASE + CORE_HEIGHT / 2, 0));
      const tiers = [{ from: 0.34, to: 0.98 }, { from: 1.1, to: 2.42 }]; // dois níveis de vidro, com o vão entre eles
      const windows = []; // linhas verticais das janelas, nas duas faces externas de cada bloco
      [-1, 1].forEach((sx) => [-1, 1].forEach((sz) => {
        tiers.forEach((tier) => {
          const height = tier.to - tier.from, y0 = BASE + tier.from, y1 = BASE + tier.to;
          body.add(at(solid(new THREE.BoxGeometry(BLOCK, height, BLOCK), mats.raised), sx * OFFSET, (y0 + y1) / 2, sz * OFFSET));
          for (let k = -1; k <= 1; k++) {
            const shift = k * BLOCK / 4, outer = BLOCK / 2 + 0.003;
            windows.push(sx * (OFFSET + outer), y0, sz * OFFSET + shift, sx * (OFFSET + outer), y1, sz * OFFSET + shift);
            windows.push(sx * OFFSET + shift, y0, sz * (OFFSET + outer), sx * OFFSET + shift, y1, sz * (OFFSET + outer));
          }
        });
        body.add(at(solid(new THREE.BoxGeometry(0.36, 0.2, 0.36), mats.surface), sx * OFFSET, BASE + 2.52, sz * OFFSET));
      }));
      const lines = new THREE.BufferGeometry();
      lines.setAttribute('position', new THREE.Float32BufferAttribute(windows, 3));
      body.add(new THREE.LineSegments(lines, mats.edge));
      // Logotipo numa placa pequena à frente do prédio.
      const logo = new THREE.MeshBasicMaterial({ color: 0xffffff });
      loadLogo(logo);
      const s = mats.surface;
      const plaque = at(solid(new THREE.BoxGeometry(0.76, 0.38, 0.05), [s, s, s, s, logo, s]), 0, 0.24, 1.0);
      plaque.rotation.x = -0.3;
      body.add(plaque);
    },
    function receiver(body) { // agência: bloco com frontão
      body.add(at(solid(new THREE.BoxGeometry(1.2, 0.55, 0.8), mats.surface), 0, 0.275, 0));
      const roof = solid(new THREE.CylinderGeometry(0.5, 0.5, 0.86, 3).rotateX(-Math.PI / 2), mats.raised);
      roof.scale.set(1.55, 0.6, 1);
      body.add(at(roof, 0, 0.7, 0));
      for (let i = -1; i <= 1; i++) body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.36), mats.raised), i * 0.36, 0.25, 0.402));
    },
    function dict(body) { // diretório: arquivo de gavetas
      body.add(at(solid(new THREE.BoxGeometry(0.62, 0.72, 0.46), mats.surface), 0, 0.36, 0));
      for (let i = 0; i < 3; i++) body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), mats.raised), 0, 0.14 + i * 0.22, 0.232));
      body.add(at(new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.04), mats.accent), 0, 0.58, 0.234));
    },
  ];

  const labelLayer = document.createElement('div');
  labelLayer.className = 'pix-labels';
  view.appendChild(labelLayer);
  function overlay(className, text) {
    const el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    labelLayer.appendChild(el);
    return el;
  }

  const nodes = NODES.map((spec, index) => {
    const group = new THREE.Group();
    group.position.set(spec.x, 0, spec.z);
    group.add(at(solid(new THREE.CylinderGeometry(spec.radius, spec.radius, PEDESTAL_HEIGHT, 56), mats.surface), 0, PEDESTAL_HEIGHT / 2, 0));
    const halo = at(new THREE.Mesh(new THREE.TorusGeometry(spec.radius, 0.03, 8, 64).rotateX(Math.PI / 2), mats.accent), 0, PEDESTAL_HEIGHT, 0);
    group.add(halo);
    const pulseMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    pulseMats.push(pulseMat);
    const pulse = at(new THREE.Mesh(new THREE.RingGeometry(spec.radius * 0.9, spec.radius, 64).rotateX(-Math.PI / 2), pulseMat), 0, 0.02, 0);
    group.add(pulse);
    const body = new THREE.Group();
    body.position.y = PEDESTAL_HEIGHT;
    builders[index](body);
    group.add(body);
    scene.add(group);
    return { spec, body, halo, pulse, pulseMat, label: overlay('pix-label', spec.name) };
  });

  // Caminho no chão ligando os nós.
  // O DICT fica fora do caminho, ligado ao Banco Central, que o opera.
  const ground = (n) => new THREE.Vector3(n.x, 0.01, n.z);
  [NODES.slice(0, PATH_NODES).map(ground), [ground(NODES[DICT]), ground(NODES[BCB])]].forEach((points) => {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), mats.path);
    line.computeLineDistances();
    scene.add(line);
  });

  const envelopes = [0, 1, 2].map(() => {
    const group = new THREE.Group();
    const geometry = new THREE.BoxGeometry(0.52, 0.35, 0.04);
    const bodyMesh = new THREE.Mesh(geometry, mats.surface);
    bodyMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), mats.accentLine));
    const flap = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.26, 0.175, 0.022), new THREE.Vector3(0, -0.02, 0.022), new THREE.Vector3(0.26, 0.175, 0.022)]);
    bodyMesh.add(new THREE.Line(flap, mats.accentLine));
    group.add(bodyMesh);
    group.visible = false;
    scene.add(group);
    return { group, chip: overlay('pix-chip', '') };
  });

  // Tempo global (0 a 1) de cada trecho e pulso, a partir dos limites das etapas.
  const globalAt = (step, local) => lerp(stepEnds[step - 1], stepEnds[step], local);
  const legs = LEGS.map((leg) => Object.assign({ start: globalAt(leg.step, leg.from), end: globalAt(leg.step, leg.to) }, leg));
  const pulses = legs.map((leg) => ({ at: leg.end, node: leg.b, strong: false }))
    .concat(EXTRA_PULSES.map((p) => ({ at: globalAt(p.step, p.at), node: p.node, strong: p.strong })));
  // A câmera acompanha a mensagem: foco na origem no início do trecho, no destino no fim.
  const focusKeys = [{ p: 0, x: NODES[0].x * FOCUS_SIDE, z: NODES[0].z, zoom: 0 }];
  legs.filter((leg) => !leg.side).forEach((leg) => {
    focusKeys.push({ p: leg.start, x: NODES[leg.a].x * FOCUS_SIDE, z: NODES[leg.a].z, zoom: 0 });
    focusKeys.push({ p: leg.end, x: NODES[leg.b].x * FOCUS_SIDE, z: NODES[leg.b].z, zoom: 0 });
  });
  focusKeys.push({ p: 1, x: CENTER.x, z: CENTER.z, zoom: 1 }); // termina afastada, com o caminho inteiro

  function focusAt(p) {
    let i = 0;
    while (i < focusKeys.length - 2 && p > focusKeys[i + 1].p) i++;
    const k0 = focusKeys[i], k1 = focusKeys[i + 1];
    const t = k1.p > k0.p ? ease(clamp01((p - k0.p) / (k1.p - k0.p))) : 1;
    return { x: lerp(k0.x, k1.x, t), z: lerp(k0.z, k1.z, t), zoom: lerp(k0.zoom, k1.zoom, t) };
  }

  let width = 0, height = 0, lastP = 0, lastStatic = true, disposed = false, overviewDistance = 17.5;
  const projected = new THREE.Vector3();
  const from = new THREE.Vector3(), to = new THREE.Vector3(), mid = new THREE.Vector3(), point = new THREE.Vector3();

  // halfWidth e boxHeight: medidas do rótulo, para ele não sair pelas laterais nem pelo topo do quadro.
  function place(el, x, y, z, lift, halfWidth, boxHeight) {
    projected.set(x, y, z).project(camera);
    const onScreen = projected.z > -1 && projected.z < 1;
    el.style.visibility = onScreen ? 'visible' : 'hidden';
    if (!onScreen) return;
    let left = (projected.x * 0.5 + 0.5) * width;
    if (halfWidth && width > 2 * halfWidth + 4) left = Math.min(Math.max(left, halfWidth + 2), width - halfWidth - 2);
    let topPx = (-projected.y * 0.5 + 0.5) * height - lift;
    if (boxHeight) topPx = Math.max(topPx, boxHeight + 2);
    el.style.transform = 'translate(' + left.toFixed(1) + 'px,' + topPx.toFixed(1) + 'px) translate(-50%,-100%)';
  }

  function aim(focus, distance, pitch, yaw) {
    camera.position.set(
      focus.x + Math.sin(yaw) * Math.cos(pitch) * distance,
      0.7 + Math.sin(pitch) * distance,
      focus.z + Math.cos(yaw) * Math.cos(pitch) * distance
    );
    camera.lookAt(focus.x, 0.7, focus.z);
    camera.updateMatrixWorld();
  }

  // Menor distância em que o caminho inteiro (pedestais e rótulos) cabe no quadro.
  function fitOverview() {
    for (let distance = 12; distance < 60; distance += 0.5) {
      aim(CENTER, distance, OVERVIEW_PITCH, 0);
      const fits = NODES.every((n) => [[-n.radius, 0, 0], [n.radius, 0, 0], [0, 0, n.radius], [0, 0, -n.radius], [0, n.top + 0.6, 0]].every((o) => {
        projected.set(n.x + o[0], o[1], n.z + o[2]).project(camera);
        return Math.abs(projected.x) < 0.92 && Math.abs(projected.y) < 0.94;
      }));
      if (fits) return distance;
    }
    return 60;
  }

  function port(index, target) {
    const n = NODES[index];
    return target.set(n.x, PEDESTAL_HEIGHT + n.port, n.z + n.portZ);
  }

  function showEnvelope(envelope, a, b, u, scale, label, kind) {
    port(a, from); port(b, to);
    mid.addVectors(from, to).multiplyScalar(0.5);
    mid.y += 1.3 + from.distanceTo(to) * 0.14;
    const inv = 1 - u; // Bézier quadrática: sobe, viaja e desce no destino
    point.set(
      inv * inv * from.x + 2 * inv * u * mid.x + u * u * to.x,
      inv * inv * from.y + 2 * inv * u * mid.y + u * u * to.y,
      inv * inv * from.z + 2 * inv * u * mid.z + u * u * to.z
    );
    envelope.group.visible = true;
    envelope.group.position.copy(point);
    envelope.group.quaternion.copy(camera.quaternion);
    envelope.group.scale.setScalar(scale);
    envelope.chip.textContent = label;
    envelope.chip.className = 'pix-chip ' + kind;
    place(envelope.chip, point.x, point.y + 0.26 * scale, point.z, 4);
  }

  function draw() {
    if (disposed || !width || !height) return;
    const p = lastP, isStatic = lastStatic;
    const focus = isStatic ? { x: CENTER.x, z: CENTER.z, zoom: 1 } : focusAt(p);
    const aspect = width / height;
    const near = Math.max(10.5, 3.9 / (TAN_HALF_FOV * aspect));
    const distance = lerp(near, overviewDistance, focus.zoom);
    const pitch = lerp(0.55, OVERVIEW_PITCH, focus.zoom);
    const yaw = isStatic ? 0 : lerp(0.24, -0.24, p) * (1 - focus.zoom);
    // De perto, a câmera mira um pouco à frente do nó, para o próximo trecho aparecer.
    aim({ x: focus.x, z: focus.z - 1.2 * (1 - focus.zoom) }, distance, pitch, yaw);

    let step = 0;
    for (let i = 0; i < stepEnds.length - 1; i++) if (p >= stepEnds[i]) step = i;
    const active = isStatic ? [] : ACTIVE_BY_STEP[step];
    nodes.forEach((node, index) => {
      let k = -1, strong = false;
      if (!isStatic) pulses.forEach((pulse) => {
        const t = (p - pulse.at) / PULSE_SPAN;
        if (pulse.node === index && t > 0 && t < 1) { k = t; strong = pulse.strong; }
      });
      const on = active.indexOf(index) !== -1;
      node.halo.visible = on;
      node.label.classList.toggle('now', on);
      node.pulse.visible = k >= 0;
      node.pulseMat.opacity = k >= 0 ? (1 - k) * 0.85 : 0;
      node.pulse.scale.setScalar(k >= 0 ? 1 + k * (strong ? 1.5 : 0.9) : 1);
      node.body.scale.setScalar(k >= 0 ? 1 + 0.1 * Math.sin(Math.PI * k) : 1);
      // Rótulos de nós distantes somem de perto, para não se empilharem no fundo.
      const depth = Math.abs(node.spec.z - focus.z);
      node.label.style.opacity = isStatic ? '' : lerp(clamp01(1 - (depth - 4.5) / 2.5), 1, focus.zoom).toFixed(2);
      place(node.label, node.spec.x + (node.spec.labelX || 0), PEDESTAL_HEIGHT + node.spec.top, node.spec.z, 6, node.labelHalf, node.labelHeight);
    });

    let used = 0;
    if (isStatic) {
      PARKED.forEach((m) => showEnvelope(envelopes[used++], m.a, m.b, m.u, 1, m.label, m.kind));
    } else {
      legs.forEach((leg) => {
        if (p <= leg.start || p >= leg.end || used >= envelopes.length) return;
        const local = (p - leg.start) / (leg.end - leg.start);
        const scale = Math.min(1, local / 0.1, (1 - local) / 0.12 + 0.25); // nasce na origem, encolhe ao ser entregue
        showEnvelope(envelopes[used++], leg.a, leg.b, ease(local), scale, leg.label, leg.kind);
      });
    }
    for (let i = used; i < envelopes.length; i++) {
      envelopes[i].group.visible = false;
      envelopes[i].chip.style.visibility = 'hidden';
    }
    renderer.render(scene, camera);
  }

  let drawQueued = false;
  function redraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(); });
  }

  function resize() {
    width = view.clientWidth; height = view.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    nodes.forEach((node) => { node.labelHalf = node.label.offsetWidth / 2; node.labelHeight = node.label.offsetHeight; });
    overviewDistance = fitOverview();
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(view);

  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  const onScheme = () => { applyTheme(); redraw(); };
  if (scheme.addEventListener) scheme.addEventListener('change', onScheme);
  renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); onContextLost(); });

  applyTheme();
  resize();

  return {
    render(p) { lastP = p; lastStatic = false; draw(); },
    renderStatic() { lastP = 0; lastStatic = true; draw(); },
    dispose() {
      disposed = true;
      observer.disconnect();
      if (scheme.removeEventListener) scheme.removeEventListener('change', onScheme);
      renderer.dispose();
      renderer.domElement.remove();
      labelLayer.remove();
    },
  };
}
