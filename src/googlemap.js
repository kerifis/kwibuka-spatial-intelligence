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
import kivuProvincesJson from '../data/kivuProvinces.json';
import kivuRuralAdminJson from '../data/kivuRuralAdmin.json';
import { showMemorials } from './memorials.js';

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

// ── HUD helpers ──────────────────────────────────────────────────────────
function showHud() {
  hudUserClosed = false;
  const hud = document.getElementById('gmCrtHud');
  if (!hud) return;
  hud.classList.add('visible');
  hud.classList.remove('hiding');
  resetHudTimer();
}

function hideHud(immediate = false) {
  clearTimeout(hudTimer);
  const hud = document.getElementById('gmCrtHud');
  if (!hud) return;
  if (immediate) {
    hud.classList.remove('visible', 'hiding');
  } else {
    hud.classList.add('hiding');
    hudTimer = setTimeout(() => hud.classList.remove('visible', 'hiding'), 520);
  }
}

function resetHudTimer() {
  clearTimeout(hudTimer);
  hudTimer = setTimeout(() => {
    const hud = document.getElementById('gmCrtHud');
    if (!hud || hudUserClosed) return;
    hud.classList.add('hiding');
    hudTimer = setTimeout(() => hud.classList.remove('visible', 'hiding'), 520);
  }, 10000);
}

