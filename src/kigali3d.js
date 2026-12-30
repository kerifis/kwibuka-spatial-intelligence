/**
 * 3D Kigali City Engine — Google Map Tiles API (Photorealistic 3D Tiles)
 * Streams high-resolution Photorealistic 3D Tiles directly from:
 *   https://tile.googleapis.com/v1/3dtiles/root.json
 * using `3d-tiles-renderer` (TilesRenderer + GoogleCloudAuthPlugin + DRACOLoader + KTX2Loader),
 * oriented to Kigali's local East-North-Up (ENU) meter coordinate frame via WGS84_ELLIPSOID.
 *
 * Also supports optional 3D skyscraper massing / rooftop labels overlay and a live
 * hot-swap diagnostic bar if `tile.googleapis.com` (Map Tiles API) returns 403 on the current key.
 */
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { TilesRenderer, WGS84_ELLIPSOID } from '3d-tiles-renderer/three';
import { GLTFExtensionsPlugin, TilesFadePlugin } from '3d-tiles-renderer/three/plugins';
import { GoogleCloudAuthPlugin } from '3d-tiles-renderer/core/plugins';

let kigaliDistrictsJson = null;
let kigaliSectorsJson = null;
async function ensureKigaliAdminGeo() {
  if (kigaliDistrictsJson && kigaliSectorsJson) return;
  const [dMod, sMod] = await Promise.all([
    import('../data/kigaliDistricts.json'),
    import('../data/kigaliSectors.json'),
  ]);
  kigaliDistrictsJson = dMod.default || dMod;
  kigaliSectorsJson = sMod.default || sMod;
}

const PHOTOREALISTIC_3D_TILES_URL = 'https://tile.googleapis.com/v1/3dtiles/root.json';
const DRACO_DECODER_URL = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
const KTX2_TRANSCODER_URL = 'https://cdn.jsdelivr.net/npm/three@0.185.1/examples/jsm/libs/basis/';

// Base elevation of central Kigali (meters above WGS84 ellipsoid) so ENU z=0 sits on Kigali's terrain
const KIGALI_BASE_ELLIPSOID_HEIGHT = 1495;

export const KIGALI_3D_PRESETS = {
  cbd: {
    label: 'Kigali City Tower & Nyarugenge CBD',
    lat: -1.9464,
    lng: 30.0602,
    zoom: 16.6,
    tilt: 62,
    heading: 34,
  },
  kiyovu: {
    label: 'Kiyovu Ridge, Ubumwe Grande & Hotels',
    lat: -1.9538,
    lng: 30.0614,
    zoom: 16.4,
    tilt: 60,
    heading: -20,
  },
  muhima: {
    label: 'Muhima Hillsides & Downtown Skyline',
    lat: -1.9424,
    lng: 30.0534,
    zoom: 16.5,
    tilt: 62,
    heading: 104,
  },
  nyamirambo: {
    label: 'Nyamirambo Urban Grid & Mt. Kigali',
    lat: -1.9752,
    lng: 30.0475,
    zoom: 16.3,
    tilt: 60,
    heading: 20,
  },
  kcc: {
    label: 'Kigali Convention Centre, Kigali Heights & Gasabo',
    lat: -1.9539,
    lng: 30.0933,
    zoom: 16.5,
    tilt: 62,
    heading: -36,
  },
};

let scene = null;
let mainRenderer = null;
let mainCamera = null;
let tilesRenderer = null;
let photorealisticStreaming = false;
let cityGroup = null;
let groundTilesGroup = null;
let sectorHighlightMesh = null;
let labelOverlayEl = null;
let tileStatusBannerEl = null;
let attributionEl = null;
let labelNodes = [];
let buildingDataPromise = null;
let buildingData = null;

let standaloneBasemap = 'hybrid'; // 'hybrid' (Satellite) | 'roadmap' (Dark Streets)
let showExtrudedMassing = true;
let camState = {
  lat: KIGALI_3D_PRESETS.cbd.lat,
  lng: KIGALI_3D_PRESETS.cbd.lng,
  zoom: KIGALI_3D_PRESETS.cbd.zoom,
  tilt: KIGALI_3D_PRESETS.cbd.tilt,
  heading: KIGALI_3D_PRESETS.cbd.heading,
};

let coordCallback = null;
let activeContainer = null;
let renderLoopRaf = null;
let orbitActive = false;
let flyAnim = null;
let introStartTime = 0;
let introAnimating = false;
let currentOrigin = { lat: -1.9501, lng: 30.0588 };

function resolveMapTilesApiKey() {
  const customSaved = (typeof localStorage !== 'undefined' && localStorage.getItem('GOOGLE_MAP_TILES_API_KEY')) || '';
  if (customSaved.trim()) return customSaved.trim();
  return (
    import.meta.env.VITE_GOOGLE_MAP_TILES_API_KEY ||
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ||
    import.meta.env.VITE_GEMINI_API_KEY ||
    import.meta.env.GEMINI_API_KEY ||
    ''
  ).trim();
}

