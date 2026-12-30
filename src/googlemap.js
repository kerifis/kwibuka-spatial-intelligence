/**
 * Google Maps satellite integration for CRT display mode.
 * Loaded lazily: API script is injected only on first CRT activation.
 */
import {
  activeProvince,
  getRwandaGeoJson,
  getProvinceGeoJson,
  getDistrictGeoJson,
  getSectorGeoJson,
  getAllSectorGeoJson,
} from './map.js';
import { showMemorials } from './memorials.js';

// Lazy-loaded heavy modules & GeoJSON (keeps initial bundle ultra-fast for Rwanda/Africa mobile networks!)
let kivuProvincesJson = null;
let kivuRuralAdminJson = null;
let kivuDataPromise = null;
async function ensureKivuData() {
  if (kivuProvincesJson && kivuRuralAdminJson) return;
  if (!kivuDataPromise) {
    kivuDataPromise = Promise.all([
      import('../data/kivuProvinces.json'),
      import('../data/kivuRuralAdmin.json'),
    ]).then(([p, r]) => {
      kivuProvincesJson = p.default || p;
      kivuRuralAdminJson = r.default || r;
    });
  }
  await kivuDataPromise;
}

let k3dMod = null;
async function loadKigali3d() {
  if (!k3dMod) k3dMod = await import('./kigali3d.js');
  return k3dMod;
}
const flyKigali3DTo = (...a) => k3dMod?.flyKigali3DTo(...a);
const highlightKigali3DSector = (...a) => k3dMod?.highlightKigali3DSector(...a);
const toggleKigali3DBasemap = (...a) => k3dMod?.toggleKigali3DBasemap(...a) || 'hybrid';
const startKigali3DOrbit = (...a) => k3dMod?.startKigali3DOrbit(...a) || false;
const stopKigali3DOrbit = (...a) => k3dMod?.stopKigali3DOrbit(...a);
const isKigali3DOrbiting = () => k3dMod?.isKigali3DOrbiting() || false;
const adjustKigali3DZoom = (...a) => k3dMod?.adjustKigali3DZoom(...a);
const setKigali3DZoomLevel = (...a) => k3dMod?.setKigali3DZoomLevel(...a);
const getKigali3DCenter = () => k3dMod?.getKigali3DCenter() || null;
const isPhotorealistic3DActive = () => k3dMod?.isPhotorealistic3DActive() || false;

const RWANDA = { lat: -1.9403, lng: 29.8739 };
const FALLBACK_API_KEY = 'AIzaSyAq0VFLLNrgLELewy9wzPt_CjpLhJrT740';
const rawKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || import.meta.env.VITE_GEMINI_API_KEY || import.meta.env.GEMINI_API_KEY;
const API_KEY = (rawKey && !rawKey.includes('your_google_maps_browser_key_here')) ? rawKey : FALLBACK_API_KEY;

const KIGALI = { lat: -1.9441, lng: 30.0619 };
const KIGALI_BOUNDS = { south: -2.12, west: 29.92, north: -1.78, east: 30.24 };

// Strictly constrain Google Maps to Rwanda + North Kivu & Sud-Kivu (no Central/East Africa zoom-out)
const REGION_RESTRICTION_BOUNDS = {
  south: -5.12, // Southern tip of Sud-Kivu
  north: 1.08,  // Northern tip of Nord-Kivu
  west: 26.70,  // Western extent of Nord-Kivu & Sud-Kivu
  east: 31.65,  // Eastern Rwanda (30.90) + margin for right-hand DIST/SECT panel
};

// Default framing showing Rwanda + Lake Kivu + adjacent Nord-Kivu & Sud-Kivu corridor
const INITIAL_VIEW_BOUNDS = {
  south: -2.98,
  north: -0.82,
  west: 27.90,
  east: 30.96,
};

const HYBRID_ZOOM = 13;
const GM_MIN_ZOOM = 8;
const GM_MAX_ZOOM = 20;
const STREET_VIEW_MIN_ZOOM = 14;
const STREET_VIEW_RADIUS_METERS = 120;

let gmap = null;
let gmMarkers = [];
let gmKivuOverlays = [];
let gmKivuHitOverlays = [];
let gmKivuTerritoryOverlays = [];
let gmKivuRuralOverlays = [];
let gmKivuLabels = [];
let gmKivuTerritoryLabels = [];
let gmKivuRuralLabels = [];
let selectedKivuRuralKey = '';
let hoveredKivuRuralKey = '';
let selectedKivuTerritoryKey = '';
let hoveredKivuTerritoryKey = '';
let currentKivuFilter = 'all';
let kivuPanelBuilt = false;
let kivuHoverCooldownUntil = 0;
let gmCountryOverlays = [];
let gmProvinceOverlays = [];
let gmDistrictOverlays = [];
let gmSectorOverlays = [];
let gmAllSectorsLoaded = false;
let gmInitialFitPending = true;
let selectedProvinceName = '';
let selectedDistrictName = '';
let sectorHighlightMarker = null;
let sectorHighlightBoundaryCircle = null;
let sectorHighlightPolygon = null;
let selectedSectorName = '';
let apiPromise = null;
let streetViewService = null;
let streetPanorama = null;
let streetCandidate = null;
let streetCheckTimer = null;
let streetCheckSeq = 0;
let streetCoveragePending = false;
let visitMarker = null;
let visitSearchActive = false;
let activeMarkerState = { activeEvents: [], day: 0 };
let lastSearchQuery = '';
let lastSearchLat = null;
let lastSearchLng = null;
let hudTimer = null;
let hudUserClosed = false; // stays closed until next CRT activate

// ── 3D Kigali (Three.js + WebGLOverlayView) state ────────────────────────
let is3dActive = false;
let active3dPreset = 'cbd';
let active3dBase = 'hybrid';
let returnTo3dAfterStreetView = false;

// ── Google Street View Coverage & Clean Tile Mini-Map state ──────────────
let streetCoverageLayer = null;
let streetCoverageOn = false;
let streetViewActive = false;
let streetViewState = {
  lat: -1.9433443,
  lng: 30.0593597,
  heading: 121.31,
  pitch: 15.68,
  label: 'Kigali City Tower · 8 KN 2 St',
};
let svMinimapZoom = 16;
let svMinimapExpanded = false;
let svMinimapClickBound = false;
let activeStreetPreset = '';

function isStreetViewVisible() {
  return streetViewActive || !!streetPanorama?.getVisible();
}

export const STREET_VIEW_PRESETS = {
  kct: {
    label: 'Kigali City Tower · 8 KN 2 St',
    lat: -1.9433443,
    lng: 30.0593597,
    lookAtLat: -1.94375,
    lookAtLng: 30.05995,
    heading: 121.31,
    pitch: 15.68,
    exactRoadCoords: true,
  },
  bk: {
    label: 'Bank of Kigali HQ · KN 4 Ave',
    lat: -1.94838,
    lng: 30.05962,
    lookAtLat: -1.94885,
    lookAtLng: 30.06045,
    heading: 115,
    pitch: 13,
    exactRoadCoords: true,
  },
  kcc: {
    label: 'Kigali Convention Centre · KG 2 Roundabout',
    lat: -1.95355,
    lng: 30.09215,
    lookAtLat: -1.9546,
    lookAtLng: 30.0938,
    heading: 128,
    pitch: 10,
    exactRoadCoords: true,
  },
  memorial: {
    label: 'Kigali Genocide Memorial · KG 14 Ave Gisozi',
    lat: -1.93065,
    lng: 30.06088,
    heading: 195,
    pitch: 4,
    exactRoadCoords: true,
  },
  nyamirambo: {
    label: 'Nyamirambo · KN 2 Ave Corridor',
    lat: -1.9762,
    lng: 30.0445,
    heading: 165,
    pitch: 4,
    exactRoadCoords: true,
  },
};

// ── HUD helpers ──────────────────────────────────────────────────────────
const isSmallViewport = () => window.innerWidth <= 900;

function syncMobileHudToggleBtn() {
  const btn = document.getElementById('mobHudToggleBtn');
  const hud = document.getElementById('gmCrtHud');
  if (!btn) return;
  const crtVisible = document.getElementById('gMapContainer')?.style.display === 'block';
  const showBtn = isSmallViewport() && crtVisible && !isStreetViewVisible();
  btn.style.display = showBtn ? 'flex' : 'none';
  const open = !!hud?.classList.contains('mob-hud-open');
  btn.classList.toggle('active', open);
  btn.textContent = open ? '✕' : '🔍';
}

function showHud(forceOnMobile = false) {
  const hud = document.getElementById('gmCrtHud');
  if (!hud) return;
  // On mobile & small screens, keep the Visit Kigali search card hidden by default to maximize map space
  if (isSmallViewport() && !forceOnMobile) {
    hud.classList.remove('visible', 'hiding', 'mob-hud-open');
    syncMobileHudToggleBtn();
    return;
  }
  hudUserClosed = false;
  hud.classList.add('visible');
  hud.classList.remove('hiding');
  if (isSmallViewport() && forceOnMobile) {
    hud.classList.add('mob-hud-open');
  }
  syncMobileHudToggleBtn();
  resetHudTimer();
}

function hideHud(immediate = false) {
  clearTimeout(hudTimer);
  const hud = document.getElementById('gmCrtHud');
  if (!hud) return;
  hud.classList.remove('mob-hud-open');
  if (immediate) {
    hud.classList.remove('visible', 'hiding');
  } else {
    hud.classList.add('hiding');
    hudTimer = setTimeout(() => hud.classList.remove('visible', 'hiding'), 520);
  }
  syncMobileHudToggleBtn();
}

export function toggleMobileGmHud() {
  const hud = document.getElementById('gmCrtHud');
  if (!hud) return;
  if (hud.classList.contains('mob-hud-open')) {
    hideHud(true);
  } else {
    showHud(true);
  }
}
window.toggleMobileGmHud = toggleMobileGmHud;

function resetHudTimer() {
  clearTimeout(hudTimer);
  if (is3dActive || isSmallViewport()) return; // keep 3D controls pinned visible on desktop; mobile uses manual toggle
  hudTimer = setTimeout(() => {
    const hud = document.getElementById('gmCrtHud');
    if (!hud || hudUserClosed || is3dActive) return;
    hud.classList.add('hiding');
    hudTimer = setTimeout(() => hud.classList.remove('visible', 'hiding'), 520);
  }, 10000);
}

export function closeGmHud() {
  hudUserClosed = true;
  hideHud(isSmallViewport());
}
window.closeGmHud = closeGmHud;

/**
 * Return a serializable snapshot of current Google Maps state.
 */
export function getGmState() {
  if (!gmap) return null;
  const center = gmap.getCenter();
  return {
    zoom: gmap.getZoom(),
    lat: center?.lat() ?? null,
    lng: center?.lng() ?? null,
    streetView: isStreetViewVisible(),
    district: selectedDistrictName || null,
    sector: selectedSectorName || null,
    searchQuery: lastSearchQuery || null,
    searchLat: lastSearchLat,
    searchLng: lastSearchLng,
  };
}

/**
 * Apply a previously-captured Google Maps state snapshot (for TV receiver sync).
 */
export async function applyGmState(s) {
  if (!s) return;
  // Ensure map is initialized first
  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
    } catch (_) { return; }
  }
  if (typeof s.lat === 'number' && typeof s.lng === 'number') {
    gmap.panTo({ lat: s.lat, lng: s.lng });
  }
  if (typeof s.zoom === 'number') {
    gmap.setZoom(clampGmZoom(s.zoom));
    syncGmZoomControl();
  }
  if (s.sector && typeof s.lat === 'number' && typeof s.lng === 'number') {
    focusGmSector(s.sector, s.lat, s.lng);
  } else if (s.district) {
    applyDistrictHighlightToGoogleMap(s.district);
  }

  if (s.streetView && !isStreetViewVisible()) {
    const targetLat = typeof s.lat === 'number' ? s.lat : STREET_VIEW_PRESETS.kct.lat;
    const targetLng = typeof s.lng === 'number' ? s.lng : STREET_VIEW_PRESETS.kct.lng;
    openGmStreetViewAt(targetLat, targetLng, { fallbackToKct: true });
  } else if (!s.streetView && isStreetViewVisible()) {
    exitGmStreetView();
  }
}

function setStreetStatus(buttonText, noteText) {
  const btn = document.getElementById('gStreetBtn');
  const note = document.getElementById('gStreetNote');
  if (!btn || !note) return;
  btn.disabled = true;
  btn.classList.remove('active');
  btn.textContent = buttonText;
  note.textContent = noteText;
  showHud();
}

function setVisitStatus(message, busy = false, reveal = true) {
  visitSearchActive = reveal;
  const btn = document.getElementById('gVisitBtn');
  const note = document.getElementById('gVisitNote');
  if (btn) {
    btn.disabled = busy;
    btn.textContent = busy ? '...' : 'GO';
  }
  if (note) note.textContent = message;
  updateVisitUi();
  updateStreetUi();
}

function updateVisitUi() {
  const shell = document.getElementById('gVisitShell');
  const note = document.getElementById('gVisitNote');
  if (!shell) return;
  const mapVisible = !!gmap && document.getElementById('gMapContainer').style.display === 'block';
  const panoramaVisible = isStreetViewVisible();
  const showVisit = mapVisible && !panoramaVisible;
  shell.style.display = showVisit ? 'flex' : 'none';
  if (note) note.style.display = showVisit && visitSearchActive ? 'block' : 'none';
  if (showVisit && !hudUserClosed) showHud();
}

function syncStreetViewMode() {
  const panoramaVisible = isStreetViewVisible();
  const wrap = document.getElementById('mapWrap');
  wrap?.classList.toggle('street-view-active', panoramaVisible);
  document.getElementById('hdrStreetBtn')?.classList.toggle('on', panoramaVisible);

  const container3d = document.getElementById('gMap3dContainer');
  const iframeWrap = document.getElementById('gmSvIframeWrap');
  const exitBar = document.getElementById('gmSvExitBar');
  const exitBtn = document.getElementById('gmSvExitBtn');
  const minimapWrap = document.getElementById('gmSvMinimapWrap');

  if (panoramaVisible) {
    // If entering Street View from 3D Kigali, temporarily hide 3D WebGL canvas so 360° Street View fills viewport
    if (is3dActive && container3d && container3d.style.display !== 'none') {
      returnTo3dAfterStreetView = true;
      stopKigali3DOrbit();
      container3d.style.display = 'none';
    }
    if (iframeWrap) iframeWrap.style.display = 'block';
    if (exitBar) {
      exitBar.style.display = 'flex';
      exitBar.querySelectorAll('.gm-sv-hop-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.svHop === activeStreetPreset);
      });
    }
    if (exitBtn) {
      exitBtn.textContent = returnTo3dAfterStreetView ? '← BACK TO 3D KIGALI' : '✕ EXIT STREET VIEW';
    }
    if (minimapWrap) minimapWrap.style.display = 'block';
    syncSvMinimap();
  } else {
    if (iframeWrap) iframeWrap.style.display = 'none';
    if (exitBar) exitBar.style.display = 'none';
    if (minimapWrap) minimapWrap.style.display = 'none';
    activeStreetPreset = '';

    // Restore 3D Kigali automatically if user launched Street View from 3D Kigali!
    if (returnTo3dAfterStreetView) {
      returnTo3dAfterStreetView = false;
      if (is3dActive && container3d) {
        container3d.style.display = 'block';
        const { lat, lng, heading } = streetViewState;
        if (lat >= -2.10 && lat <= -1.80 && lng >= 29.92 && lng <= 30.24) {
          flyKigali3DTo(lat, lng, { zoom: 16.9, tilt: 62, heading: heading ?? 34 });
        }
      }
    }
  }

  setBoundaryOverlaysVisible(!panoramaVisible && document.getElementById('gMapContainer')?.style.display === 'block');
  updateVisitUi();
  update3dUi();
  updateStreetUi();
  syncMobileHudToggleBtn();
}