export function closeGmHud() {
  hudUserClosed = true;
  hideHud();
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
    streetView: !!streetPanorama?.getVisible(),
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

  if (s.streetView && streetPanorama && !streetPanorama.getVisible()) {
    if (streetCandidate?.latLng) {
      // Candidate already available — enter street view immediately
      streetPanorama.setPosition(streetCandidate.latLng);
      streetPanorama.setVisible(true);
      syncStreetViewMode();
    } else if (streetViewService && typeof s.lat === 'number' && typeof s.lng === 'number') {
      // Receiver hasn't scouted this location yet — look up coverage at the
      // synced lat/lng and then enter street view if a panorama is found.
      const lookupLat = s.lat;
      const lookupLng = s.lng;
      streetViewService.getPanorama(
        {
          location: { lat: lookupLat, lng: lookupLng },
          radius: STREET_VIEW_RADIUS_METERS,
          preference: google.maps.StreetViewPreference.NEAREST,
          source: google.maps.StreetViewSource.DEFAULT,
        },
        (data, status) => {
          if (status === google.maps.StreetViewStatus.OK && data?.location?.latLng) {
            streetCandidate = {
              latLng: data.location.latLng,
              pano: data.location.pano,
              description: data.location.description || '',
            };
            if (streetPanorama && !streetPanorama.getVisible()) {
              streetPanorama.setPosition(streetCandidate.latLng);
              streetPanorama.setVisible(true);
              syncStreetViewMode();
            }
          }
        }
      );
    }
  } else if (!s.streetView && streetPanorama?.getVisible()) {
    streetPanorama.setVisible(false);
    syncStreetViewMode();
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
  const panoramaVisible = !!streetPanorama?.getVisible();
  const showVisit = mapVisible && !panoramaVisible;
  shell.style.display = showVisit ? 'flex' : 'none';
  if (note) note.style.display = showVisit && visitSearchActive ? 'block' : 'none';
  if (showVisit && !hudUserClosed) showHud();
}

function syncStreetViewMode() {
  const panoramaVisible = !!streetPanorama?.getVisible();
  document.getElementById('mapWrap')?.classList.toggle(
    'street-view-active',
    panoramaVisible
  );
  setBoundaryOverlaysVisible(!panoramaVisible && document.getElementById('gMapContainer')?.style.display === 'block');
  updateVisitUi();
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
  if (!gmap) return;
  gmap.setZoom(clampGmZoom(value));
  syncGmZoomControl();
}

export function zoomGmIn() {
  if (!gmap) return;
  setGmZoom((gmap.getZoom() || GM_MIN_ZOOM) + 1);
}

export function zoomGmOut() {
  if (!gmap) return;
  setGmZoom((gmap.getZoom() || GM_MIN_ZOOM) - 1);
}

function updateStreetUi() {
  const shell = document.getElementById('gStreetShell');
  const btn = document.getElementById('gStreetBtn');
  const note = document.getElementById('gStreetNote');
  if (!shell || !btn || !note) return;

  const mapVisible = document.getElementById('gMapContainer')?.style.display === 'block';
  if (!mapVisible) {
    shell.style.display = 'none';
    return;
  }

  const inPanorama = !!streetPanorama?.getVisible();
  if (inPanorama) {
    shell.style.display = 'flex';
    btn.disabled = false;
    btn.classList.add('active');
    btn.textContent = 'EXIT STREET VIEW';
    note.textContent = 'Interactive 360 panorama active';
    if (!hudUserClosed) showHud();
    return;
  }

  const zoom = gmap?.getZoom() || 0;
  shell.style.display = 'flex';

  if (zoom < STREET_VIEW_MIN_ZOOM) {
    btn.disabled = true;
    btn.classList.remove('active');
    btn.textContent = 'STREET VIEW';
    note.textContent = `Zoom in closer (Z${zoom}/${STREET_VIEW_MIN_ZOOM}) to check Street View`;
    if (!hudUserClosed) showHud();
    return;
  }

  if (streetCoveragePending) {
    btn.disabled = true;
    btn.classList.remove('active');
    btn.textContent = 'CHECKING...';
    note.textContent = 'Scanning for Google Street View coverage...';
    if (!hudUserClosed) showHud();
    return;
  }

  if (streetCandidate) {
    btn.disabled = false;
    btn.classList.remove('active');
    btn.textContent = 'ENTER STREET VIEW';
    note.textContent = streetCandidate.description || 'Coverage available near viewport center';
    if (!hudUserClosed) showHud();
    return;
  }

  btn.disabled = true;
  btn.classList.remove('active');
  btn.textContent = 'NO COVERAGE';
  note.textContent = 'No Street View coverage found at this location';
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

function escapeAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function buildKivuPanelTable(filter = currentKivuFilter) {
  currentKivuFilter = filter || 'all';
  const body = document.getElementById('kivuPanelBody');
  if (!body) return;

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
  const panoramaVisible = !!streetPanorama?.getVisible();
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
  const panoramaVisible = !!streetPanorama?.getVisible();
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

export function searchGmPlace(query) {
  if (!query || !query.trim()) {
    setVisitStatus('Type a location to search in Kigali');
    return;
  }

  const trimmed = query.trim();
  setVisitStatus(`Searching "${trimmed}"...`, true);

  const applySearchResult = (loc, name, address) => {
    if (!gmap) return;
    gmap.panTo(loc);
    gmap.setZoom(16);

    if (visitMarker) visitMarker.setMap(null);
    visitMarker = new google.maps.Marker({
      position: loc,
      map: gmap,
      icon: createVisitIcon(),
      title: name || trimmed,
      zIndex: 100,
    });

    // Track for state sync
    lastSearchQuery = trimmed;
    lastSearchLat = typeof loc.lat === 'function' ? loc.lat() : loc.lat;
    lastSearchLng = typeof loc.lng === 'function' ? loc.lng() : loc.lng;

    setVisitStatus(`${name || trimmed}${address ? ' — ' + address : ''}`, false);
    scheduleStreetViewCheck();
    syncGmZoomControl();
    window.__onGmChange?.('gmState', getGmState());
  };


  const tryGeocoder = () => {
    if (!google.maps?.Geocoder) {
      setVisitStatus(`No results found for "${trimmed}" in Kigali`, false);
      return;
    }
    const geocoder = new google.maps.Geocoder();
    const searchQuery = trimmed.toLowerCase().includes('rwanda') ? trimmed : `${trimmed}, Kigali, Rwanda`;
    geocoder.geocode({ address: searchQuery }, (results, status) => {
      if (status === 'OK' && results?.[0]?.geometry?.location) {
        const place = results[0];
        applySearchResult(place.geometry.location, place.formatted_address?.split(',')[0] || trimmed, place.formatted_address);
      } else {
        setVisitStatus(`No results found for "${trimmed}" in Kigali`, false);
      }
    });
  };

  const tryTextSearch = (service) => {
    service.textSearch(
      {
        query: `${trimmed}, Kigali, Rwanda`,
        location: new google.maps.LatLng(KIGALI.lat, KIGALI.lng),
        radius: 15000,
      },
      (textResults, textStatus) => {
        if (textStatus === google.maps.places.PlacesServiceStatus.OK && textResults?.[0]?.geometry?.location) {
          const place = textResults[0];
          applySearchResult(place.geometry.location, place.name || trimmed, place.formatted_address || 'Kigali, Rwanda');
        } else {
          tryGeocoder();
        }
      }
    );
  };

  if (!gmap || !window.google?.maps) {
    setVisitStatus('Google Maps engine not ready', false);
    return;
  }

  if (google.maps.places?.PlacesService) {
    const service = new google.maps.places.PlacesService(gmap);
    service.findPlaceFromQuery(
      {
        query: `${trimmed}, Kigali, Rwanda`,
        fields: ['name', 'geometry', 'formatted_address'],
        locationBias: new google.maps.LatLngBounds(
          new google.maps.LatLng(KIGALI_BOUNDS.south, KIGALI_BOUNDS.west),
          new google.maps.LatLng(KIGALI_BOUNDS.north, KIGALI_BOUNDS.east)
        ),
      },
      (results, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && results?.[0]?.geometry?.location) {
          const place = results[0];
          applySearchResult(place.geometry.location, place.name || trimmed, place.formatted_address || 'Kigali, Rwanda');
        } else {
          tryTextSearch(service);
        }
      }
    );
  } else {
    tryGeocoder();
  }
}

export function toggleGmStreetView() {
  if (!streetPanorama || !gmap) return;
  const currentlyVisible = streetPanorama.getVisible();
  if (currentlyVisible) {
    streetPanorama.setVisible(false);
  } else if (streetCandidate?.latLng) {
    streetPanorama.setPosition(streetCandidate.latLng);
    streetPanorama.setVisible(true);
  }
  syncStreetViewMode();
  updateStreetUi();
  window.__onGmChange?.('gmState', getGmState());
}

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
    setBoundaryOverlaysVisible(!streetPanorama?.getVisible());
    if (gmInitialFitPending && !selectedDistrictName && !selectedSectorName) {
      gmInitialFitPending = false;
      fitGmToRegion();
    }
    syncBoundaryZoomStyles();
  }
  updateVisitUi();
  updateStreetUi();
  syncGmZoomControl();
}

export function hideGoogleMap() {
  clearGmSectorHighlight();
  closeKivuPanel({ manual: false });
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
  streetPanorama.addListener('position_changed', () => {
    syncCoordDisplay(streetPanorama.getPosition());
  });
  // Single visible_changed listener: sync UI and broadcast to TV
  streetPanorama.addListener('visible_changed', () => {
    syncStreetViewMode();
    window.__onGmChange?.('gmState', getGmState());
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
    if (!streetPanorama?.getVisible()) {
      syncCoordDisplay(e.latLng);
    }
    // Reset HUD auto-dismiss whenever user interacts with the map
    if (!hudUserClosed) resetHudTimer();
  });

  // Frame Rwanda + North Kivu & Sud-Kivu (not all of Central Africa)
  fitGmToRegion();
  gmInitialFitPending = false;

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