function metersPerDeg(originLat) {
  return {
    lat: 110574.3,
    lng: 111319.49 * Math.cos((originLat * Math.PI) / 180),
  };
}

function llToMeters(lng, lat) {
  const m = metersPerDeg(currentOrigin.lat);
  return [(lng - currentOrigin.lng) * m.lng, (lat - currentOrigin.lat) * m.lat];
}

function metersToLl(x, y) {
  const m = metersPerDeg(currentOrigin.lat);
  return {
    lng: currentOrigin.lng + x / m.lng,
    lat: currentOrigin.lat + y / m.lat,
  };
}

async function loadBuildingDataset() {
  if (buildingData) return buildingData;
  if (!buildingDataPromise) {
    buildingDataPromise = fetch('/kigaliBuildings3d.json')
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} loading kigaliBuildings3d.json`);
        return r.json();
      })
      .then(d => {
        buildingData = d;
        if (d?.origin) currentOrigin = d.origin;
        return d;
      });
  }
  return buildingDataPromise;
}

/**
 * Probe Google Map Tiles API (`https://tile.googleapis.com/v1/3dtiles/root.json`)
 * so we know immediately whether `tile.googleapis.com` is enabled on the API key.
 */
async function probePhotorealistic3DTilesKey(apiKey) {
  if (!apiKey) {
    return { ok: false, status: 0, message: 'No Google Map Tiles API key provided.' };
  }
  try {
    const res = await fetch(`${PHOTOREALISTIC_3D_TILES_URL}?key=${encodeURIComponent(apiKey)}`);
    if (res.ok) {
      return { ok: true, status: 200, message: 'Photorealistic 3D Tiles active' };
    }
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || detail;
    } catch (_) {}
    return { ok: false, status: res.status, message: detail };
  } catch (e) {
    const raw = e?.message || '';
    const msg = /failed to fetch/i.test(raw)
      ? '403 / CORS — Enable Map Tiles API on this key'
      : (raw || 'Network error contacting tile.googleapis.com');
    return { ok: false, status: 403, message: msg };
  }
}

/**
 * Initialize `3d-tiles-renderer` connected to Google's Photorealistic 3D Tiles endpoint
 * (`https://tile.googleapis.com/v1/3dtiles/root.json`) and transform ECEF -> Kigali ENU meters.
 */
function createGooglePhotorealisticTilesRenderer(apiKey) {
  if (tilesRenderer) {
    try {
      scene?.remove(tilesRenderer.group);
      tilesRenderer.dispose();
    } catch (_) {}
    tilesRenderer = null;
  }

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(DRACO_DECODER_URL);
  dracoLoader.setDecoderConfig({ type: 'js' });

  let ktxLoader = null;
  if (mainRenderer) {
    try {
      ktxLoader = new KTX2Loader();
      ktxLoader.setTranscoderPath(KTX2_TRANSCODER_URL);
      ktxLoader.detectSupport(mainRenderer);
    } catch (_) {
      ktxLoader = null;
    }
  }

  const tiles = new TilesRenderer(PHOTOREALISTIC_3D_TILES_URL);
  tiles.errorTarget = 8; // High-resolution LOD target for crisp photorealistic meshes
  tiles.maxDepth = 28;

  tiles.registerPlugin(new GoogleCloudAuthPlugin({
    apiToken: apiKey,
    autoRefreshToken: true,
    useRecommendedSettings: true,
  }));

  tiles.registerPlugin(new GLTFExtensionsPlugin({
    dracoLoader,
    ktxLoader,
    autoDispose: true,
  }));

  tiles.registerPlugin(new TilesFadePlugin({
    fadeDuration: 260,
  }));

  // Orient Google's ECEF globe so Kigali (currentOrigin.lat, currentOrigin.lng, 1495m) sits at (0,0,0)
  // with +X = East, +Y = North, +Z = Up in meters!
  const latRad = THREE.MathUtils.degToRad(currentOrigin.lat);
  const lonRad = THREE.MathUtils.degToRad(currentOrigin.lng);
  const enuToEcef = new THREE.Matrix4();
  WGS84_ELLIPSOID.getEastNorthUpFrame(latRad, lonRad, KIGALI_BASE_ELLIPSOID_HEIGHT, enuToEcef);
  const ecefToEnu = enuToEcef.clone().invert();
  ecefToEnu.decompose(tiles.group.position, tiles.group.quaternion, tiles.group.scale);
  tiles.group.updateMatrixWorld(true);

  if (mainCamera && mainRenderer) {
    tiles.setCamera(mainCamera);
    tiles.setResolutionFromRenderer(mainCamera, mainRenderer);
  }

  return tiles;
}