function loadAPI() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    if (window.google?.maps) {
      resolve();
      return;
    }

    if (!API_KEY) {
      reject(new Error('Set VITE_GOOGLE_MAPS_API_KEY in .env to enable Google Maps Satellite View.'));
      return;
    }

    const previousAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      previousAuthFailure?.();
      if (is3dActive) return;
      showGoogleMapError(new Error('Invalid Google Maps API Key'));
    };

    window.__kwGmReady = resolve;
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${API_KEY}&libraries=places,geocoding&loading=async&callback=__kwGmReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google Maps API failed to load'));
    document.head.appendChild(s);
  });
  return apiPromise;
}

function formatCoord(lat, lng) {
  return (
    `${Math.abs(lat).toFixed(4)} ${lat < 0 ? 'S' : 'N'}, ` +
    `${Math.abs(lng).toFixed(4)} ${lng < 0 ? 'W' : 'E'}`
  );
}

function syncCoordDisplay(latLng) {
  if (!latLng) return;
  const el = document.getElementById('coordD');
  if (el) el.textContent = formatCoord(latLng.lat(), latLng.lng());
}

function clampGmZoom(value) {
  return Math.max(GM_MIN_ZOOM, Math.min(GM_MAX_ZOOM, Math.round(+value || GM_MIN_ZOOM)));
}

export function syncGmZoomControl() {
  if (!gmap) return;
  const zoom = clampGmZoom(gmap.getZoom());
  const slider = document.getElementById('zoomSlider');
  const val = document.getElementById('zoomVal');
  if (slider) {
    slider.min = String(GM_MIN_ZOOM);
    slider.max = String(GM_MAX_ZOOM);
    slider.step = '1';
    slider.value = String(zoom);
  }
  if (val) val.textContent = `Z${zoom}`;
  document.getElementById('mapWrap')?.classList.add('crt-zoom');
}

export function setGmZoom(value) {
  if (is3dActive) {
    setKigali3DZoomLevel(value);
    const val = document.getElementById('zoomVal');
    if (val) val.textContent = '3D';
    return;
  }
  if (!gmap) return;
  gmap.setZoom(clampGmZoom(value));
  syncGmZoomControl();
}

export function zoomGmIn() {
  if (is3dActive) {
    adjustKigali3DZoom(0.65);
    return;
  }
  if (!gmap) return;
  setGmZoom((gmap.getZoom() || GM_MIN_ZOOM) + 1);
}

export function zoomGmOut() {
  if (is3dActive) {
    adjustKigali3DZoom(-0.65);
    return;
  }
  if (!gmap) return;
  setGmZoom((gmap.getZoom() || GM_MIN_ZOOM) - 1);
}

function update3dUi(noteMsg = '') {
  const shell = document.getElementById('g3dShell');
  const btn = document.getElementById('g3dBtn');
  const orbitBtn = document.getElementById('g3dOrbitBtn');
  const baseBtn = document.getElementById('g3dBaseBtn');
  const presets = document.getElementById('g3dPresets');
  const note = document.getElementById('g3dNote');
  if (!shell || !btn) return;

  const crtVisible = document.getElementById('gMapContainer')?.style.display === 'block';
  const inPanorama = isStreetViewVisible();
  shell.style.display = (crtVisible && !inPanorama) ? 'flex' : 'none';

  btn.classList.toggle('active', is3dActive);
  btn.textContent = is3dActive ? '✕ EXIT 3D KIGALI' : '▲ 3D KIGALI';

  const orbiting = isKigali3DOrbiting();
  if (orbitBtn) {
    orbitBtn.style.display = is3dActive ? 'inline-block' : 'none';
    orbitBtn.classList.toggle('active', orbiting);
    orbitBtn.textContent = orbiting ? '■ STOP' : '↻ ORBIT';
  }
  if (baseBtn) {
    baseBtn.style.display = is3dActive ? 'inline-block' : 'none';
    const photoreal = isPhotorealistic3DActive();
    baseBtn.classList.toggle('active', active3dBase === 'hybrid');
    if (photoreal) {
      baseBtn.textContent = active3dBase === 'hybrid' ? 'HIDE MASSING' : '3D MASSING';
    } else {
      baseBtn.textContent = active3dBase === 'hybrid' ? 'DARK MAP' : 'SATELLITE';
    }
  }
  if (presets) {
    presets.style.display = is3dActive ? 'flex' : 'none';
    presets.querySelectorAll('.gm-3d-preset').forEach(b => {
      b.classList.toggle('active', b.dataset['3dPreset'] === active3dPreset);
    });
  }
  if (note) {
    note.style.display = (is3dActive || !!noteMsg) ? 'block' : 'none';
    const defaultNote = isPhotorealistic3DActive()
      ? 'Google Map Tiles API · Photorealistic 3D Tiles active · Shift+Drag to tilt & rotate'
      : 'Google Map Tiles API (3D Tiles) · Shift+Drag to tilt & rotate';
    note.textContent = noteMsg || defaultNote;
  }
}

function updateStreetUi(customNote = '') {
  const shell = document.getElementById('gStreetShell');
  const btn = document.getElementById('gStreetBtn');
  const covBtn = document.getElementById('gStreetCoverageBtn');
  const presets = document.getElementById('gStreetPresets');
  const note = document.getElementById('gStreetNote');
  if (!shell || !btn || !note) return;

  const mapVisible = document.getElementById('gMapContainer')?.style.display === 'block';
  const inPanorama = isStreetViewVisible();
  if (!mapVisible || inPanorama) {
    shell.style.display = 'none';
    return;
  }

  shell.style.display = 'flex';
  btn.disabled = false;
  btn.classList.remove('active');

  if (covBtn) {
    covBtn.classList.toggle('active', streetCoverageOn);
    covBtn.textContent = streetCoverageOn ? '✕ BLUE ROADS' : 'BLUE ROADS';
  }

  if (presets) {
    presets.querySelectorAll('.gm-street-preset').forEach(b => {
      b.classList.toggle('active', b.dataset.svPreset === activeStreetPreset);
    });
  }

  if (customNote) {
    btn.textContent = '🚶 STREET VIEW';
    note.textContent = customNote;
    if (!hudUserClosed) showHud();
    return;
  }

  if (is3dActive) {
    btn.textContent = '🚶 STREET VIEW HERE';
    note.textContent = 'Click 🚶 on any 3D skyscraper, double-click a 3D street, or pick a preset.';
    if (!hudUserClosed) showHud();
    return;
  }

  if (streetCoverageOn) {
    btn.textContent = '🚶 ENTER STREET VIEW';
    note.textContent = 'Blue Street View roads active — click any blue road on the map to drop in!';
    if (!hudUserClosed) showHud();
    return;
  }

  if (streetCoveragePending) {
    btn.textContent = '🚶 SCANNING...';
    note.textContent = 'Checking nearby Google Street View 360° panorama...';
    if (!hudUserClosed) showHud();
    return;
  }

  if (streetCandidate) {
    btn.textContent = '🚶 ENTER STREET VIEW';
    note.textContent = streetCandidate.description || '360° Street View ready at viewport center';
    if (!hudUserClosed) showHud();
    return;
  }

  const zoom = gmap?.getZoom() || 0;
  btn.textContent = '🚶 STREET VIEW';
  note.textContent = zoom < STREET_VIEW_MIN_ZOOM
    ? 'Click to jump to Kigali Street View, or enable BLUE ROADS to click any street.'
    : 'Click a preset above or enable BLUE ROADS to pick a nearby covered road.';
  if (!hudUserClosed) showHud();
}

function scheduleStreetViewCheck() {
  if (!gmap || !streetViewService) return;
  clearTimeout(streetCheckTimer);
  streetCheckTimer = setTimeout(() => {
    const zoom = gmap.getZoom() || 0;
    if (zoom < STREET_VIEW_MIN_ZOOM) {
      streetCandidate = null;
      streetCoveragePending = false;
      updateStreetUi();
      return;
    }

    const center = gmap.getCenter();
    if (!center) return;

    const seq = ++streetCheckSeq;
    streetCoveragePending = true;
    updateStreetUi();

    streetViewService.getPanorama(
      {
        location: center,
        radius: STREET_VIEW_RADIUS_METERS,
        preference: google.maps.StreetViewPreference.NEAREST,
        source: google.maps.StreetViewSource.DEFAULT,
      },
      (data, status) => {
        if (seq !== streetCheckSeq) return;
        streetCoveragePending = false;
        if (status === google.maps.StreetViewStatus.OK && data?.location?.latLng) {
          streetCandidate = {
            latLng: data.location.latLng,
            pano: data.location.pano,
            description: data.location.description || 'Verified Kigali coverage',
          };
        } else {
          streetCandidate = null;
        }
        updateStreetUi();
      }
    );
  }, 350);
}