function updateTileStatusBanner(container, probeResult, apiKey) {
  if (!container) return;
  if (!tileStatusBannerEl) {
    tileStatusBannerEl = document.createElement('div');
    tileStatusBannerEl.className = 'k3d-tiles-banner';
    container.appendChild(tileStatusBannerEl);
  }

  if (probeResult.ok) {
    tileStatusBannerEl.className = 'k3d-tiles-banner ok';
    tileStatusBannerEl.innerHTML =
      `<div class="k3d-tb-row">` +
      `<span class="k3d-tb-dot ok"></span>` +
      `<span class="k3d-tb-title">GOOGLE MAP TILES API // PHOTOREALISTIC 3D TILES STREAMING</span>` +
      `<button type="button" class="k3d-tb-toggle" id="k3dMassingToggle">${showExtrudedMassing ? 'HIDE 3D MASSING OVERLAY' : 'SHOW 3D MASSING OVERLAY'}</button>` +
      `</div>`;
    tileStatusBannerEl.querySelector('#k3dMassingToggle')?.addEventListener('click', () => {
      showExtrudedMassing = !showExtrudedMassing;
      if (cityGroup) cityGroup.visible = showExtrudedMassing;
      updateTileStatusBanner(container, probeResult, apiKey);
    });
    return;
  }

  const masked = apiKey ? `${apiKey.slice(0, 10)}…${apiKey.slice(-4)}` : 'none';
  tileStatusBannerEl.className = 'k3d-tiles-banner warn';
  tileStatusBannerEl.innerHTML =
    `<div class="k3d-tb-row">` +
    `<span class="k3d-tb-dot warn"></span>` +
    `<span class="k3d-tb-title">MAP TILES API (${probeResult.status || 'KEY'}): ${probeResult.message}</span>` +
    `<button type="button" class="k3d-tb-close" title="Dismiss notice">✕</button>` +
    `</div>` +
    `<div class="k3d-tb-sub">` +
    `Key <code>${masked}</code> needs <b>Map Tiles API</b> (<code>tile.googleapis.com</code>) enabled in ` +
    `<a href="https://console.cloud.google.com/apis/library/tile.googleapis.com" target="_blank" rel="noopener">Google Cloud Console ↗</a>, ` +
    `then click <b>RETRY</b> — or paste a Map Tiles API key below (3D OSM skyscrapers & satellite tiles active meanwhile):` +
    `</div>` +
    `<div class="k3d-tb-form">` +
    `<input type="text" class="k3d-tb-input" placeholder="Paste Google Map Tiles API Key (AIzaSy...)" value="" autocomplete="off" />` +
    `<button type="button" class="k3d-tb-btn connect">CONNECT 3D TILES</button>` +
    `<button type="button" class="k3d-tb-btn retry">↻ RETRY CURRENT KEY</button>` +
    `</div>`;

  tileStatusBannerEl.querySelector('.k3d-tb-close')?.addEventListener('click', () => {
    tileStatusBannerEl.style.display = 'none';
  });

  const inputEl = tileStatusBannerEl.querySelector('.k3d-tb-input');
  tileStatusBannerEl.querySelector('.k3d-tb-btn.connect')?.addEventListener('click', () => {
    const val = (inputEl?.value || '').trim();
    if (!val) return;
    try { localStorage.setItem('GOOGLE_MAP_TILES_API_KEY', val); } catch (_) {}
    tryConnectPhotorealisticTiles(container, val);
  });

  tileStatusBannerEl.querySelector('.k3d-tb-btn.retry')?.addEventListener('click', () => {
    tryConnectPhotorealisticTiles(container, resolveMapTilesApiKey());
  });
}

async function tryConnectPhotorealisticTiles(container, keyToTry) {
  const key = (keyToTry || resolveMapTilesApiKey()).trim();
  if (tileStatusBannerEl) {
    tileStatusBannerEl.style.display = 'block';
  }
  const probe = await probePhotorealistic3DTilesKey(key);
  if (probe.ok && scene && mainCamera && mainRenderer) {
    photorealisticStreaming = true;
    // Hide flat 2D slippy fallback ground tiles so real 3D Google Photorealistic terrain/mesh shines cleanly!
    if (groundTilesGroup) groundTilesGroup.visible = false;

    // Default to pure Photorealistic 3D Tiles (user can toggle 3D massing overlay on/off in banner)
    showExtrudedMassing = false;
    if (cityGroup) cityGroup.visible = false;

    tilesRenderer = createGooglePhotorealisticTilesRenderer(key);
    scene.add(tilesRenderer.group);

    if (!attributionEl) {
      attributionEl = document.createElement('div');
      attributionEl.className = 'k3d-google-attrib';
      attributionEl.textContent = 'Google Photorealistic 3D Tiles';
      container.appendChild(attributionEl);
    }
  } else {
    photorealisticStreaming = false;
    if (groundTilesGroup) groundTilesGroup.visible = true;
    showExtrudedMassing = true;
    if (cityGroup) cityGroup.visible = true;
  }
  updateTileStatusBanner(container, probe, key);
  return probe;
}

function buildMergedKigaliMeshes(data) {
  const group = new THREE.Group();
  const list = data?.buildings || [];

  const posArr = [];
  const normArr = [];
  const colArr = [];
  const edgePosArr = [];
  const edgeColArr = [];

  const cBase = new THREE.Color();
  const cTop = new THREE.Color();
  const cRoof = new THREE.Color();
  const cEdge = new THREE.Color();

  for (let bIdx = 0; bIdx < list.length; bIdx++) {
    const entry = list[bIdx];
    const h = entry[0];
    const ring = entry[1];
    if (!ring || ring.length < 3 || h <= 0) continue;

    const isSkyscraper = h >= 30;
    const isMidRise = h >= 13 && h < 30;

    if (isSkyscraper) {
      cBase.setRGB(0.06, 0.24, 0.44);
      cTop.setRGB(0.24, 0.76, 0.98);
      cRoof.setRGB(0.98, 0.80, 0.26);
      cEdge.setRGB(0.45, 0.88, 1.0);
    } else if (isMidRise) {
      cBase.setRGB(0.11, 0.19, 0.30);
      cTop.setRGB(0.36, 0.56, 0.78);
      cRoof.setRGB(0.48, 0.68, 0.88);
      cEdge.setRGB(0.38, 0.66, 0.92);
    } else {
      const v = ((bIdx * 37) % 10) * 0.008;
      cBase.setRGB(0.14 + v, 0.18 + v, 0.25 + v);
      cTop.setRGB(0.31 + v, 0.38 + v, 0.49 + v);
      cRoof.setRGB(0.39 + v * 1.2, 0.45 + v, 0.56 + v);
    }

    const contour = new Array(ring.length);
    for (let i = 0; i < ring.length; i++) {
      contour[i] = new THREE.Vector2(ring[i][0], ring[i][1]);
    }
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    for (let f = 0; f < faces.length; f++) {
      const [i0, i1, i2] = faces[f];
      const p0 = ring[i0], p1 = ring[i1], p2 = ring[i2];
      posArr.push(p0[0], p0[1], h, p1[0], p1[1], h, p2[0], p2[1], h);
      normArr.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
      colArr.push(cRoof.r, cRoof.g, cRoof.b, cRoof.r, cRoof.g, cRoof.b, cRoof.r, cRoof.g, cRoof.b);
    }

    const nPts = ring.length;
    const drawEdges = h >= 12;
    for (let i = 0; i < nPts; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % nPts];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      const nx = dy / len;
      const ny = -dx / len;

      posArr.push(
        a[0], a[1], 0,
        b[0], b[1], 0,
        b[0], b[1], h,
        a[0], a[1], 0,
        b[0], b[1], h,
        a[0], a[1], h
      );
      normArr.push(nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0, nx, ny, 0);
      colArr.push(
        cBase.r, cBase.g, cBase.b,
        cBase.r, cBase.g, cBase.b,
        cTop.r, cTop.g, cTop.b,
        cBase.r, cBase.g, cBase.b,
        cTop.r, cTop.g, cTop.b,
        cTop.r, cTop.g, cTop.b
      );

      if (drawEdges) {
        edgePosArr.push(a[0], a[1], h + 0.15, b[0], b[1], h + 0.15);
        edgeColArr.push(cEdge.r, cEdge.g, cEdge.b, cEdge.r, cEdge.g, cEdge.b);
        if (isSkyscraper) {
          edgePosArr.push(a[0], a[1], 0, a[0], a[1], h + 0.15);
          edgeColArr.push(cBase.r, cBase.g, cBase.b, cEdge.r, cEdge.g, cEdge.b);
        }
      }
    }
  }

  const bldgGeom = new THREE.BufferGeometry();
  bldgGeom.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  bldgGeom.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  bldgGeom.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));

  group.add(new THREE.Mesh(
    bldgGeom,
    new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.94, side: THREE.DoubleSide })
  ));

  if (edgePosArr.length) {
    const edgeGeom = new THREE.BufferGeometry();
    edgeGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgePosArr, 3));
    edgeGeom.setAttribute('color', new THREE.Float32BufferAttribute(edgeColArr, 3));
    group.add(new THREE.LineSegments(
      edgeGeom,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78 })
    ));
  }

  // Iconic Kigali Convention Centre 3D Illuminated Dome (-1.95458, 30.09388)
  const [kccX, kccY] = llToMeters(30.09388, -1.95458);
  const domeGeom = new THREE.SphereGeometry(36, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
  domeGeom.rotateX(Math.PI / 2);
  const domeMesh = new THREE.Mesh(
    domeGeom,
    new THREE.MeshLambertMaterial({ color: 0x38bdf8, emissive: 0x0c4a6e, transparent: true, opacity: 0.8 })
  );
  domeMesh.position.set(kccX, kccY, 0);
  group.add(domeMesh);

  const domeWire = new THREE.LineSegments(
    new THREE.WireframeGeometry(domeGeom),
    new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.68 })
  );
  domeWire.position.set(kccX, kccY, 0.2);
  group.add(domeWire);

  // District & Sector Boundary Lines
  const distColors = { nyarugenge: 0xff3366, gasabo: 0xffb800, kicukiro: 0x00ff88 };
  (kigaliDistrictsJson?.features || []).forEach(feat => {
    const dName = (feat.properties?.shapeName || '').toLowerCase().trim();
    const color = distColors[dName] || 0xff3366;
    const rings = feat.geometry?.type === 'MultiPolygon'
      ? feat.geometry.coordinates.map(p => p[0])
      : [feat.geometry?.coordinates?.[0]];
    rings.filter(Boolean).forEach(ring => {
      const pts3 = ring.map(([lng, lat]) => {
        const [x, y] = llToMeters(lng, lat);
        return new THREE.Vector3(x, y, 3);
      });
      group.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts3),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 })
      ));
    });
  });

  const sectPts = [];
  (kigaliSectorsJson?.features || []).forEach(feat => {
    const rings = feat.geometry?.type === 'MultiPolygon'
      ? feat.geometry.coordinates.map(p => p[0])
      : [feat.geometry?.coordinates?.[0]];
    rings.filter(Boolean).forEach(ring => {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x1, y1] = llToMeters(ring[i][0], ring[i][1]);
        const [x2, y2] = llToMeters(ring[i + 1][0], ring[i + 1][1]);
        sectPts.push(x1, y1, 1.5, x2, y2, 1.5);
      }
    });
  });
  if (sectPts.length) {
    const sGeom = new THREE.BufferGeometry();
    sGeom.setAttribute('position', new THREE.Float32BufferAttribute(sectPts, 3));
    group.add(new THREE.LineSegments(sGeom, new THREE.LineBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.36 })));
  }

  return group;
}