function createEventIcon(color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">` +
    `<circle cx="9" cy="9" r="7" fill="${color}" fill-opacity="0.35" stroke="${color}" stroke-width="2"/>` +
    `<circle cx="9" cy="9" r="3" fill="${color}"/>` +
    `</svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(18, 18),
    anchor: new google.maps.Point(9, 9),
  };
}

function createVisitIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">` +
    `<circle cx="13" cy="13" r="11" fill="#00ff88" fill-opacity="0.22" stroke="#00ff88" stroke-width="2"/>` +
    `<circle cx="13" cy="13" r="4" fill="#00ff88"/>` +
    `<line x1="13" y1="2" x2="13" y2="7" stroke="#00ff88" stroke-width="2"/>` +
    `<line x1="13" y1="19" x2="13" y2="24" stroke="#00ff88" stroke-width="2"/>` +
    `<line x1="2" y1="13" x2="7" y2="13" stroke="#00ff88" stroke-width="2"/>` +
    `<line x1="19" y1="13" x2="24" y2="13" stroke="#00ff88" stroke-width="2"/>` +
    `</svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(26, 26),
    anchor: new google.maps.Point(13, 13),
  };
}

function geometryToGmPaths(geometry) {
  if (!geometry) return [];
  const paths = [];
  if (geometry.type === 'Polygon') {
    geometry.coordinates.forEach(ring => {
      paths.push(ring.map(coord => ({ lat: coord[1], lng: coord[0] })));
    });
  } else if (geometry.type === 'MultiPolygon') {
    geometry.coordinates.forEach(poly => {
      poly.forEach(ring => {
        paths.push(ring.map(coord => ({ lat: coord[1], lng: coord[0] })));
      });
    });
  }
  return paths;
}

function normalizeProvinceKey(raw) {
  const s = (raw || '').toLowerCase().trim();
  if (!s) return '';
  if (s.includes('kigali')) return 'kigali';
  if (s.includes('east')) return 'eastern';
  if (s.includes('north')) return 'northern';
  if (s.includes('west')) return 'western';
  if (s.includes('south')) return 'southern';
  return s;
}

export function fitGmToRegion() {
  if (!gmap || !window.google?.maps) return;
  const sidePanelOpen = !!(
    document.getElementById('distPanel')?.classList.contains('open') ||
    document.getElementById('sectPanel')?.classList.contains('open')
  );
  const kivuPanelOpen = !!document.getElementById('kivuPanel')?.classList.contains('open');
  gmap.fitBounds(INITIAL_VIEW_BOUNDS, {
    top: 20,
    bottom: 36,
    left: kivuPanelOpen ? 242 : 20,
    right: sidePanelOpen ? 226 : 28,
  });
}

export function resetGmView() {
  if (is3dActive) {
    flyKigali3DPreset('cbd');
    return;
  }
  clearGmSectorHighlight();
  applyDistrictHighlightToGoogleMap('');
  selectedKivuRuralKey = '';
  hoveredKivuRuralKey = '';
  selectedKivuTerritoryKey = '';
  hoveredKivuTerritoryKey = '';
  syncKivuPanelSelectionUi();
  syncBoundaryZoomStyles();
  fitGmToRegion();
  syncGmZoomControl();
}

function set3dSituationPanelHidden(hidden) {
  const sPan = document.getElementById('sPan');
  if (hidden) {
    document.body.classList.add('kigali-3d-mode');
    if (sPan) {
      if (!sPan.classList.contains('panel-closed')) {
        sPan.classList.add('panel-closed');
        sPan.dataset.closedBy3d = 'true';
      }
      if (sPan.classList.contains('mob-open')) {
        sPan.classList.remove('mob-open');
        document.getElementById('mobBackdrop')?.classList.remove('vis');
        sPan.dataset.closedBy3d = 'true';
      }
    }
  } else {
    document.body.classList.remove('kigali-3d-mode');
    if (sPan && sPan.dataset.closedBy3d === 'true') {
      delete sPan.dataset.closedBy3d;
      if (sPan.dataset.closedBySector !== 'true' && sPan.dataset.closedByKivu !== 'true') {
        sPan.classList.remove('panel-closed');
      }
    }
  }
}

export async function toggleKigali3D() {
  const btn = document.getElementById('g3dBtn');
  const container3d = document.getElementById('gMap3dContainer');
  if (!container3d) return;

  if (is3dActive) {
    is3dActive = false;
    stopKigali3DOrbit();
    set3dSituationPanelHidden(false);
    container3d.style.display = 'none';
    const c = getKigali3DCenter();
    if (gmap && c) {
      gmap.panTo(c);
      if ((gmap.getZoom() || 9) < 13) gmap.setZoom(14);
    }
    update3dUi();
    updateStreetUi();
    syncGmZoomControl();
    resetHudTimer();
    return;
  }

  if (isStreetViewVisible()) {
    exitGmStreetView();
  }
  closeKivuPanel({ manual: false });
  set3dSituationPanelHidden(true);

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'LOADING 3D...';
  }

  try {
    const [, mod] = await Promise.all([loadAPI(), loadKigali3d()]);
    is3dActive = true;
    container3d.style.display = 'block';
    await mod.mountKigali3DOverlay(container3d, (lat, lng) => {
      const el = document.getElementById('coordD');
      if (el) el.textContent = formatCoord(lat, lng);
    });
    if (isPhotorealistic3DActive()) {
      active3dBase = 'roadmap';
    }
    showHud();
    clearTimeout(hudTimer);

    const sectLower = (selectedSectorName || '').toLowerCase().trim();
    if (sectLower === 'nyamirambo' || sectLower === 'rwezamenyo') {
      flyKigali3DPreset('nyamirambo');
    } else if (sectLower === 'muhima') {
      flyKigali3DPreset('muhima');
    } else if (sectLower === 'kimihurura' || sectLower === 'kacyiru') {
      flyKigali3DPreset('kcc');
    } else {
      flyKigali3DPreset('cbd');
    }

    const val = document.getElementById('zoomVal');
    if (val) val.textContent = '3D';
    update3dUi();
    updateStreetUi();
  } catch (err) {
    console.warn('3D Kigali initialization failed:', err);
    is3dActive = false;
    set3dSituationPanelHidden(false);
    container3d.style.display = 'none';
    update3dUi(`3D error: ${err?.message || 'Could not load 3D tiles'}`);
    updateStreetUi();
  } finally {
    if (btn) btn.disabled = false;
    if (is3dActive) update3dUi();
  }
}

export function flyKigali3DPreset(key) {
  const presets = k3dMod?.KIGALI_3D_PRESETS;
  if (!presets) return;
  const preset = presets[key] || presets.cbd;
  active3dPreset = presets[key] ? key : 'cbd';
  highlightKigali3DSector('');
  flyKigali3DTo(preset.lat, preset.lng, {
    zoom: preset.zoom,
    tilt: preset.tilt,
    heading: preset.heading,
  });
  update3dUi(`3D Skyline: ${preset.label}`);
}

export function orbitKigali3D() {
  if (!is3dActive) return;
  const started = startKigali3DOrbit(() => update3dUi());
  update3dUi(started ? '360° Skyline Orbit active · Click STOP to pause' : '');
}

export function toggleKigali3DBase() {
  if (!is3dActive) return;
  active3dBase = toggleKigali3DBasemap();
  if (isPhotorealistic3DActive()) {
    update3dUi(active3dBase === 'hybrid'
      ? 'Google Photorealistic 3D Tiles + 3D Massing Overlay active'
      : 'Google Photorealistic 3D Tiles active · Shift+Drag to rotate');
    return;
  }
  update3dUi(active3dBase === 'hybrid'
    ? 'Satellite Base + 3D Buildings active'
    : 'Dark Vector Base + 62° 3D Tilt active · Shift+Drag to rotate');
}

window.toggleKigali3D = toggleKigali3D;
window.flyKigali3DPreset = flyKigali3DPreset;
window.orbitKigali3D = orbitKigali3D;
window.toggleKigali3DBase = toggleKigali3DBase;

function escapeAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export async function buildKivuPanelTable(filter = currentKivuFilter) {
  currentKivuFilter = filter || 'all';
  const body = document.getElementById('kivuPanelBody');
  if (!body) return;
  await ensureKivuData();

  document.querySelectorAll('.kivu-filter-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.kivuFilter === currentKivuFilter);
  });

  const allFeatures = (kivuRuralAdminJson?.features || []).map(f => f.properties || {});
  const filtered = currentKivuFilter === 'all'
    ? allFeatures
    : allFeatures.filter(p => p.kind === currentKivuFilter);

  const provinces = [
    { name: 'Nord-Kivu', color: '#38bdf8' },
    { name: 'Sud-Kivu', color: '#60a5fa' },
  ];

  body.innerHTML = provinces.map(({ name: prov, color }) => {
    const provItems = filtered.filter(p => p.province === prov);
    if (!provItems.length) return '';

    const byTerr = new Map();
    provItems.forEach(item => {
      const list = byTerr.get(item.territory) || [];
      list.push(item);
      byTerr.set(item.territory, list);
    });

    const terrNames = [...byTerr.keys()].sort((a, b) => a.localeCompare(b));
    const terrHtml = terrNames.map(terr => {
      const tKey = `${prov}:${terr}`;
      const tKeyEsc = escapeAttr(tKey);
      const list = byTerr.get(terr) || [];
      const rowsHtml = list
        .slice()
        .sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'Secteur' ? -1 : 1;
          return (a.name || '').localeCompare(b.name || '');
        })
        .map(item => {
          const key = `${prov}:${terr}:${item.name}`;
          const keyEsc = escapeAttr(key);
          const isSec = item.kind === 'Secteur';
          const dotColor = isSec ? '#2979ff' : '#60a5fa';
          const tagCls = isSec ? 'secteur' : 'chefferie';
          const tagTxt = isSec ? 'SEC' : 'CHEF';
          return (
            `<div class="kivu-row" data-kivu-key="${keyEsc}"` +
            ` onmouseenter="window.hoverKivuRural('${keyEsc}', true)"` +
            ` onmouseleave="window.hoverKivuRural('${keyEsc}', false)"` +
            ` onclick="window.focusKivuRural('${keyEsc}')">` +
            `<span class="kivu-dot" style="background:${dotColor}"></span>` +
            `<span class="kivu-name" title="${escapeAttr(item.kind + ' de ' + item.name)}">${item.name}</span>` +
            `<span class="kivu-kind-tag ${tagCls}">${tagTxt}</span>` +
            `</div>`
          );
        })
        .join('');

      return (
        `<div class="kivu-terr-group">` +
        `<div class="kivu-terr-hdr" data-kivu-terr="${tKeyEsc}"` +
        ` onmouseenter="window.hoverKivuTerritory('${tKeyEsc}', true)"` +
        ` onmouseleave="window.hoverKivuTerritory('${tKeyEsc}', false)"` +
        ` onclick="window.focusKivuTerritory('${tKeyEsc}')" title="Zoom to Territoire de ${escapeAttr(terr)}">` +
        `<span>TERR. ${terr.toUpperCase()}</span>` +
        `<span class="kivu-terr-count">${list.length}</span>` +
        `</div>` +
        rowsHtml +
        `</div>`
      );
    }).join('');

    return (
      `<div class="kivu-prov-section">` +
      `<div class="kivu-prov-hdr" style="color:${color}">` +
      `${prov.toUpperCase()} <span class="kivu-prov-count">${provItems.length}</span>` +
      `</div>` +
      terrHtml +
      `</div>`
    );
  }).join('');

  kivuPanelBuilt = true;
  syncKivuPanelSelectionUi();
}

function syncKivuPanelSelectionUi(scrollActiveIntoView = false) {
  let activeEl = null;
  document.querySelectorAll('.kivu-row').forEach(row => {
    const k = row.getAttribute('data-kivu-key');
    const isAct = !!selectedKivuRuralKey && k === selectedKivuRuralKey;
    const isHov = !!hoveredKivuRuralKey && k === hoveredKivuRuralKey;
    row.classList.toggle('active', isAct);
    row.classList.toggle('hovered', isHov && !isAct);
    if (isAct) activeEl = row;
  });
  document.querySelectorAll('.kivu-terr-hdr').forEach(hdr => {
    const tk = hdr.getAttribute('data-kivu-terr');
    hdr.classList.toggle('active', !!selectedKivuTerritoryKey && tk === selectedKivuTerritoryKey);
  });
  if (scrollActiveIntoView && activeEl) {
    activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

export function openKivuPanel(opts = {}) {
  // On mobile & small screens, never auto-pop the Kivu left menu on hover (maximizes map space)
  if (isSmallViewport() && !opts.force) return;
  if (!opts.force && Date.now() < kivuHoverCooldownUntil) return;
  if (!kivuPanelBuilt) buildKivuPanelTable('all');

  const panel = document.getElementById('kivuPanel');
  const wrap = document.getElementById('mapWrap');
  const sPan = document.getElementById('sPan');

  // Hide Situation Overview while in Kivu mode
  document.body.classList.add('kivu-mode');
  if (sPan) {
    if (!sPan.classList.contains('panel-closed')) {
      sPan.classList.add('panel-closed');
      sPan.dataset.closedByKivu = 'true';
    }
    if (sPan.classList.contains('mob-open')) {
      sPan.classList.remove('mob-open');
      document.getElementById('mobBackdrop')?.classList.remove('vis');
      sPan.dataset.closedByKivu = 'true';
    }
  }

  // Hide left-side Kigali sector info popup if open so left menus never overlap
  const sip = document.getElementById('sectInfoPopup');
  if (sip) sip.style.display = 'none';

  panel?.classList.add('open');
  wrap?.classList.add('kivu-open');
}

export function closeKivuPanel(opts = {}) {
  if (opts.manual) {
    kivuHoverCooldownUntil = Date.now() + 1400;
  }
  const panel = document.getElementById('kivuPanel');
  const wrap = document.getElementById('mapWrap');
  panel?.classList.remove('open');
  wrap?.classList.remove('kivu-open');
  document.body.classList.remove('kivu-mode');

  hoveredKivuRuralKey = '';
  hoveredKivuTerritoryKey = '';
  if (opts.clearSelection !== false) {
    selectedKivuRuralKey = '';
    selectedKivuTerritoryKey = '';
  }
  syncKivuPanelSelectionUi();
  syncBoundaryZoomStyles();
  hideGmTooltip();

  // Restore Situation Overview if it was auto-hidden when entering Kivu mode
  const sPan = document.getElementById('sPan');
  if (sPan && sPan.dataset.closedByKivu === 'true') {
    delete sPan.dataset.closedByKivu;
    if (sPan.dataset.closedBySector !== 'true') {
      sPan.classList.remove('panel-closed');
    }
  }
}

export function clearKivuSelection() {
  selectedKivuRuralKey = '';
  hoveredKivuRuralKey = '';
  selectedKivuTerritoryKey = '';
  hoveredKivuTerritoryKey = '';
  syncKivuPanelSelectionUi();
  syncBoundaryZoomStyles();
  if (gmap) {
    fitGmToRegion();
    syncGmZoomControl();
  }
}

export function focusGmKivuRural(key) {
  if (!key) return;
  openKivuPanel({ force: true });
  selectedKivuTerritoryKey = '';
  selectedKivuRuralKey = selectedKivuRuralKey === key ? '' : key;
  syncKivuPanelSelectionUi(true);
  syncBoundaryZoomStyles();

  if (selectedKivuRuralKey && gmap && window.google?.maps) {
    const item = gmKivuRuralOverlays.find(x => x.key === key);
    if (item?.paths?.length) {
      const b = new google.maps.LatLngBounds();
      item.paths.forEach(ring => ring.forEach(pt => b.extend(pt)));
      const sidePanelOpen = !!(
        document.getElementById('distPanel')?.classList.contains('open') ||
        document.getElementById('sectPanel')?.classList.contains('open')
      );
      gmap.fitBounds(b, {
        top: 48,
        bottom: 52,
        left: 256,
        right: sidePanelOpen ? 236 : 48,
      });
      syncGmZoomControl();
    }
  }
}

export function hoverGmKivuRural(key, entering) {
  hoveredKivuRuralKey = entering ? (key || '') : '';
  syncKivuPanelSelectionUi(false);
  syncBoundaryZoomStyles();
}

export function focusGmKivuTerritory(tKey) {
  if (!tKey) return;
  openKivuPanel({ force: true });
  selectedKivuRuralKey = '';
  selectedKivuTerritoryKey = selectedKivuTerritoryKey === tKey ? '' : tKey;
  syncKivuPanelSelectionUi(false);
  syncBoundaryZoomStyles();

  if (selectedKivuTerritoryKey && gmap && window.google?.maps) {
    const item = gmKivuTerritoryOverlays.find(x => x.key === tKey);
    if (item?.paths?.length) {
      const b = new google.maps.LatLngBounds();
      item.paths.forEach(ring => ring.forEach(pt => b.extend(pt)));
      const sidePanelOpen = !!(
        document.getElementById('distPanel')?.classList.contains('open') ||
        document.getElementById('sectPanel')?.classList.contains('open')
      );
      gmap.fitBounds(b, {
        top: 44,
        bottom: 48,
        left: 252,
        right: sidePanelOpen ? 232 : 44,
      });
      syncGmZoomControl();
    }
  }
}

export function hoverGmKivuTerritory(tKey, entering) {
  hoveredKivuTerritoryKey = entering ? (tKey || '') : '';
  syncBoundaryZoomStyles();
}

window.openKivuPanel = openKivuPanel;
window.closeKivuPanel = (opts) => closeKivuPanel({ manual: true, ...opts });
window.clearKivuSelection = clearKivuSelection;
window.filterKivuPanel = (f) => buildKivuPanelTable(f);
window.focusKivuRural = focusGmKivuRural;
window.hoverKivuRural = hoverGmKivuRural;
window.focusKivuTerritory = focusGmKivuTerritory;
window.hoverKivuTerritory = hoverGmKivuTerritory;

export function clearGmDistrictHighlight() {
  applyDistrictHighlightToGoogleMap('');
}

function hideGmTooltip() {
  const ttip = document.getElementById('ttip');
  if (!ttip) return;
  ttip.classList.remove('vis');
  ttip.style.opacity = '';
}

function showGmTooltip(domEvent, html) {
  const ttip = document.getElementById('ttip');
  const wrap = document.getElementById('mapWrap');
  if (!ttip || !wrap || !domEvent) return;
  const rect = wrap.getBoundingClientRect();
  ttip.innerHTML = html;
  ttip.style.left = `${domEvent.clientX - rect.left}px`;
  ttip.style.top = `${domEvent.clientY - rect.top}px`;
  ttip.style.opacity = '1';
  ttip.classList.add('vis');
}

function setBoundaryOverlaysVisible(visible) {
  const targetMap = visible ? gmap : null;
  [
    gmKivuHitOverlays,
    gmKivuOverlays,
    gmKivuTerritoryOverlays,
    gmKivuRuralOverlays,
    gmCountryOverlays,
    gmProvinceOverlays,
    gmDistrictOverlays,
    gmSectorOverlays,
  ].forEach(list => {
    list.forEach(item => item.polygon?.setMap(targetMap));
  });
  if (!visible) {
    [gmKivuLabels, gmKivuTerritoryLabels, gmKivuRuralLabels].forEach(list => {
      list.forEach(m => m.setMap(null));
    });
    hideGmTooltip();
  } else {
    syncBoundaryZoomStyles();
  }
}

function syncBoundaryZoomStyles() {
  if (!gmap) return;
  const zoom = gmap.getZoom() || GM_MIN_ZOOM;
  const panoramaVisible = isStreetViewVisible();
  const mapVisible = !panoramaVisible && document.getElementById('gMapContainer')?.style.display === 'block';

  // 1. Zoom-adaptive screen-fixed Kivu labels (bigger area names hide when zooming into territories/sectors/chiefdoms)
  const showKivuProvLabels = mapVisible && zoom <= 9;
  gmKivuLabels.forEach(m => {
    const wantMap = showKivuProvLabels ? gmap : null;
    if (m.getMap() !== wantMap) m.setMap(wantMap);
  });

  const showKivuTerrLabels = mapVisible && zoom >= 9 && zoom <= 10;
  gmKivuTerritoryLabels.forEach(m => {
    const wantMap = showKivuTerrLabels ? gmap : null;
    if (m.getMap() !== wantMap) m.setMap(wantMap);
  });

  const showKivuRuralLabels = mapVisible && zoom >= 10;
  gmKivuRuralLabels.forEach(m => {
    const wantMap = showKivuRuralLabels ? gmap : null;
    if (m.getMap() !== wantMap) m.setMap(wantMap);
  });

  // 2. Blue Kivu Territory & 40 Rural Administrative (12 Sectors + 28 Chiefdoms) stroke weights
  const kivuTerWeight = zoom >= 10 ? 2.35 : 1.9;
  gmKivuTerritoryOverlays.forEach(item => {
    const isSelT = selectedKivuTerritoryKey === item.key;
    const isHovT = hoveredKivuTerritoryKey === item.key;
    item.polygon?.setOptions({
      strokeColor: (isSelT || isHovT) ? '#93c5fd' : '#0077ff',
      strokeOpacity: (isSelT || isHovT) ? 1.0 : 0.94,
      strokeWeight: isSelT ? 3.0 : (isHovT ? 2.7 : kivuTerWeight),
      fillColor: '#2563eb',
      fillOpacity: isSelT ? 0.12 : (isHovT ? 0.08 : 0),
      zIndex: (isSelT || isHovT) ? 4 : 2,
    });
  });

  const kivuRuralWeight = zoom >= 11 ? 1.55 : zoom >= 10 ? 1.3 : 1.05;
  const kivuRuralOpacity = zoom >= 10 ? 0.92 : 0.80;
  gmKivuRuralOverlays.forEach(item => {
    const isSel = selectedKivuRuralKey === item.key;
    const isHov = hoveredKivuRuralKey === item.key;
    const active = isSel || isHov;
    const isSecteur = item.kind === 'Secteur';
    item.polygon?.setOptions({
      strokeColor: active ? '#93c5fd' : (isSecteur ? '#2979ff' : '#3b82f6'),
      strokeOpacity: active ? 1.0 : kivuRuralOpacity,
      strokeWeight: isSel ? 2.7 : (isHov ? 2.35 : kivuRuralWeight),
      fillColor: active ? '#3b82f6' : (isSecteur ? '#1d4ed8' : '#2563eb'),
      fillOpacity: isSel ? 0.24 : (isHov ? 0.18 : (isSecteur ? 0.08 : 0.05)),
      zIndex: active ? 4 : 1,
    });
  });

  // 3. Adaptive Rwanda sector boundary crispness across country -> district -> sector zoom
  const sectWeight = zoom >= 12 ? 1.15 : zoom >= 10 ? 0.85 : 0.65;
  const sectOpacity = zoom >= 12 ? 0.82 : zoom >= 10 ? 0.54 : 0.35;
  const sectClickable = zoom >= 12;
  gmSectorOverlays.forEach(item => {
    item.polygon?.setOptions({
      strokeWeight: sectWeight,
      strokeOpacity: sectOpacity,
      clickable: sectClickable && item.interactive,
    });
  });

  // 4. Slightly crisper Rwanda district stroke when zoomed in
  const distWeight = zoom >= 11 ? 1.65 : 1.25;
  const targetLower = selectedDistrictName.toLowerCase().trim();
  gmDistrictOverlays.forEach(item => {
    const isTarget = !!targetLower && item.lower === targetLower;
    if (!isTarget) {
      item.polygon?.setOptions({ strokeWeight: distWeight });
    }
  });
}

function initKivuOverlays() {
  if (!gmap || gmKivuOverlays.length) return;

  const transparentIcon = {
    url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    scaledSize: new google.maps.Size(1, 1),
    anchor: new google.maps.Point(0, 0),
  };

  // A. All 40 Rural Administrative Subdivisions in Blue: 12 Sectors (Secteurs) + 28 Chiefdoms (Chefferies)
  const ruralFeatures = kivuRuralAdminJson?.features || [];
  ruralFeatures.forEach(feature => {
    const paths = geometryToGmPaths(feature.geometry);
    if (!paths.length) return;
    const { name = '', kind = 'Chefferie', territory = '', province = '', center } = feature.properties || {};
    const isSecteur = kind === 'Secteur';
    const key = `${province}:${territory}:${name}`;

    const polygon = new google.maps.Polygon({
      paths,
      strokeColor: isSecteur ? '#2979ff' : '#3b82f6',
      strokeOpacity: 0.82,
      strokeWeight: 1.1,
      fillColor: isSecteur ? '#1d4ed8' : '#2563eb',
      fillOpacity: isSecteur ? 0.08 : 0.05,
      clickable: true,
      map: gmap,
      zIndex: 1,
    });

    const titlePrefix = isSecteur ? 'SECTEUR' : 'CHEFFERIE';
    const tipHtml =
      `<div style="padding:2px 4px;line-height:1.45">` +
      `<div style="color:#60a5fa;font-weight:700;font-size:10px;letter-spacing:0.8px">${titlePrefix} : ${name.toUpperCase()}</div>` +
      `<div style="color:#93c5fd;font-size:8.5px">Territoire de ${territory} // ${province}</div>` +
      `</div>`;

    polygon.addListener('mouseover', e => {
      openKivuPanel();
      hoveredKivuRuralKey = key;
      syncKivuPanelSelectionUi(false);
      syncBoundaryZoomStyles();
      showGmTooltip(e?.domEvent, tipHtml);
    });

    polygon.addListener('mousemove', e => {
      openKivuPanel();
      showGmTooltip(e?.domEvent, tipHtml);
    });

    polygon.addListener('mouseout', () => {
      hideGmTooltip();
      if (hoveredKivuRuralKey === key) {
        hoveredKivuRuralKey = '';
        syncKivuPanelSelectionUi(false);
        syncBoundaryZoomStyles();
      }
    });

    polygon.addListener('click', () => {
      focusGmKivuRural(key);
    });

    gmKivuRuralOverlays.push({ key, name, kind, territory, province, paths, polygon });

    if (Array.isArray(center) && center.length === 2) {
      const prefix = isSecteur ? 'S.' : 'C.';
      const lbl = new google.maps.Marker({
        position: { lat: center[1], lng: center[0] },
        map: null, // shown at zoom >= 10 by syncBoundaryZoomStyles()
        icon: transparentIcon,
        clickable: false,
        optimized: false,
        zIndex: 2,
        label: {
          text: `${prefix} ${name}`,
          color: isSecteur ? '#93c5fd' : '#bfdbfe',
          fontFamily: 'Consolas, SF Mono, Menlo, monospace',
          fontSize: '9px',
          fontWeight: '600',
        },
      });
      gmKivuRuralLabels.push(lbl);
    }
  });

  // B. All 14 Rural Territory Limits (Territoires) in Bold Blue
  const territoryFeatures = kivuRuralAdminJson?.territories || [];
  territoryFeatures.forEach(feature => {
    const paths = geometryToGmPaths(feature.geometry);
    if (!paths.length) return;
    const { name = '', province = '', center } = feature.properties || {};
    const polygon = new google.maps.Polygon({
      paths,
      strokeColor: '#0077ff',
      strokeOpacity: 0.94,
      strokeWeight: 1.95,
      fillOpacity: 0,
      clickable: false,
      map: gmap,
      zIndex: 2,
    });
    const tKey = `${province}:${name}`;
    gmKivuTerritoryOverlays.push({ key: tKey, name, province, paths, polygon });

    if (Array.isArray(center) && center.length === 2) {
      const tLbl = new google.maps.Marker({
        position: { lat: center[1], lng: center[0] },
        map: null, // shown at intermediate zoom (9-10)
        icon: transparentIcon,
        clickable: false,
        optimized: false,
        zIndex: 3,
        label: {
          text: name.toUpperCase(),
          color: '#60a5fa',
          fontFamily: 'Consolas, SF Mono, Menlo, monospace',
          fontSize: '10px',
          fontWeight: '700',
        },
      });
      gmKivuTerritoryLabels.push(tLbl);
    }
  });

  // C. Nord-Kivu & Sud-Kivu Provincial Outer Limits in Bright Blue (+ base zIndex 0 hover/click trigger)
  const features = kivuProvincesJson?.features || [];
  features.forEach(feature => {
    const paths = geometryToGmPaths(feature.geometry);
    if (!paths.length) return;
    const name = feature.properties?.shapeName || '';

    // Base transparent hit polygon (zIndex 0) so hovering/clicking cities like Goma or Bukavu also opens Kivu menu
    const hitPoly = new google.maps.Polygon({
      paths,
      strokeOpacity: 0,
      fillOpacity: 0,
      clickable: true,
      map: gmap,
      zIndex: 0,
    });
    hitPoly.addListener('mouseover', () => openKivuPanel());
    hitPoly.addListener('click', () => openKivuPanel({ force: true }));
    gmKivuHitOverlays.push({ name, polygon: hitPoly });

    const polygon = new google.maps.Polygon({
      paths,
      strokeColor: '#38bdf8',
      strokeOpacity: 0.92,
      strokeWeight: 2.5,
      fillOpacity: 0,
      clickable: false,
      map: gmap,
      zIndex: 3,
    });
    gmKivuOverlays.push({ name, polygon });
  });

  // Screen-fixed Kivu province labels (shown at overview zoom <= 9)
  [
    { text: 'NORD-KIVU', lat: -1.15, lng: 28.70 },
    { text: 'SUD-KIVU', lat: -2.52, lng: 28.48 },
  ].forEach(cfg => {
    const lblMarker = new google.maps.Marker({
      position: { lat: cfg.lat, lng: cfg.lng },
      map: gmap,
      icon: transparentIcon,
      clickable: false,
      optimized: false,
      zIndex: 3,
      label: {
        text: cfg.text,
        color: '#7dd3fc',
        fontFamily: 'Consolas, SF Mono, Menlo, monospace',
        fontSize: '11px',
        fontWeight: '700',
      },
    });
    gmKivuLabels.push(lblMarker);
  });

  syncBoundaryZoomStyles();
}

async function initCountryOverlay() {
  if (!gmap || gmCountryOverlays.length) return;
  try {
    const geojson = await getRwandaGeoJson();
    if (!gmap || gmCountryOverlays.length || !geojson?.features) return;
    geojson.features.forEach(feature => {
      const paths = geometryToGmPaths(feature.geometry);
      if (!paths.length) return;
      const polygon = new google.maps.Polygon({
        paths,
        strokeColor: '#ffb800',
        strokeOpacity: 0.98,
        strokeWeight: 3.0,
        fillOpacity: 0,
        clickable: false,
        map: gmap,
        zIndex: 5,
      });
      gmCountryOverlays.push({ polygon });
    });
  } catch (e) {
    console.warn('Could not render Rwanda country limit on Google Map', e);
  }
}

async function initProvinceOverlays() {
  if (!gmap || gmProvinceOverlays.length) return;
  try {
    const geojson = await getProvinceGeoJson();
    if (!gmap || gmProvinceOverlays.length || !geojson?.features) return;
    geojson.features.forEach(feature => {
      const rawName = feature.properties?.shapeName || feature.properties?.name || '';
      const key = normalizeProvinceKey(rawName);
      const paths = geometryToGmPaths(feature.geometry);
      if (!paths.length) return;
      const polygon = new google.maps.Polygon({
        paths,
        strokeColor: '#ffb800',
        strokeOpacity: 0.92,
        strokeWeight: 2.2,
        fillColor: '#ffb800',
        fillOpacity: 0,
        clickable: false,
        map: gmap,
        zIndex: 4,
      });
      gmProvinceOverlays.push({ name: rawName, key, polygon });
    });
    highlightGmProvince(selectedProvinceName || activeProvince || '');
  } catch (e) {
    console.warn('Could not render Rwanda province limits on Google Map', e);
  }
}

export function highlightGmProvince(name) {
  selectedProvinceName = name || '';
  const targetKey = normalizeProvinceKey(selectedProvinceName);
  gmProvinceOverlays.forEach(item => {
    const isMatch = !!targetKey && item.key === targetKey;
    item.polygon?.setOptions({
      strokeColor: '#ffb800',
      strokeOpacity: isMatch ? 1.0 : 0.92,
      strokeWeight: isMatch ? 2.9 : 2.2,
      fillColor: '#ffb800',
      fillOpacity: isMatch ? 0.10 : 0,
      zIndex: isMatch ? 5 : 4,
    });
  });
}

async function initDistrictOverlays() {
  if (!gmap || gmDistrictOverlays.length) return;
  try {
    const geojson = await getDistrictGeoJson();
    if (!gmap || gmDistrictOverlays.length || !geojson?.features) return;
    const zoom = gmap.getZoom() || GM_MIN_ZOOM;
    const baseWeight = zoom >= 11 ? 1.65 : 1.25;

    geojson.features.forEach(feature => {
      const name = (feature.properties?.shapeName || feature.properties?.name || '').trim();
      const lower = name.toLowerCase();
      const paths = geometryToGmPaths(feature.geometry);
      if (!paths.length) return;

      const polygon = new google.maps.Polygon({
        paths,
        strokeColor: '#ff4d6d',
        strokeOpacity: 0.78,
        strokeWeight: baseWeight,
        fillColor: '#ff4d6d',
        fillOpacity: 0.02,
        clickable: true,
        map: gmap,
        zIndex: 3,
      });

      polygon.addListener('click', () => {
        if (name) window.focusDistrict?.(name);
      });

      polygon.addListener('mouseover', () => {
        if (selectedDistrictName.toLowerCase().trim() !== lower) {
          polygon.setOptions({
            strokeColor: '#ffb800',
            strokeOpacity: 0.95,
            fillOpacity: 0.10,
          });
        }
      });

      polygon.addListener('mouseout', () => {
        if (selectedDistrictName.toLowerCase().trim() !== lower) {
          const z = gmap?.getZoom() || GM_MIN_ZOOM;
          polygon.setOptions({
            strokeColor: '#ff4d6d',
            strokeOpacity: 0.78,
            strokeWeight: z >= 11 ? 1.65 : 1.25,
            fillColor: '#ff4d6d',
            fillOpacity: 0.02,
          });
        }
      });

      gmDistrictOverlays.push({ name, lower, polygon });
    });

    if (selectedDistrictName) {
      applyDistrictHighlightToGoogleMap(selectedDistrictName);
    }
  } catch (e) {
    console.warn('Could not render Rwanda district limits on Google Map', e);
  }
}