function createSceneLights(targetScene) {
  const hemi = new THREE.HemisphereLight(0xffffff, 0x1e293b, 1.15);
  hemi.position.set(0, 0, 1);
  targetScene.add(hemi);

  const sun1 = new THREE.DirectionalLight(0xfffbeb, 1.25);
  sun1.position.set(350, -450, 620);
  targetScene.add(sun1);

  const rim = new THREE.DirectionalLight(0x38bdf8, 0.52);
  rim.position.set(-400, 380, 320);
  targetScene.add(rim);
}

function setupFloatingSkyscraperLabels(container, landmarks) {
  if (labelOverlayEl) labelOverlayEl.remove();
  labelOverlayEl = document.createElement('div');
  labelOverlayEl.className = 'kigali-3d-labels';
  container.appendChild(labelOverlayEl);

  const top = (landmarks || []).slice(0, 14);
  labelNodes = top.map(lm => {
    const el = document.createElement('div');
    el.className = 'kigali-3d-lbl';
    el.innerHTML =
      `<span class="k3d-name">${lm.name}</span>` +
      `<span class="k3d-h">${Math.round(lm.h)}m</span>` +
      `<button type="button" class="k3d-sv-btn" title="Open 360° Google Street View looking at ${lm.name}">🚶</button>`;
    el.addEventListener('click', e => {
      e.stopPropagation();
      flyKigali3DTo(lm.lat, lm.lng, { zoom: 17.4, tilt: 64, heading: 35 });
    });
    el.querySelector('.k3d-sv-btn')?.addEventListener('click', e => {
      e.stopPropagation();
      window.openGmStreetViewAt?.(lm.lat, lm.lng, {
        lookAtLat: lm.lat,
        lookAtLng: lm.lng,
        buildingHeight: lm.h,
        label: lm.name,
      });
    });
    labelOverlayEl.appendChild(el);
    return { el, x: lm.x, y: lm.y, z: lm.h + 10, lat: lm.lat, lng: lm.lng };
  });
}

function updateFloatingLabels(mvpMatrix, container, currentZoom) {
  if (!labelNodes.length || !container) return;
  const w = container.clientWidth;
  const h = container.clientHeight;
  if (!w || !h) return;

  const zScale = cityGroup ? cityGroup.scale.z : 1;
  const v = new THREE.Vector4();

  if (currentZoom < 14.2) {
    for (const n of labelNodes) n.el.style.display = 'none';
    return;
  }

  const placed = [];
  for (const n of labelNodes) {
    v.set(n.x, n.y, n.z * zScale, 1).applyMatrix4(mvpMatrix);
    if (v.w <= 0) {
      n.el.style.display = 'none';
      continue;
    }
    const ndcX = v.x / v.w;
    const ndcY = v.y / v.w;
    const ndcZ = v.z / v.w;
    if (ndcX < -0.95 || ndcX > 0.95 || ndcY < -0.95 || ndcY > 0.95 || ndcZ > 1 || ndcZ < -1) {
      n.el.style.display = 'none';
      continue;
    }
    const px = (ndcX * 0.5 + 0.5) * w;
    const py = (-ndcY * 0.5 + 0.5) * h;

    const collides = placed.some(p => Math.abs(p.x - px) < 92 && Math.abs(p.y - py) < 22);
    if (collides && currentZoom < 16.8) {
      n.el.style.display = 'none';
      continue;
    }
    placed.push({ x: px, y: py });
    n.el.style.display = 'flex';
    n.el.style.transform = `translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0) translate(-50%, -100%)`;
  }
}