function renderSectorOverlayCollection(geojson, interactiveSet) {
  if (!gmap || !geojson?.features?.length) return;
  gmSectorOverlays.forEach(item => item.polygon?.setMap(null));
  gmSectorOverlays = [];

  const zoom = gmap.getZoom() || GM_MIN_ZOOM;
  const sectWeight = zoom >= 12 ? 1.15 : zoom >= 10 ? 0.85 : 0.65;
  const sectOpacity = zoom >= 12 ? 0.82 : zoom >= 10 ? 0.54 : 0.35;
  const panoramaVisible = isStreetViewVisible();
  const visible = !panoramaVisible && document.getElementById('gMapContainer')?.style.display === 'block';

  geojson.features.forEach(feature => {
    const name = (feature.properties?.shapeName || feature.properties?.name || '').trim();
    const lower = name.toLowerCase();
    const paths = geometryToGmPaths(feature.geometry);
    if (!paths.length) return;

    const interactive = interactiveSet.has(lower);
    const polygon = new google.maps.Polygon({
      paths,
      strokeColor: '#e6eff9',
      strokeOpacity: sectOpacity,
      strokeWeight: sectWeight,
      fillColor: '#ffb800',
      fillOpacity: 0,
      clickable: zoom >= 12 && interactive,
      map: visible ? gmap : null,
      zIndex: 2,
    });

    if (interactive) {
      polygon.addListener('click', () => {
        window.focusSector?.(name);
      });
      polygon.addListener('mouseover', () => {
        polygon.setOptions({ strokeColor: '#ffb800', strokeOpacity: 0.95, fillOpacity: 0.12 });
      });
      polygon.addListener('mouseout', () => {
        const z = gmap?.getZoom() || GM_MIN_ZOOM;
        polygon.setOptions({
          strokeColor: '#e6eff9',
          strokeOpacity: z >= 12 ? 0.82 : z >= 10 ? 0.54 : 0.35,
          fillOpacity: 0,
        });
      });
    }

    gmSectorOverlays.push({ name, lower, interactive, polygon });
  });
}

async function initSectorOverlays() {
  if (!gmap || gmAllSectorsLoaded) return;
  try {
    const localSectors = await getSectorGeoJson();
    const interactiveSet = new Set(
      (localSectors?.features || [])
        .map(f => (f.properties?.shapeName || '').toLowerCase().trim())
        .filter(Boolean)
    );
    if (localSectors?.features?.length && !gmSectorOverlays.length) {
      renderSectorOverlayCollection(localSectors, interactiveSet);
    }

    const allSectors = await getAllSectorGeoJson();
    if (gmap && allSectors?.features?.length) {
      gmAllSectorsLoaded = true;
      renderSectorOverlayCollection(allSectors, interactiveSet);
    }
  } catch (e) {
    console.warn('Could not render Rwanda sector limits on Google Map', e);
  }
}

function applyDistrictHighlightToGoogleMap(name) {
  selectedDistrictName = name || '';
  const targetLower = selectedDistrictName.toLowerCase().trim();
  const zoom = gmap?.getZoom() || GM_MIN_ZOOM;
  const baseWeight = zoom >= 11 ? 1.65 : 1.25;

  gmDistrictOverlays.forEach(item => {
    const isTarget = !!targetLower && (item.lower === targetLower || item.lower.includes(targetLower) || targetLower.includes(item.lower));
    item.polygon?.setOptions({
      strokeColor: isTarget ? '#ff2244' : '#ff4d6d',
      strokeOpacity: isTarget ? 0.98 : 0.78,
      strokeWeight: isTarget ? 2.8 : baseWeight,
      fillColor: isTarget ? '#ff2244' : '#ff4d6d',
      fillOpacity: isTarget ? 0.15 : 0.02,
      zIndex: isTarget ? 6 : 3,
    });
  });
}

export function focusGmDistrict(name, lat, lng) {
  if (is3dActive) {
    const key = (name || '').toLowerCase().trim();
    if (key === 'nyarugenge') flyKigali3DPreset('cbd');
    else if (key === 'gasabo') flyKigali3DPreset('kcc');
    else {
      active3dPreset = '';
      flyKigali3DTo(lat, lng, { zoom: 15.6, tilt: 60, heading: 24 });
      update3dUi(`3D View: ${name} District`);
    }
  }
  if (!gmap) return;
  gmInitialFitPending = false;
  clearGmSectorHighlight();
  gmap.panTo({ lat, lng });
  gmap.setZoom(HYBRID_ZOOM);
  applyDistrictHighlightToGoogleMap(name);
  scheduleStreetViewCheck();
  syncGmZoomControl();
  window.__onGmChange?.('gmState', getGmState());
}

function createSectorMarkerIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34">` +
    `<circle cx="17" cy="17" r="14" fill="#ffb800" fill-opacity="0.25" stroke="#ffb800" stroke-width="2.5"/>` +
    `<circle cx="17" cy="17" r="5" fill="#ffb800" stroke="#ffffff" stroke-width="1.5"/>` +
    `<line x1="17" y1="1" x2="17" y2="8" stroke="#ffb800" stroke-width="2.5" stroke-linecap="round"/>` +
    `<line x1="17" y1="26" x2="17" y2="33" stroke="#ffb800" stroke-width="2.5" stroke-linecap="round"/>` +
    `<line x1="1" y1="17" x2="8" y2="17" stroke="#ffb800" stroke-width="2.5" stroke-linecap="round"/>` +
    `<line x1="26" y1="17" x2="33" y2="17" stroke="#ffb800" stroke-width="2.5" stroke-linecap="round"/>` +
    `</svg>`;
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(34, 34),
    anchor: new google.maps.Point(17, 17),
  };
}

export function clearGmSectorHighlight(resetName = true) {
  if (resetName) selectedSectorName = '';
  if (sectorHighlightMarker) {
    sectorHighlightMarker.setMap(null);
    sectorHighlightMarker = null;
  }
  if (sectorHighlightBoundaryCircle) {
    sectorHighlightBoundaryCircle.setMap(null);
    sectorHighlightBoundaryCircle = null;
  }
  if (sectorHighlightPolygon) {
    sectorHighlightPolygon.setMap(null);
    sectorHighlightPolygon = null;
  }
}

/**
 * Focus Google Map on a Kigali sector at zoom level 15 (satellite mode)
 * with a yellow boundary marker and yellow sector outline polygon.
 */
export async function focusGmSector(name, lat, lng) {
  gmInitialFitPending = false;
  selectedSectorName = name || '';

  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
      if (activeMarkerState.activeEvents?.length) {
        updateGmMarkers(activeMarkerState.activeEvents, activeMarkerState.day);
      }
    } catch (err) {
      console.warn('Google Maps not ready for focusGmSector', err);
      return;
    }
  }

  // Clear any active district highlight
  applyDistrictHighlightToGoogleMap('');

  if (is3dActive) {
    active3dPreset = '';
    highlightKigali3DSector(name);
    flyKigali3DTo(lat, lng, { zoom: 16.4, tilt: 62, heading: 28 });
    update3dUi(`3D Sector Focus: ${name}`);
  }

  // Initial pan to fallback coords while GeoJSON loads
  gmap.panTo({ lat, lng });
  gmap.setZoom(15);
  syncGmZoomControl();
  scheduleStreetViewCheck();

  // Reset any previous sector highlight overlays
  clearGmSectorHighlight(false);

  // 1. Prominent yellow boundary crosshair marker (at fallback coords for now)
  sectorHighlightMarker = new google.maps.Marker({
    position: { lat, lng },
    map: gmap,
    icon: createSectorMarkerIcon(),
    title: `Kigali Sector: ${name}`,
    zIndex: 120,
  });

  // 2. Subtle yellow boundary circle while polygon loads
  sectorHighlightBoundaryCircle = new google.maps.Circle({
    strokeColor: '#ffb800',
    strokeOpacity: 0.85,
    strokeWeight: 2,
    fillColor: '#ffb800',
    fillOpacity: 0.10,
    map: gmap,
    center: { lat, lng },
    radius: 900,
    zIndex: 5,
  });

  // 3. Load ADM3 sector GeoJSON, compute true centroid, and render boundary polygon
  try {
    const geojson = await getSectorGeoJson();
    if (geojson?.features && selectedSectorName === name && gmap) {
      const lower = name.toLowerCase().trim();
      const feat = geojson.features.find(f => {
        const n = (f.properties?.shapeName || '').toLowerCase().trim();
        return n === lower || n.includes(lower) || lower.includes(n);
      });
      if (feat?.geometry) {
        const paths = [];
        if (feat.geometry.type === 'Polygon') {
          feat.geometry.coordinates.forEach(ring => {
            paths.push(ring.map(c => ({ lat: c[1], lng: c[0] })));
          });
        } else if (feat.geometry.type === 'MultiPolygon') {
          feat.geometry.coordinates.forEach(poly => {
            poly.forEach(ring => {
              paths.push(ring.map(c => ({ lat: c[1], lng: c[0] })));
            });
          });
        }
        if (paths.length && selectedSectorName === name) {
          // Compute the true geographic centroid from the outer polygon ring using
          // the signed-area-weighted formula. This corrects any inaccuracy in the
          // hardcoded lat/lng fallback so the marker points to the real polygon center.
          const outerRing = paths[0];
          if (outerRing?.length >= 3) {
            let area = 0, cx = 0, cy = 0;
            for (let i = 0, j = outerRing.length - 1; i < outerRing.length; j = i++) {
              const xi = outerRing[i].lng, yi = outerRing[i].lat;
              const xj = outerRing[j].lng, yj = outerRing[j].lat;
              const f = xi * yj - xj * yi;
              area += f;
              cx += (xi + xj) * f;
              cy += (yi + yj) * f;
            }
            area *= 0.5;
            if (Math.abs(area) > 1e-10 && selectedSectorName === name) {
              const trueCenter = { lat: cy / (6 * area), lng: cx / (6 * area) };
              // Snap marker, boundary circle, and map pan to the accurate centroid
              sectorHighlightMarker?.setPosition(trueCenter);
              sectorHighlightBoundaryCircle?.setCenter(trueCenter);
              gmap.panTo(trueCenter);
            }
          }

          // Remove the placeholder circle now that the polygon is ready
          if (sectorHighlightBoundaryCircle) {
            sectorHighlightBoundaryCircle.setMap(null);
            sectorHighlightBoundaryCircle = null;
          }
          if (sectorHighlightPolygon) {
            sectorHighlightPolygon.setMap(null);
          }
          sectorHighlightPolygon = new google.maps.Polygon({
            paths,
            strokeColor: '#ffb800',
            strokeOpacity: 0.95,
            strokeWeight: 2.8,
            fillColor: '#ffb800',
            fillOpacity: 0.16,
            clickable: true,
            map: gmap,
            zIndex: 6,
          });
        }
      }
    }
  } catch (e) {
    console.warn('Could not render sector polygon on Google Map', e);
  }

  window.__onGmChange?.('gmState', getGmState());
}

export const KIGALI_CITY_TOWER = {
  name: 'Kigali City Tower',
  address: '8 KN 2 St, Nyarugenge, Kigali, Rwanda',
  lat: -1.9437,
  lng: 30.0598,
  zoom: 18,
};

export async function focusGmKigaliCityTower() {
  gmInitialFitPending = false;
  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
    } catch (err) {
      console.warn('Google Maps unavailable for Kigali City Tower focus:', err);
      return;
    }
  }

  closeKivuPanel({ manual: false });
  if (isStreetViewVisible()) {
    exitGmStreetView();
  }

  const pos = { lat: KIGALI_CITY_TOWER.lat, lng: KIGALI_CITY_TOWER.lng };
  gmap.setMapTypeId(google.maps.MapTypeId.HYBRID);
  gmap.panTo(pos);
  gmap.setZoom(KIGALI_CITY_TOWER.zoom);

  if (visitMarker) visitMarker.setMap(null);
  visitMarker = new google.maps.Marker({
    position: pos,
    map: gmap,
    icon: createVisitIcon(),
    title: `${KIGALI_CITY_TOWER.name} — ${KIGALI_CITY_TOWER.address}`,
    zIndex: 100,
  });

  lastSearchQuery = `${KIGALI_CITY_TOWER.name}, ${KIGALI_CITY_TOWER.address}`;
  lastSearchLat = KIGALI_CITY_TOWER.lat;
  lastSearchLng = KIGALI_CITY_TOWER.lng;

  const input = document.getElementById('gVisitInput');
  if (input) input.value = `${KIGALI_CITY_TOWER.name}, 8 KN 2 St, Kigali`;

  if (is3dActive) {
    active3dPreset = 'cbd';
    flyKigali3DTo(KIGALI_CITY_TOWER.lat, KIGALI_CITY_TOWER.lng, {
      zoom: 17.6,
      tilt: 64,
      heading: 34,
    });
    update3dUi(`3D Focus: ${KIGALI_CITY_TOWER.name} (${KIGALI_CITY_TOWER.address})`);
  }

  setVisitStatus(`${KIGALI_CITY_TOWER.name} — ${KIGALI_CITY_TOWER.address}`, false, true);
  syncCoordDisplay(new google.maps.LatLng(pos.lat, pos.lng));
  syncGmZoomControl();
  syncBoundaryZoomStyles();
  scheduleStreetViewCheck();
  showHud();
  window.__onGmChange?.('gmState', getGmState());
}

const KIGALI_KNOWN_PLACES = [
  { name: 'Kigali City Tower', aliases: ['kct', 'city tower', '8 kn 2 st'], address: '8 KN 2 St, Nyarugenge, Kigali', lat: -1.9437, lng: 30.0598, kind: 'building', zoom: 18 },
  { name: 'Bank of Kigali HQ', aliases: ['bk', 'bk hq', 'bank of kigali'], address: 'KN 4 Ave, Nyarugenge, Kigali', lat: -1.94885, lng: 30.06045, kind: 'business', zoom: 18 },
  { name: 'I&M Bank HQ', aliases: ['i&m bank', 'im bank', 'i and m bank'], address: 'KN 3 Ave, Nyarugenge, Kigali', lat: -1.9502, lng: 30.0608, kind: 'business', zoom: 18 },
  { name: 'CHIC Complex', aliases: ['chic', 'chic building', 'chic mall'], address: 'KN 2 Ave, Nyarugenge, Kigali', lat: -1.9453, lng: 30.0574, kind: 'building', zoom: 18 },
  { name: 'Grand Pension Plaza', aliases: ['grand pension', 'rssb grand pension'], address: 'KN 2 St, Nyarugenge, Kigali', lat: -1.9479, lng: 30.0601, kind: 'building', zoom: 18 },
  { name: 'Ubumwe Grande Hotel', aliases: ['ubumwe grande', 'ubumwe hotel'], address: 'KN 67 St, Kiyovu, Kigali', lat: -1.9509, lng: 30.0612, kind: 'business', zoom: 18 },
  { name: 'Centenary House', aliases: ['centenary', 'centenary building'], address: 'KN 4 Ave, Nyarugenge, Kigali', lat: -1.9472, lng: 30.0589, kind: 'building', zoom: 18 },
  { name: 'Kigali Convention Centre', aliases: ['kcc', 'convention center', 'convention centre', 'radisson blu', 'radisson'], address: 'KG 2 Roundabout, Kimihurura, Kigali', lat: -1.9546, lng: 30.0938, kind: 'building', zoom: 17 },
  { name: 'Kigali Heights', aliases: ['kigali heights mall', 'heights'], address: 'KG 7 Ave, Kimihurura, Kigali', lat: -1.9538, lng: 30.0919, kind: 'building', zoom: 18 },
  { name: 'Kigali Marriott Hotel', aliases: ['marriott', 'marriott hotel', 'kigali marriott'], address: 'KN 3 Ave, Nyarugenge, Kigali', lat: -1.9536, lng: 30.0622, kind: 'business', zoom: 18 },
  { name: 'Kigali Serena Hotel', aliases: ['serena', 'serena hotel', 'kigali serena'], address: 'KN 3 Ave, Kiyovu, Kigali', lat: -1.9562, lng: 30.0631, kind: 'business', zoom: 18 },
  { name: 'Hôtel des Mille Collines', aliases: ['mille collines', 'hotel des mille collines', 'hotel rwanda'], address: '2 KN 6 Ave, Kiyovu, Kigali', lat: -1.9469, lng: 30.0619, kind: 'business', zoom: 18 },
  { name: 'Kigali Genocide Memorial', aliases: ['gisozi memorial', 'genocide memorial', 'kigali memorial'], address: 'KG 14 Ave, Gisozi, Gasabo, Kigali', lat: -1.9309, lng: 30.0608, kind: 'landmark', zoom: 17 },
  { name: 'Amahoro National Stadium', aliases: ['amahoro', 'amahoro stadium'], address: 'KG 17 Ave, Remera, Gasabo, Kigali', lat: -1.9551, lng: 30.1149, kind: 'landmark', zoom: 17 },
  { name: 'BK Arena', aliases: ['kigali arena', 'arena'], address: 'KG 17 Ave, Remera, Gasabo, Kigali', lat: -1.9529, lng: 30.1157, kind: 'landmark', zoom: 17 },
  { name: 'Kigali International Airport', aliases: ['airport', 'kanombe airport', 'kgl airport'], address: 'KN 5 Rd, Kanombe, Kicukiro, Kigali', lat: -1.9686, lng: 30.1395, kind: 'landmark', zoom: 16 },
  { name: 'King Faisal Hospital', aliases: ['king faisal', 'faisal hospital', 'kfh'], address: 'KG 544 St, Kacyiru, Gasabo, Kigali', lat: -1.9445, lng: 30.0956, kind: 'business', zoom: 17 },
  { name: 'CHUK Hospital', aliases: ['chuk', 'university teaching hospital of kigali'], address: 'KN 4 Ave, Nyarugenge, Kigali', lat: -1.9556, lng: 30.0603, kind: 'business', zoom: 17 },
  { name: 'Nyabugogo Bus Terminal', aliases: ['nyabugogo', 'nyabugogo market', 'nyabugogo park'], address: 'KN 1 Rd, Muhima, Nyarugenge, Kigali', lat: -1.9404, lng: 30.0442, kind: 'area', zoom: 16 },
  { name: 'Kimironko Market', aliases: ['kimironko market', 'kimironko bus park'], address: 'KG 194 St, Kimironko, Gasabo, Kigali', lat: -1.9412, lng: 30.1257, kind: 'business', zoom: 17 },
  { name: 'MTN Centre Nyarutarama', aliases: ['mtn', 'mtn center', 'mtn centre', 'mtn rwanda'], address: 'KG 9 Ave, Nyarutarama, Gasabo, Kigali', lat: -1.9389, lng: 30.1066, kind: 'business', zoom: 18 },
  { name: 'University of Rwanda CST', aliases: ['ur cst', 'kist', 'university of rwanda', 'nyarugenge campus'], address: 'KN 7 Ave, Nyarugenge, Kigali', lat: -1.9585, lng: 30.0637, kind: 'landmark', zoom: 17 },
  { name: 'Camp Kigali Memorial', aliases: ['camp kigali'], address: 'KN 3 Ave, Nyarugenge, Kigali', lat: -1.9571, lng: 30.0596, kind: 'landmark', zoom: 17 },
  { name: 'Kigali Pelé Stadium', aliases: ['nyamirambo stadium', 'pele stadium', 'regional stadium'], address: 'KN 2 Ave, Nyamirambo, Nyarugenge, Kigali', lat: -1.9786, lng: 30.0437, kind: 'landmark', zoom: 17 },
  { name: 'Inema Arts Center', aliases: ['inema', 'inema arts'], address: 'KG 563 St, Kacyiru, Kigali', lat: -1.9369, lng: 30.0928, kind: 'business', zoom: 18 },
  { name: 'Question Coffee', aliases: ['question coffee kigali', 'question coffee gishushu'], address: 'KG 8 Ave, Gishushu / Kibagabaga, Kigali', lat: -1.9545, lng: 30.1047, kind: 'business', zoom: 18 },
  { name: 'Heaven Restaurant', aliases: ['heaven kigali', 'heaven hotel', 'the retreat'], address: 'KN 29 St, Kiyovu, Kigali', lat: -1.9522, lng: 30.0666, kind: 'business', zoom: 18 },
  { name: 'Kiyovu', aliases: ['kiyovu kigali', 'lower kiyovu', 'upper kiyovu'], address: 'Kiyovu Neighborhood, Nyarugenge, Kigali', lat: -1.9538, lng: 30.0614, kind: 'area', zoom: 16 },
  { name: 'Nyarutarama', aliases: ['nyarutarama kigali', 'kigali golf'], address: 'Nyarutarama, Remera / Gasabo, Kigali', lat: -1.9355, lng: 30.1060, kind: 'area', zoom: 16 },
  { name: 'Kibagabaga', aliases: ['kibagabaga hospital', 'kibagabaga kigali'], address: 'Kibagabaga, Kimironko / Gasabo, Kigali', lat: -1.9325, lng: 30.1112, kind: 'area', zoom: 16 },
  { name: 'Gacuriro', aliases: ['gacuriro kigali', 'vision city'], address: 'Gacuriro / Vision City, Kinyinya, Gasabo, Kigali', lat: -1.9228, lng: 30.0938, kind: 'area', zoom: 16 },
  { name: 'Rebero', aliases: ['mount rebero', 'rebero hill', 'rebero memorial'], address: 'Rebero Ridge, Kicukiro, Kigali', lat: -2.0125, lng: 30.0725, kind: 'area', zoom: 15 },
  { name: 'Kabeza', aliases: ['kabeza kigali'], address: 'Kabeza, Kanombe / Kicukiro, Kigali', lat: -1.9765, lng: 30.1180, kind: 'area', zoom: 16 },
  { name: 'Rwandex', aliases: ['rwandex kigali', 'sonatubes'], address: 'KK 15 Rd, Kicukiro, Kigali', lat: -1.9735, lng: 30.0835, kind: 'area', zoom: 16 },
  { name: '2000 Hotel Downtown', aliases: ['2000 hotel', 'hotel 2000'], address: 'KN 82 St, Nyarugenge, Kigali', lat: -1.9451, lng: 30.0590, kind: 'business', zoom: 18 },
  { name: 'RSSB Tower', aliases: ['rssb', 'rssb building'], address: 'KN 3 Rd, Kiyovu, Nyarugenge, Kigali', lat: -1.9508, lng: 30.0628, kind: 'building', zoom: 18 },
  { name: 'NorrskeN House Kigali', aliases: ['norrsken', 'norrsken house', 'norrsken kigali'], address: '1 KN 78 St, Nyarugenge, Kigali', lat: -1.9516, lng: 30.0598, kind: 'business', zoom: 18 },
];

function computeFeatureBoundsAndCenter(geometry) {
  const paths = geometryToGmPaths(geometry);
  if (!paths.length) return null;
  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  paths.forEach(ring => ring.forEach(pt => {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }));
  return {
    paths,
    center: { lat: (minLat + maxLat) * 0.5, lng: (minLng + maxLng) * 0.5 },
    bounds: { south: minLat, north: maxLat, west: minLng, east: maxLng },
  };
}

async function searchRwandaAdminPolygons(query) {
  const q = query.toLowerCase().replace(/\b(sector|umurenge|district|akarere|cell|village|rwanda|kigali)\b/gi, '').trim();
  if (q.length < 3) return null;
  const wantsDistrict = /\bdistrict\b|\bakarere\b/i.test(query);
  const wantsSector = /\bsector\b|\bumurenge\b/i.test(query);

  // 1. Check all 30 Rwanda Districts
  if (!wantsSector) {
    try {
      const distGeo = await getDistrictGeoJson();
      const feat = (distGeo?.features || []).find(f => {
        const n = (f.properties?.shapeName || '').toLowerCase().trim();
        return n === q || (wantsDistrict && (n.includes(q) || q.includes(n)));
      });
      if (feat?.geometry) {
        const info = computeFeatureBoundsAndCenter(feat.geometry);
        if (info) {
          return {
            name: `${feat.properties.shapeName} District`,
            rawName: feat.properties.shapeName,
            address: `${feat.properties.shapeName} District, Rwanda`,
            lat: info.center.lat,
            lng: info.center.lng,
            bounds: info.bounds,
            paths: info.paths,
            kind: 'district',
            zoom: 12,
            source: 'rwanda-adm2',
          };
        }
      }
    } catch (_) {}
  }

  // 2. Check all 416 Rwanda Sectors (ADM3)
  try {
    const sectGeo = await getAllSectorGeoJson();
    const feats = sectGeo?.features || [];
    const exact = feats.find(f => (f.properties?.shapeName || '').toLowerCase().trim() === q);
    const partial = !exact && wantsSector
      ? feats.find(f => {
          const n = (f.properties?.shapeName || '').toLowerCase().trim();
          return n.includes(q) || q.includes(n);
        })
      : null;
    const feat = exact || partial;
    if (feat?.geometry) {
      const info = computeFeatureBoundsAndCenter(feat.geometry);
      if (info) {
        return {
          name: `${feat.properties.shapeName} Sector`,
          rawName: feat.properties.shapeName,
          address: `${feat.properties.shapeName} Sector (Umurenge), Rwanda`,
          lat: info.center.lat,
          lng: info.center.lng,
          bounds: info.bounds,
          paths: info.paths,
          kind: 'sector',
          zoom: 14,
          source: 'rwanda-adm3',
        };
      }
    }
  } catch (_) {}

  // 3. Check Kivu Rural Sectors (12) & Chiefdoms (28)
  await ensureKivuData();
  const kivuMatch = (kivuRuralAdminJson?.features || []).find(f => {
    const n = (f.properties?.name || '').toLowerCase().trim();
    return n === q;
  });
  if (kivuMatch?.geometry) {
    const info = computeFeatureBoundsAndCenter(kivuMatch.geometry);
    if (info) {
      const p = kivuMatch.properties;
      return {
        name: `${p.kind} de ${p.name}`,
        rawName: p.name,
        address: `Territoire de ${p.territory}, ${p.province}, DRC`,
        lat: info.center.lat,
        lng: info.center.lng,
        bounds: info.bounds,
        paths: info.paths,
        kind: 'kivu',
        zoom: 12,
        source: 'kivu-admin',
      };
    }
  }

  return null;
}

const rwSearchCache = new Map();