function lon2tile(lon, z) { return Math.floor(((lon + 180) / 360) * Math.pow(2, z)); }
function lat2tile(lat, z) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z));
}
function tile2lon(x, z) { return (x / Math.pow(2, z)) * 360 - 180; }
function tile2lat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function buildSlippyGroundTiles(mode = 'hybrid') {
  const grp = new THREE.Group();
  const bgPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(45000, 45000),
    new THREE.MeshBasicMaterial({ color: mode === 'hybrid' ? 0x0b1612 : 0x070c14 })
  );
  bgPlane.position.z = -1.2;
  grp.add(bgPlane);

  const z = 15;
  const cxTile = lon2tile(30.068, z);
  const cyTile = lat2tile(-1.956, z);
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');

  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      const tx = cxTile + dx;
      const ty = cyTile + dy;
      const west = tile2lon(tx, z);
      const east = tile2lon(tx + 1, z);
      const north = tile2lat(ty, z);
      const south = tile2lat(ty + 1, z);

      const [x0, y0] = llToMeters(west, south);
      const [x1, y1] = llToMeters(east, north);

      const url = mode === 'hybrid'
        ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`
        : `https://basemaps.cartocdn.com/dark_all/${z}/${tx}/${ty}@2x.png`;

      const mat = new THREE.MeshBasicMaterial({ color: mode === 'hybrid' ? 0xe2e8f0 : 0xffffff });
      loader.load(url, tex => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        mat.map = tex;
        mat.needsUpdate = true;
      });

      const tileMesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat);
      tileMesh.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, -0.35);
      grp.add(tileMesh);
    }
  }
  return grp;
}

function updateCameraFromState(container) {
  if (!mainCamera || !container) return;
  const w = Math.max(1, container.clientWidth);
  const h = Math.max(1, container.clientHeight);
  if (mainCamera.aspect !== w / h) {
    mainCamera.aspect = w / h;
    mainCamera.updateProjectionMatrix();
  }

  const [tx, ty] = llToMeters(camState.lng, camState.lat);
  const metersPerPx = (156543.03392 * Math.cos((camState.lat * Math.PI) / 180)) / Math.pow(2, camState.zoom);
  const fovRad = (mainCamera.fov * Math.PI) / 180;
  const dist = Math.max(120, Math.min(22000, ((h * 0.5) * metersPerPx) / Math.tan(fovRad * 0.5)));

  const tiltRad = (Math.max(10, Math.min(78, camState.tilt)) * Math.PI) / 180;
  const headRad = (camState.heading * Math.PI) / 180;

  const horiz = Math.sin(tiltRad) * dist;
  const camZ = Math.cos(tiltRad) * dist;
  const camX = tx - Math.sin(headRad) * horiz;
  const camY = ty - Math.cos(headRad) * horiz;

  mainCamera.up.set(0, 0, 1);
  mainCamera.position.set(camX, camY, camZ);
  mainCamera.lookAt(tx, ty, 0);
  mainCamera.updateMatrixWorld();
}

function startContinuousRenderLoop() {
  if (renderLoopRaf) return;
  let lastTime = performance.now();

  function tick(now) {
    renderLoopRaf = requestAnimationFrame(tick);
    if (!mainRenderer || !scene || !mainCamera || !activeContainer) return;
    if (activeContainer.style.display === 'none') return;

    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;

    if (flyAnim) {
      const p = Math.min(1, (now - flyAnim.t0) / flyAnim.duration);
      const e = 1 - Math.pow(1 - p, 3);
      camState.lat = flyAnim.sLat + (flyAnim.eLat - flyAnim.sLat) * e;
      camState.lng = flyAnim.sLng + (flyAnim.eLng - flyAnim.sLng) * e;
      camState.zoom = flyAnim.sZoom + (flyAnim.eZoom - flyAnim.sZoom) * e;
      camState.tilt = flyAnim.sTilt + (flyAnim.eTilt - flyAnim.sTilt) * e;
      camState.heading = flyAnim.sHead + (flyAnim.eHead - flyAnim.sHead) * e;
      coordCallback?.(camState.lat, camState.lng);
      if (p >= 1) flyAnim = null;
    } else if (orbitActive) {
      camState.heading = (camState.heading + dt * 15) % 360;
      camState.tilt = Math.max(56, camState.tilt);
    }

    if (introAnimating && cityGroup) {
      const t = Math.min(1, (now - introStartTime) / 900);
      cityGroup.scale.z = Math.max(0.05, 1 - Math.pow(1 - t, 3));
      if (t >= 1) introAnimating = false;
    }

    updateCameraFromState(activeContainer);

    // Stream & LOD-update Google Photorealistic 3D Tiles every frame!
    if (photorealisticStreaming && tilesRenderer) {
      mainCamera.updateMatrixWorld();
      tilesRenderer.setCamera(mainCamera);
      tilesRenderer.setResolutionFromRenderer(mainCamera, mainRenderer);
      tilesRenderer.update();

      if (attributionEl) {
        const attribs = [];
        tilesRenderer.getAttributions?.(attribs);
        const txt = attribs.map(a => a.value).filter(Boolean).join(' · ');
        if (txt) attributionEl.textContent = `Google Photorealistic 3D Tiles · ${txt}`;
      }
    }

    mainRenderer.render(scene, mainCamera);

    const mvp = new THREE.Matrix4().multiplyMatrices(
      mainCamera.projectionMatrix,
      mainCamera.matrixWorldInverse
    );
    updateFloatingLabels(mvp, activeContainer, camState.zoom);
  }

  renderLoopRaf = requestAnimationFrame(tick);
}

function bindPointerControls(canvas) {
  let dragging = false;
  let rotateMode = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener('contextmenu', e => e.preventDefault());

  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    rotateMode = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey;
    lastX = e.clientX;
    lastY = e.clientY;
    flyAnim = null;
    orbitActive = false;
    canvas.style.cursor = 'grabbing';
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });

  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    if (rotateMode || e.shiftKey || e.ctrlKey) {
      camState.heading = (camState.heading - dx * 0.35 + 360) % 360;
      camState.tilt = Math.max(15, Math.min(78, camState.tilt - dy * 0.25));
    } else {
      const metersPerPx = (156543.03392 * Math.cos((camState.lat * Math.PI) / 180)) / Math.pow(2, camState.zoom);
      const headRad = (camState.heading * Math.PI) / 180;
      const cosH = Math.cos(headRad);
      const sinH = Math.sin(headRad);
      const tiltFactor = 1 / Math.max(0.38, Math.cos((camState.tilt * Math.PI) / 180));
      const moveEast = (-dx * cosH + dy * sinH * tiltFactor) * metersPerPx;
      const moveNorth = (dx * sinH + dy * cosH * tiltFactor) * metersPerPx;
      const [cx, cy] = llToMeters(camState.lng, camState.lat);
      const next = metersToLl(cx + moveEast, cy + moveNorth);
      camState.lat = Math.max(-2.08, Math.min(-1.82, next.lat));
      camState.lng = Math.max(29.94, Math.min(30.22, next.lng));
      coordCallback?.(camState.lat, camState.lng);
    }
  });

  const endDrag = e => {
    dragging = false;
    canvas.style.cursor = 'grab';
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    flyAnim = null;
    camState.zoom = Math.max(13.0, Math.min(19.4, camState.zoom - e.deltaY * 0.0018));
  }, { passive: false });

  // Double-click any street or building in 3D Kigali to drop straight into 360° Google Street View!
  canvas.addEventListener('dblclick', e => {
    if (!mainCamera || !activeContainer) return;
    const rect = canvas.getBoundingClientRect();
    const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), mainCamera);
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, hit)) {
      const ll = metersToLl(hit.x, hit.y);
      window.openGmStreetViewAt?.(ll.lat, ll.lng, { label: 'Kigali 3D Street Drop' });
    } else {
      window.openGmStreetViewAt?.(camState.lat, camState.lng, { label: 'Kigali 3D Center' });
    }
  });

  window.addEventListener('resize', () => {
    if (!mainRenderer || !activeContainer) return;
    const w = activeContainer.clientWidth;
    const h = activeContainer.clientHeight;
    if (w && h) {
      mainRenderer.setSize(w, h);
      if (tilesRenderer && mainCamera) {
        tilesRenderer.setResolutionFromRenderer(mainCamera, mainRenderer);
      }
    }
  });
}