async function searchLiveOsmRwanda(query) {
  const cacheKey = query.toLowerCase().trim();
  if (rwSearchCache.has(cacheKey)) return rwSearchCache.get(cacheKey);
  try {
    const cached = sessionStorage.getItem(`kw_geo_${cacheKey}`);
    if (cached) {
      const parsed = JSON.parse(cached);
      rwSearchCache.set(cacheKey, parsed);
      return parsed;
    }
  } catch (_) {}

  const hasRwanda = /\brwanda\b/i.test(query);
  const hasKigali = /\bkigali\b/i.test(query);
  const photonQuery = hasRwanda ? query : `${query}, Rwanda`;

  const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(photonQuery)}&lat=-1.9441&lon=30.0619&limit=6`;
  const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=rw&addressdetails=1&limit=6&q=${encodeURIComponent(query)}`;
  const nomKigaliUrl = !hasKigali && !hasRwanda
    ? `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=rw&addressdetails=1&limit=4&q=${encodeURIComponent(`${query}, Kigali`)}`
    : null;

  const [photonRes, nomRes, nomKigaliRes] = await Promise.allSettled([
    fetch(photonUrl).then(r => (r.ok ? r.json() : null)),
    fetch(nomUrl).then(r => (r.ok ? r.json() : null)),
    nomKigaliUrl ? fetch(nomKigaliUrl).then(r => (r.ok ? r.json() : null)) : Promise.resolve(null),
  ]);

  const candidates = [];

  // Parse Nominatim Kigali-biased results first
  if (nomKigaliRes.status === 'fulfilled' && Array.isArray(nomKigaliRes.value)) {
    for (const item of nomKigaliRes.value) {
      const lat = Number(item.lat), lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      candidates.push({
        name: item.name || item.display_name?.split(',')[0] || query,
        address: item.display_name || 'Kigali, Rwanda',
        lat,
        lng,
        kind: item.category || item.type || 'place',
        zoom: (item.category === 'boundary' || item.type === 'administrative') ? 14 : 18,
        priority: 3,
        source: 'nominatim-kigali',
      });
    }
  }

  // Parse Komoot Photon results (filtered to Rwanda bbox / RW)
  if (photonRes.status === 'fulfilled' && Array.isArray(photonRes.value?.features)) {
    for (const f of photonRes.value.features) {
      const [lng, lat] = f.geometry?.coordinates || [];
      const p = f.properties || {};
      const inRwanda = p.countrycode === 'RW' || (lat >= -2.95 && lat <= -1.0 && lng >= 28.8 && lng <= 31.0);
      if (!inRwanda || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const addrParts = [p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street, p.district, p.city || p.county, p.country].filter(Boolean);
      const isKigali = (p.city || '').toLowerCase().includes('kigali') || (lat >= -2.08 && lat <= -1.80 && lng >= 29.95 && lng <= 30.25);
      candidates.push({
        name: p.name || p.street || query,
        address: addrParts.join(', ') || 'Rwanda',
        lat,
        lng,
        kind: p.osm_value || p.osm_key || 'place',
        zoom: ['city', 'town', 'county', 'district'].includes(p.type) ? 13 : (p.type === 'locality' || p.type === 'suburb' ? 15 : 18),
        priority: isKigali ? 2.5 : 2,
        source: 'photon',
      });
    }
  }

  // Parse Nominatim country-wide Rwanda results
  if (nomRes.status === 'fulfilled' && Array.isArray(nomRes.value)) {
    for (const item of nomRes.value) {
      const lat = Number(item.lat), lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const inKigali = (item.display_name || '').toLowerCase().includes('kigali');
      candidates.push({
        name: item.name || item.display_name?.split(',')[0] || query,
        address: item.display_name || 'Rwanda',
        lat,
        lng,
        kind: item.category || item.type || 'place',
        zoom: (item.category === 'boundary' || item.type === 'administrative') ? 14 : 18,
        priority: inKigali ? 2.2 : 1.8,
        source: 'nominatim-rw',
      });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  const best = candidates[0];
  rwSearchCache.set(cacheKey, best);
  try { sessionStorage.setItem(`kw_geo_${cacheKey}`, JSON.stringify(best)); } catch (_) {}
  return best;
}

function searchGooglePlacesFallback(query) {
  return new Promise(resolve => {
    if (!gmap || !window.google?.maps) {
      resolve(null);
      return;
    }
    const tryGeo = () => {
      if (!google.maps.Geocoder) { resolve(null); return; }
      const geocoder = new google.maps.Geocoder();
      const q = /\brwanda\b/i.test(query) ? query : `${query}, Kigali, Rwanda`;
      geocoder.geocode({ address: q }, (results, status) => {
        if (status === 'OK' && results?.[0]?.geometry?.location) {
          const r = results[0];
          resolve({
            name: r.formatted_address?.split(',')[0] || query,
            address: r.formatted_address || 'Rwanda',
            lat: r.geometry.location.lat(),
            lng: r.geometry.location.lng(),
            kind: 'place',
            zoom: 17,
            source: 'google-geocoder',
          });
        } else {
          resolve(null);
        }
      });
    };

    if (google.maps.places?.PlacesService) {
      const svc = new google.maps.places.PlacesService(gmap);
      svc.findPlaceFromQuery(
        {
          query: /\brwanda\b/i.test(query) ? query : `${query}, Kigali, Rwanda`,
          fields: ['name', 'geometry', 'formatted_address'],
          locationBias: new google.maps.LatLngBounds(
            new google.maps.LatLng(KIGALI_BOUNDS.south, KIGALI_BOUNDS.west),
            new google.maps.LatLng(KIGALI_BOUNDS.north, KIGALI_BOUNDS.east)
          ),
        },
        (results, status) => {
          if (status === google.maps.places.PlacesServiceStatus.OK && results?.[0]?.geometry?.location) {
            const p = results[0];
            resolve({
              name: p.name || query,
              address: p.formatted_address || 'Kigali, Rwanda',
              lat: p.geometry.location.lat(),
              lng: p.geometry.location.lng(),
              kind: 'place',
              zoom: 18,
              source: 'google-places',
            });
          } else {
            tryGeo();
          }
        }
      );
    } else {
      tryGeo();
    }
  });
}

/**
 * Universal Kigali & Rwanda Spatial Search:
 * Searches curated Kigali buildings/businesses, all 30 Rwanda Districts,
 * all 416 Rwanda Sectors, 40 Kivu Rural Sectors/Chiefdoms, and live
 * OpenStreetMap Nominatim + Komoot Photon + Google Places POIs across Rwanda.
 */
export async function searchGmPlace(query, opts = {}) {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    setVisitStatus('Type a building, business, sector, district, or area in Rwanda');
    return { ok: false, error: 'Empty search query' };
  }

  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
    } catch (err) {
      setVisitStatus('Google Maps engine not ready', false);
      return { ok: false, error: err?.message || 'Google Maps not ready' };
    }
  }

  setVisitStatus(`Searching "${trimmed}" in Kigali & Rwanda...`, true);

  const applySearchResult = async (result) => {
    if (!gmap || !result) return result;
    const pos = { lat: result.lat, lng: result.lng };

    if (isStreetViewVisible() && !opts.openStreetView) {
      exitGmStreetView();
    }
    closeKivuPanel({ manual: false });
    clearGmSectorHighlight(false);

    if (result.kind === 'district' && result.rawName) {
      applyDistrictHighlightToGoogleMap(result.rawName);
    } else {
      applyDistrictHighlightToGoogleMap('');
    }

    if (result.paths?.length && result.kind === 'sector') {
      selectedSectorName = result.rawName || result.name;
      sectorHighlightPolygon = new google.maps.Polygon({
        paths: result.paths,
        strokeColor: '#ffb800',
        strokeOpacity: 0.95,
        strokeWeight: 2.8,
        fillColor: '#ffb800',
        fillOpacity: 0.16,
        clickable: true,
        map: gmap,
        zIndex: 6,
      });
    }

    if (result.bounds && (result.kind === 'district' || result.kind === 'sector' || result.kind === 'kivu')) {
      gmap.fitBounds(result.bounds, { top: 44, bottom: 48, left: 32, right: 32 });
    } else {
      gmap.panTo(pos);
      gmap.setZoom(result.zoom || 18);
    }

    if (visitMarker) visitMarker.setMap(null);
    visitMarker = new google.maps.Marker({
      position: pos,
      map: gmap,
      icon: createVisitIcon(),
      title: `${result.name} — ${result.address}`,
      zIndex: 100,
    });

    lastSearchQuery = trimmed;
    lastSearchLat = result.lat;
    lastSearchLng = result.lng;

    const input = document.getElementById('gVisitInput');
    if (input) input.value = result.name;

    if (opts.open3d && !is3dActive) {
      await toggleKigali3D();
    }
    if (is3dActive && Number.isFinite(result.lat) && Number.isFinite(result.lng)) {
      active3dPreset = '';
      if (result.kind === 'sector' && result.rawName) highlightKigali3DSector(result.rawName);
      flyKigali3DTo(result.lat, result.lng, { zoom: 17.4, tilt: 64, heading: 34 });
      update3dUi(`3D Place: ${result.name}`);
    }

    setVisitStatus(`${result.name}${result.address ? ' — ' + result.address : ''}`, false, true);
    if (isSmallViewport()) hideHud(true);
    syncCoordDisplay({ lat: () => result.lat, lng: () => result.lng });
    syncGmZoomControl();
    syncBoundaryZoomStyles();
    scheduleStreetViewCheck();

    if (opts.openStreetView) {
      await openGmStreetViewAt(result.lat, result.lng, {
        lookAtLat: result.lat,
        lookAtLng: result.lng,
        label: result.name,
        fallbackToKct: false,
      });
    }

    window.__onGmChange?.('gmState', getGmState());
    return { ok: true, ...result };
  };

  // Layer 1: Instant curated Kigali flagship buildings, businesses & areas
  const lower = trimmed.toLowerCase();
  const knownMatch = KIGALI_KNOWN_PLACES.find(p =>
    p.name.toLowerCase() === lower ||
    p.aliases.some(a => a === lower || lower.includes(a) || (lower.length >= 4 && a.includes(lower))) ||
    (lower.length >= 5 && p.name.toLowerCase().includes(lower))
  );
  if (knownMatch) {
    return applySearchResult({ ...knownMatch, source: 'kigali-curated' });
  }

  // Layer 2: All 30 Rwanda Districts + All 416 Rwanda Sectors + Kivu Rural Sectors/Chiefdoms
  const adminMatch = await searchRwandaAdminPolygons(trimmed);
  if (adminMatch) {
    return applySearchResult(adminMatch);
  }

  // Layer 3: Live OpenStreetMap Nominatim (Rwanda) + Komoot Photon (Kigali-biased) — works for ANY business/building/street/area!
  const osmMatch = await searchLiveOsmRwanda(trimmed);
  if (osmMatch) {
    return applySearchResult(osmMatch);
  }

  // Layer 4: Google Maps PlacesService / Geocoder fallback
  const gmMatch = await searchGooglePlacesFallback(trimmed);
  if (gmMatch) {
    return applySearchResult(gmMatch);
  }

  setVisitStatus(`No results found for "${trimmed}" in Kigali or Rwanda`, false);
  return { ok: false, error: `No results found for "${trimmed}" in Kigali or Rwanda` };
}

function computeBearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = d => (d * Math.PI) / 180;
  const toDeg = r => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lng2 - lng1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function approxDistMeters(lat1, lng1, lat2, lng2) {
  const dy = (lat2 - lat1) * 110574.3;
  const dx = (lng2 - lng1) * 111319.49 * Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

function latLngToWorldPx(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLng(wx, wy, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const lng = (wx / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * wy) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

/**
 * Render a clean, crisp Carto Voyager street mini-map (zero Google billing popups
 * or watermarks!) with red pin, directional heading cone, zoom, and click-to-jump.
 */
function syncSvMinimap() {
  if (!isStreetViewVisible()) return;
  const container = document.getElementById('gmSvMinimap');
  if (!container) return;

  const { lat, lng, heading } = streetViewState;
  const w = container.clientWidth || (svMinimapExpanded ? 340 : 216);
  const h = container.clientHeight || (svMinimapExpanded ? 260 : 176);
  const z = svMinimapZoom;

  const centerPx = latLngToWorldPx(lat, lng, z);
  const topLeftX = centerPx.x - w * 0.5;
  const topLeftY = centerPx.y - h * 0.5;

  const startTx = Math.floor(topLeftX / 256);
  const endTx = Math.floor((topLeftX + w) / 256);
  const startTy = Math.floor(topLeftY / 256);
  const endTy = Math.floor((topLeftY + h) / 256);

  const tilesHtml = [];
  const sub = ['a', 'b', 'c', 'd'];
  for (let tx = startTx; tx <= endTx; tx++) {
    for (let ty = startTy; ty <= endTy; ty++) {
      const left = Math.round(tx * 256 - topLeftX);
      const top = Math.round(ty * 256 - topLeftY);
      const s = sub[Math.abs(tx + ty) % sub.length];
      const url = `https://${s}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${tx}/${ty}@2x.png`;
      tilesHtml.push(
        `<img class="gm-sv-mm-tile" src="${url}" alt="" draggable="false" style="left:${left}px;top:${top}px;" />`
      );
    }
  }

  const rot = Math.round(heading || 0) % 360;
  const pinSvg =
    `<svg class="gm-sv-mm-pin" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">` +
    `<g transform="rotate(${rot} 24 24)">` +
    `<path d="M24 24 L11 4 A22 22 0 0 1 37 4 Z" fill="#2563eb" fill-opacity="0.34"/>` +
    `<path d="M24 7 L29 17 L19 17 Z" fill="#f59e0b" stroke="#ffffff" stroke-width="1.3"/>` +
    `</g>` +
    `<circle cx="24" cy="24" r="6.5" fill="#ea4335" stroke="#ffffff" stroke-width="2.4"/>` +
    `</svg>`;

  container.innerHTML = `<div class="gm-sv-mm-tiles">${tilesHtml.join('')}</div>${pinSvg}`;

  if (!svMinimapClickBound) {
    svMinimapClickBound = true;
    container.addEventListener('click', e => {
      const rect = container.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      const cPx = latLngToWorldPx(streetViewState.lat, streetViewState.lng, svMinimapZoom);
      const targetWx = cPx.x - rect.width * 0.5 + clickX;
      const targetWy = cPx.y - rect.height * 0.5 + clickY;
      const next = worldPxToLatLng(targetWx, targetWy, svMinimapZoom);
      openGmStreetViewAt(next.lat, next.lng, { maxRadius: 450, label: 'Street View Drop' });
    });
  }
}

export function zoomSvMinimap(delta) {
  svMinimapZoom = Math.max(13, Math.min(18, svMinimapZoom + (delta > 0 ? 1 : -1)));
  syncSvMinimap();
}

export function toggleSvMinimapSize() {
  const wrap = document.getElementById('gmSvMinimapWrap');
  const btn = document.getElementById('gmSvMinimapSizeBtn');
  if (!wrap) return;
  svMinimapExpanded = !svMinimapExpanded;
  wrap.classList.toggle('expanded', svMinimapExpanded);
  if (btn) btn.textContent = svMinimapExpanded ? '⤡' : '⤢';
  setTimeout(() => syncSvMinimap(), 200);
}

/**
 * Open true-color HD 360° Google Street View via Google's official `output=svembed`
 * (zero inverted colors, zero "For development purposes only" watermark, zero modal popup).
 * Uses `StreetViewService` with `StreetViewSource.GOOGLE` first to snap arbitrary
 * 3D / sector clicks to official Google Street View car roads (avoiding rooftop photospheres).
 */
export async function openGmStreetViewAt(lat, lng, opts = {}) {
  let pLat = lat;
  let pLng = lng;
  let snappedDesc = '';

  // For arbitrary coordinates (3D skyscraper click, sector button, mini-map click),
  // snap to the nearest official Google Street View car road via StreetViewService if available.
  if (!opts.exactRoadCoords && streetViewService && window.google?.maps) {
    const googleSrc = google.maps.StreetViewSource.GOOGLE || google.maps.StreetViewSource.OUTDOOR;
    const attempts = opts.maxRadius
      ? [
          { radius: 90, source: googleSrc },
          { radius: opts.maxRadius, source: googleSrc },
          { radius: opts.maxRadius, source: google.maps.StreetViewSource.OUTDOOR },
        ]
      : [
          { radius: 85, source: googleSrc },
          { radius: 320, source: googleSrc },
          { radius: 1200, source: googleSrc },
          { radius: 1200, source: google.maps.StreetViewSource.OUTDOOR },
        ];

    const findRoad = idx => new Promise(resolve => {
      if (idx >= attempts.length) {
        resolve(null);
        return;
      }
      streetViewService.getPanorama(
        {
          location: { lat, lng },
          radius: attempts[idx].radius,
          preference: google.maps.StreetViewPreference.NEAREST,
          source: attempts[idx].source,
        },
        (data, status) => {
          if (status === google.maps.StreetViewStatus.OK && data?.location?.latLng) {
            resolve(data);
          } else {
            resolve(findRoad(idx + 1));
          }
        }
      );
    });

    updateStreetUi(`Locating Google Street View road near ${opts.label || formatCoord(lat, lng)}...`);
    const data = await findRoad(0);
    if (data?.location?.latLng) {
      pLat = data.location.latLng.lat();
      pLng = data.location.latLng.lng();
      snappedDesc = data.location.description || '';
    } else if (opts.fallbackToKct) {
      return openGmStreetPreset('kct');
    }
  }

  let heading = typeof opts.heading === 'number' ? opts.heading : null;
  let pitch = typeof opts.pitch === 'number' ? opts.pitch : null;

  if (heading === null && typeof opts.lookAtLat === 'number' && typeof opts.lookAtLng === 'number') {
    const dist = approxDistMeters(pLat, pLng, opts.lookAtLat, opts.lookAtLng);
    if (dist > 4) {
      heading = computeBearingDeg(pLat, pLng, opts.lookAtLat, opts.lookAtLng);
    }
    if (pitch === null && opts.buildingHeight) {
      pitch = Math.min(28, Math.max(8, (Math.atan2(opts.buildingHeight * 0.46, Math.max(22, dist)) * 180) / Math.PI));
    }
  }
  if (heading === null) {
    const distToClick = approxDistMeters(pLat, pLng, lat, lng);
    heading = distToClick > 8 ? computeBearingDeg(pLat, pLng, lat, lng) : 120;
  }
  if (pitch === null) pitch = 8;

  const displayLabel = opts.label
    ? (snappedDesc && !opts.label.includes(snappedDesc) ? `${opts.label} · ${snappedDesc}` : opts.label)
    : (snappedDesc || formatCoord(pLat, pLng));

  streetViewState = {
    lat: pLat,
    lng: pLng,
    heading,
    pitch,
    label: displayLabel,
  };

  // Ensure JS API's unbilled negative-color panorama stays hidden
  if (streetPanorama?.getVisible()) {
    streetPanorama.setVisible(false);
  }

  const locLbl = document.getElementById('gmSvLocLabel');
  if (locLbl) locLbl.textContent = displayLabel;

  // In Google `svembed`, cbp=12,<yaw>,,<zoom>,<tilt> where negative tilt looks UP at buildings!
  const cbpTilt = (-pitch).toFixed(2);
  const embedUrl =
    `https://maps.google.com/maps?layer=c&cbll=${pLat.toFixed(7)},${pLng.toFixed(7)}` +
    `&cbp=12,${heading.toFixed(2)},,0,${cbpTilt}&output=svembed`;

  const iframe = document.getElementById('gmSvIframe');
  if (iframe) {
    iframe.src = embedUrl;
  }

  streetViewActive = true;
  if (gmap) {
    gmap.panTo({ lat: pLat, lng: pLng });
    if ((gmap.getZoom() || 9) < 16) gmap.setZoom(17);
  }
  syncCoordDisplay({ lat: () => pLat, lng: () => pLng });
  syncStreetViewMode();
  window.__onGmChange?.('gmState', getGmState());
  return true;
}

export async function openGmStreetPreset(key) {
  const preset = STREET_VIEW_PRESETS[key] || STREET_VIEW_PRESETS.kct;
  activeStreetPreset = STREET_VIEW_PRESETS[key] ? key : 'kct';
  return openGmStreetViewAt(preset.lat, preset.lng, {
    lookAtLat: preset.lookAtLat,
    lookAtLng: preset.lookAtLng,
    heading: preset.heading,
    pitch: preset.pitch,
    exactRoadCoords: preset.exactRoadCoords,
    label: preset.label,
  });
}

export function exitGmStreetView() {
  streetViewActive = false;
  if (streetPanorama?.getVisible()) {
    streetPanorama.setVisible(false);
  }
  const iframe = document.getElementById('gmSvIframe');
  if (iframe) iframe.src = 'about:blank';
  syncStreetViewMode();
  window.__onGmChange?.('gmState', getGmState());
}

export async function toggleGmStreetCoverage() {
  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
    } catch (_) { return; }
  }
  // If user clicks BLUE ROADS while inside 3D Kigali, switch smoothly to 2D satellite at Z15 over current 3D center so blue lines are visible & clickable!
  if (is3dActive) {
    const c = getKigali3DCenter();
    await toggleKigali3D();
    if (c && gmap) {
      gmap.panTo(c);
      gmap.setZoom(15);
    }
    streetCoverageOn = false; // so toggle below turns it ON
  }

  streetCoverageOn = !streetCoverageOn;
  if (!streetCoverageLayer) {
    streetCoverageLayer = new google.maps.StreetViewCoverageLayer();
  }
  streetCoverageLayer.setMap(streetCoverageOn ? gmap : null);
  if (streetCoverageOn && gmap && (gmap.getZoom() || 9) < 13) {
    gmap.panTo(KIGALI);
    gmap.setZoom(14);
    syncGmZoomControl();
  }
  updateStreetUi();
}

export async function toggleGmStreetView() {
  if (isStreetViewVisible()) {
    exitGmStreetView();
    return;
  }

  if (!gmap) {
    try {
      await initGoogleMap();
      showGoogleMap();
    } catch (_) {
      // Even if JS API fails, true-color svembed works immediately!
      await openGmStreetPreset('kct');
      return;
    }
  }

  // 1. If in 3D Kigali mode, drop into Street View right at the current 3D camera center!
  if (is3dActive) {
    const c3d = getKigali3DCenter();
    if (c3d) {
      await openGmStreetViewAt(c3d.lat, c3d.lng, {
        label: selectedSectorName ? `${selectedSectorName} Sector` : 'Kigali 3D View',
        fallbackToKct: true,
      });
      return;
    }
  }

  // 2. If zoomed onto Kigali City Tower (e.g., via VISIT KIGALI), open the exact KN 2 St KCT Street View!
  if (
    Number.isFinite(lastSearchLat) &&
    Number.isFinite(lastSearchLng) &&
    approxDistMeters(lastSearchLat, lastSearchLng, KIGALI_CITY_TOWER.lat, KIGALI_CITY_TOWER.lng) < 120
  ) {
    await openGmStreetPreset('kct');
    return;
  }

  // 3. Otherwise search around last searched place, active sector, or zoomed map center
  if (Number.isFinite(lastSearchLat) && Number.isFinite(lastSearchLng)) {
    await openGmStreetViewAt(lastSearchLat, lastSearchLng, {
      label: lastSearchQuery || 'Searched Location',
      fallbackToKct: true,
    });
    return;
  }

  const zoom = gmap?.getZoom() || 9;
  const center = gmap?.getCenter();
  if (zoom >= 13 && center) {
    await openGmStreetViewAt(center.lat(), center.lng(), {
      label: selectedSectorName || selectedDistrictName || 'Viewport Center',
      fallbackToKct: true,
    });
    return;
  }

  // Default signature Kigali Street View: Kigali City Tower · 8 KN 2 St!
  await openGmStreetPreset('kct');
}

window.openGmStreetViewAt = openGmStreetViewAt;
window.openGmStreetPreset = openGmStreetPreset;
window.toggleGmStreetCoverage = toggleGmStreetCoverage;
window.exitGmStreetView = exitGmStreetView;
window.toggleSvMinimapSize = toggleSvMinimapSize;
window.zoomSvMinimap = zoomSvMinimap;

export function updateGmMarkers(activeEvents, day) {
  activeMarkerState = { activeEvents, day };
  if (!gmap) return;

  gmMarkers.forEach(m => m.setMap(null));
  gmMarkers = [];

  activeEvents.forEach(ev => {
    const isTrigger = ev.type === 'trigger';
    const isRescue = ev.type === 'rescue';
    const isCasualty = !isTrigger && !isRescue;
    if (!showMemorials && isCasualty) return;
    const color = isTrigger ? '#ffb800' : isRescue ? '#00ff88' : '#ff2244';

    const marker = new google.maps.Marker({
      position: { lat: ev.lat, lng: ev.lng },
      map: gmap,
      icon: createEventIcon(color),
      title: `${ev.title} (${ev.date})`,
      zIndex: 10,
    });

    marker.addListener('click', () => {
      window.__showEventById?.(ev.id);
    });

    gmMarkers.push(marker);
  });
}

export function showGoogleMap() {
  const container = document.getElementById('gMapContainer');
  if (container) container.style.display = 'block';
  if (gmap && window.google?.maps) {
    google.maps.event.trigger(gmap, 'resize');
    setBoundaryOverlaysVisible(!isStreetViewVisible());
    if (gmInitialFitPending && !selectedDistrictName && !selectedSectorName) {
      gmInitialFitPending = false;
      fitGmToRegion();
    }
    syncBoundaryZoomStyles();
  }
  updateVisitUi();
  update3dUi();
  updateStreetUi();
  syncGmZoomControl();
  syncMobileHudToggleBtn();
}

export function hideGoogleMap() {
  clearGmSectorHighlight();
  closeKivuPanel({ manual: false });
  returnTo3dAfterStreetView = false;
  streetViewActive = false;
  const iframe = document.getElementById('gmSvIframe');
  if (iframe) iframe.src = 'about:blank';
  const iframeWrap = document.getElementById('gmSvIframeWrap');
  if (iframeWrap) iframeWrap.style.display = 'none';
  if (streetPanorama?.getVisible()) {
    streetPanorama.setVisible(false);
  }
  if (streetCoverageLayer) {
    streetCoverageLayer.setMap(null);
    streetCoverageOn = false;
  }
  document.getElementById('gmSvExitBar')?.style && (document.getElementById('gmSvExitBar').style.display = 'none');
  document.getElementById('gmSvMinimapWrap')?.style && (document.getElementById('gmSvMinimapWrap').style.display = 'none');
  document.getElementById('hdrStreetBtn')?.classList.remove('on');
  if (is3dActive) {
    is3dActive = false;
    stopKigali3DOrbit();
  }
  set3dSituationPanelHidden(false);
  const container3d = document.getElementById('gMap3dContainer');
  if (container3d) container3d.style.display = 'none';
  const container = document.getElementById('gMapContainer');
  if (container) container.style.display = 'none';
  const wrap = document.getElementById('mapWrap');
  wrap?.classList.remove('crt-zoom', 'street-view-active');
  hideHud(true);
  hudUserClosed = false; // reset so HUD re-appears next time CRT is activated
}

export function isGmReady() {
  return !!gmap;
}

export function showGoogleMapError(error) {
  const message = error?.message || 'Google Maps could not be loaded.';
  setStreetStatus('MAP UNAVAILABLE', message);
  const container = document.getElementById('gMapContainer');
  if (!container) return;
  container.style.display = 'block';
  container.innerHTML = `
    <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; color:var(--amb); font-family:var(--mono); text-align:center; padding:20px; background:rgba(4,8,14,0.94); border:1px solid rgba(255,184,0,0.3);">
      <div style="font-size:14px; font-weight:700; margin-bottom:8px; color:var(--amb); letter-spacing:1px;">CRT SATELLITE MODE // GOOGLE MAPS KEY REQUIRED</div>
      <div style="font-size:11px; max-width:440px; line-height:1.6; color:var(--tx1); margin-bottom:14px;">
        To view Google Maps satellite imagery & 360 Street View in CRT mode, add a Google Maps JavaScript browser key to your <code style="color:var(--grn); background:rgba(0,0,0,0.5); padding:2px 6px; border-radius:2px;">.env</code> file:
        <div style="margin-top:6px; color:var(--grn); font-weight:600;">VITE_GOOGLE_MAPS_API_KEY=AIzaSy...</div>
      </div>
      <div style="display:flex; gap:8px;">
        <button onclick="window.setMode('std')" style="padding:6px 12px; background:var(--bg3); border:1px solid var(--bdr); color:var(--tx0); font-family:var(--mono); font-size:9px; cursor:pointer; border-radius:2px;">RETURN TO STANDARD</button>
        <button onclick="window.setMode('nvg')" style="padding:6px 12px; background:var(--bg3); border:1px solid var(--grn); color:var(--grn); font-family:var(--mono); font-size:9px; cursor:pointer; border-radius:2px;">NIGHT VISION (NVG)</button>
        <button onclick="window.setMode('flir')" style="padding:6px 12px; background:var(--bg3); border:1px solid var(--red); color:var(--red); font-family:var(--mono); font-size:9px; cursor:pointer; border-radius:2px;">THERMAL (FLIR)</button>
      </div>
    </div>
  `;
}

export async function initGoogleMap() {
  if (gmap) return gmap;

  await loadAPI();

  const container = document.getElementById('gMapContainer');
  if (!container) throw new Error('gMapContainer DOM element not found');
  // Ensure container has real layout dimensions before Map / fitBounds initialization
  container.style.display = 'block';

  gmap = new google.maps.Map(container, {
    center: RWANDA,
    zoom: 9,
    minZoom: GM_MIN_ZOOM,
    maxZoom: GM_MAX_ZOOM,
    restriction: {
      latLngBounds: REGION_RESTRICTION_BOUNDS,
      strictBounds: false,
    },
    mapTypeId: google.maps.MapTypeId.HYBRID,
    disableDefaultUI: true,
    zoomControl: false,
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: false,
    backgroundColor: '#04080e',
    styles: [
      {
        featureType: 'all',
        elementType: 'labels.text.fill',
        stylers: [{ color: '#d0dce8' }],
      },
      {
        featureType: 'all',
        elementType: 'labels.text.stroke',
        stylers: [{ color: '#04080e' }, { weight: 3 }],
      },
    ],
  });

  streetViewService = new google.maps.StreetViewService();
  streetPanorama = gmap.getStreetView();
  streetPanorama.setOptions({
    addressControl: true,
    addressControlOptions: {
      position: google.maps.ControlPosition.TOP_LEFT,
    },
    linksControl: true,
    panControl: true,
    zoomControl: true,
    enableCloseButton: true,
    fullscreenControl: false,
    motionTracking: false,
    motionTrackingControl: false,
    showRoadLabels: true,
  });

  streetPanorama.addListener('position_changed', () => {
    const pos = streetPanorama.getPosition();
    syncCoordDisplay(pos);
  });

  // Single visible_changed listener: sync UI and broadcast to TV
  streetPanorama.addListener('visible_changed', () => {
    syncStreetViewMode();
    window.__onGmChange?.('gmState', getGmState());
  });

  // When BLUE ROADS Street View coverage layer is toggled ON, clicking any street on 2D map drops right into 360° Street View!
  gmap.addListener('click', e => {
    if (streetCoverageOn && e?.latLng && !isStreetViewVisible()) {
      openGmStreetViewAt(e.latLng.lat(), e.latLng.lng(), { maxRadius: 350 });
    }
  });

  gmap.addListener('center_changed', () => {
    syncCoordDisplay(gmap.getCenter());
    scheduleStreetViewCheck();
    // Debounce broadcast to avoid flooding on every pan pixel
    clearTimeout(gmap.__panBroadcastTimer);
    gmap.__panBroadcastTimer = setTimeout(() => {
      window.__onGmChange?.('gmState', getGmState());
    }, 120);
  });

  gmap.addListener('zoom_changed', () => {
    syncGmZoomControl();
    syncBoundaryZoomStyles();
    scheduleStreetViewCheck();
    window.__onGmChange?.('gmState', getGmState());
  });

  gmap.addListener('mousemove', e => {
    if (!isStreetViewVisible()) {
      syncCoordDisplay(e.latLng);
    }
    // Reset HUD auto-dismiss whenever user interacts with the map
    if (!hudUserClosed) resetHudTimer();
  });

  // Frame Rwanda + North Kivu & Sud-Kivu (not all of Central Africa)
  fitGmToRegion();
  gmInitialFitPending = false;

  // Lazy-load Kivu boundary GeoJSON only when Google Maps CRT mode is opened
  await ensureKivuData();

  // Render all 5 boundary layers: North & Sud-Kivu, Rwanda Country, Provinces, Districts, and Sectors
  initKivuOverlays();
  initCountryOverlay();
  initProvinceOverlays();
  initDistrictOverlays();
  initSectorOverlays();

  if (activeMarkerState.activeEvents?.length) {
    updateGmMarkers(activeMarkerState.activeEvents, activeMarkerState.day);
  }

  return gmap;
}