export async function mountKigali3DOverlay(container, onCoordChange) {
  activeContainer = container;
  coordCallback = onCoordChange;
  const [data] = await Promise.all([loadBuildingDataset(), ensureKigaliAdminGeo()]);

  if (!mainRenderer) {
    container.innerHTML = '';

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060b14);
    scene.fog = new THREE.FogExp2(0x060b14, 0.00009);
    createSceneLights(scene);

    groundTilesGroup = buildSlippyGroundTiles(standaloneBasemap);
    scene.add(groundTilesGroup);

    cityGroup = buildMergedKigaliMeshes(data);
    cityGroup.scale.set(1, 1, 0.06);
    scene.add(cityGroup);

    mainCamera = new THREE.PerspectiveCamera(
      45,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      4,
      120000
    );

    mainRenderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    mainRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    mainRenderer.setSize(container.clientWidth, container.clientHeight);
    mainRenderer.outputColorSpace = THREE.SRGBColorSpace;
    mainRenderer.domElement.style.width = '100%';
    mainRenderer.domElement.style.height = '100%';
    mainRenderer.domElement.style.display = 'block';
    mainRenderer.domElement.style.cursor = 'grab';
    container.appendChild(mainRenderer.domElement);

    setupFloatingSkyscraperLabels(container, data.landmarks);
    bindPointerControls(mainRenderer.domElement);

    introStartTime = performance.now();
    introAnimating = true;
    startContinuousRenderLoop();

    // Connect directly to Google Map Tiles API Photorealistic 3D Tiles!
    await tryConnectPhotorealisticTiles(container, resolveMapTilesApiKey());
  } else {
    mainRenderer.setSize(container.clientWidth, container.clientHeight);
    if (cityGroup) {
      cityGroup.scale.z = 0.08;
      introStartTime = performance.now();
      introAnimating = true;
    }
    if (!photorealisticStreaming) {
      tryConnectPhotorealisticTiles(container, resolveMapTilesApiKey());
    }
  }

  return mainRenderer;
}

export function highlightKigali3DSector(sectorName) {
  if (!scene) return;
  if (sectorHighlightMesh) {
    scene.remove(sectorHighlightMesh);
    sectorHighlightMesh = null;
  }
  if (!sectorName) return;

  const lower = sectorName.toLowerCase().trim();
  const feat = (kigaliSectorsJson?.features || []).find(f => {
    const n = (f.properties?.shapeName || '').toLowerCase().trim();
    return n === lower || n.includes(lower) || lower.includes(n);
  });
  if (!feat?.geometry) return;

  const ring = feat.geometry.type === 'MultiPolygon'
    ? feat.geometry.coordinates[0]?.[0]
    : feat.geometry.coordinates?.[0];
  if (!ring || ring.length < 3) return;

  const wallPos = [];
  const topLine = [];
  const wallH = 52;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = llToMeters(ring[i][0], ring[i][1]);
    const [x2, y2] = llToMeters(ring[i + 1][0], ring[i + 1][1]);
    wallPos.push(x1, y1, 0, x2, y2, 0, x2, y2, wallH, x1, y1, 0, x2, y2, wallH, x1, y1, wallH);
    topLine.push(new THREE.Vector3(x1, y1, wallH));
  }
  topLine.push(topLine[0].clone());

  const grp = new THREE.Group();
  const wGeom = new THREE.BufferGeometry();
  wGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wGeom.computeVertexNormals();
  grp.add(new THREE.Mesh(
    wGeom,
    new THREE.MeshBasicMaterial({ color: 0xffb800, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
  ));
  grp.add(new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(topLine),
    new THREE.LineBasicMaterial({ color: 0xffd700 })
  ));

  sectorHighlightMesh = grp;
  scene.add(sectorHighlightMesh);
}

export function flyKigali3DTo(lat, lng, opts = {}) {
  orbitActive = false;
  flyAnim = {
    sLat: camState.lat,
    sLng: camState.lng,
    sZoom: camState.zoom,
    sTilt: camState.tilt,
    sHead: camState.heading,
    eLat: lat,
    eLng: lng,
    eZoom: opts.zoom ?? 16.5,
    eTilt: opts.tilt ?? 62,
    eHead: opts.heading ?? 32,
    duration: opts.duration ?? 1100,
    t0: performance.now(),
  };
}

export function toggleKigali3DBasemap() {
  if (photorealisticStreaming) {
    // Toggle extruded massing overlay on top of Google Photorealistic 3D Tiles
    showExtrudedMassing = !showExtrudedMassing;
    if (cityGroup) cityGroup.visible = showExtrudedMassing;
    return showExtrudedMassing ? 'hybrid' : 'roadmap';
  }
  standaloneBasemap = standaloneBasemap === 'hybrid' ? 'roadmap' : 'hybrid';
  if (scene) {
    if (groundTilesGroup) scene.remove(groundTilesGroup);
    groundTilesGroup = buildSlippyGroundTiles(standaloneBasemap);
    scene.add(groundTilesGroup);
  }
  return standaloneBasemap;
}

export function startKigali3DOrbit(onStop) {
  if (orbitActive) {
    orbitActive = false;
    onStop?.();
    return false;
  }
  flyAnim = null;
  orbitActive = true;
  return true;
}

export function stopKigali3DOrbit() {
  orbitActive = false;
}

export function isKigali3DOrbiting() {
  return orbitActive;
}

export function adjustKigali3DZoom(delta) {
  flyAnim = null;
  camState.zoom = Math.max(13.0, Math.min(19.4, camState.zoom + delta));
}

export function setKigali3DZoomLevel(z) {
  flyAnim = null;
  camState.zoom = Math.max(13.0, Math.min(19.4, +z || 16.4));
}

export function getKigali3DCenter() {
  return { lat: camState.lat, lng: camState.lng };
}

export function isPhotorealistic3DActive() {
  return photorealisticStreaming;
}
