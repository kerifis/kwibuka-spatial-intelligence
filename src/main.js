/**
 * KWIBUKA // Spatial Intelligence Dashboard
 * Main entry point: initializes all modules and binds global state.
 */
import './styles.css';

import events from '../data/events.json';
import histFamilies from '../data/histFamilies.json';
import { synthesizeMatrix } from './gemini.js';
import { sigmoid, sigmoidRate, dayToDate, formatDate, TOTAL_DAYS } from './sigmoid.js';
import {
  initMap, projection, handleResize, renderProvLabels, setMapZoom,
  syncMapZoomControl, currentZoomTransform, initDistricts, highlightDistrict,
  clearDistrictHighlight, zoomToPoint, focusDistrictAt, highlightProvince,
  clearProvinceHighlight, setZoomTransform, activeProvince,
  setZoomExtent, highlightSector, clearSectorHighlight, initSectors, resetMapZoom,
  syncMassGraveVisibility,
} from './map.js';
import { renderHeatmap, toggleHeatmap as toggleHeatLayer, showHeatmap } from './heatmap.js';
import { renderMarkers } from './markers.js';
import { renderMemorialMarkers, toggleMemorials as toggleMemLayer, showMemorials } from './memorials.js';
import { renderRpfAdvance, toggleRpfLayer, hideRpfLayer, showRpfLayer } from './rpf.js';
import {
  showInfoCard, closeInfoCard, showTab, openTestimoniesModal,
  testimoniesPrev, testimoniesNext, renderMemoryKeepers, renderRwandaTech
} from './infocard.js';
import { setMode, currentMode } from './filters.js';
import {
  initGoogleMap, showGoogleMap, hideGoogleMap, showGoogleMapError,
  updateGmMarkers, searchGmPlace, focusGmKigaliCityTower, focusGmDistrict, focusGmSector, clearGmSectorHighlight,
  clearGmDistrictHighlight, highlightGmProvince, resetGmView, buildKivuPanelTable, closeKivuPanel,
  toggleGmStreetView, isGmReady, setGmZoom, zoomGmIn, zoomGmOut, getGmState, applyGmState
} from './googlemap.js';
import { hideHistLayer, toggleHistLayer, histVisible } from './hist.js';
import {
  openMuseum, closeMuseum, rotateMuseum, resetMuseum,
  zoomMuseumTimeline, resetMuseumTimeline, playMuseumTestimony
} from './museum.js';
import {
  buildTimeline, updateTimelinePosition, bindTimelineEvents,
  togglePlay, setSpeed, getPhase, isPlaying, getSpeed, setPlayingState
} from './timeline.js';
import { buildProvinceBars, updateStats, renderEventList } from './stats.js';
import { createKwibukActionRunner } from './voice/kwibukActions.js';
import { initKwibukVoice } from './voice/kwibukVoice.js';
import {
  initCastSync, broadcastChange, broadcastFullState,
  castToTV, checkIsReceiver
} from './castSync.js';

// ── Global State ──────────────────────────────────────────
let currentDay = 0;
let currentFocusedDistrict = null;
let currentFocusedSector = null;
let currentFocusedHistArea = null;
let currentOpenEventId = null;
let currentOpenInfoTab = 'overview';
let currentTestNavTab = 'home';
let currentTestPage = 1;
let currentAiDay = null;
let kigaliActive = false; // track whether Kigali province is highlighted

// ── District Index Data (Rwanda's 30 districts) ───────────
const PROV_COLORS = {
  Kigali: '#ff2244', Eastern: '#ff4466', Northern: '#ff6644',
  Western: '#ff3355', Southern: '#ff2244',
};

const DISTRICTS = [
  // Kigali City
  { name: 'Gasabo',     province: 'Kigali',   lat: -1.890,  lng: 30.112 },
  { name: 'Kicukiro',   province: 'Kigali',   lat: -1.999,  lng: 30.068 },
  { name: 'Nyarugenge', province: 'Kigali',   lat: -1.951,  lng: 30.059 },
  // Eastern Province
  { name: 'Bugesera',   province: 'Eastern',  lat: -2.167,  lng: 30.167 },
  { name: 'Gatsibo',    province: 'Eastern',  lat: -1.683,  lng: 30.467 },
  { name: 'Kayonza',    province: 'Eastern',  lat: -1.917,  lng: 30.583 },
  { name: 'Kirehe',     province: 'Eastern',  lat: -2.350,  lng: 30.683 },
  { name: 'Ngoma',      province: 'Eastern',  lat: -2.150,  lng: 30.517 },
  { name: 'Nyagatare',  province: 'Eastern',  lat: -1.300,  lng: 30.325 },
  { name: 'Rwamagana',  province: 'Eastern',  lat: -1.950,  lng: 30.433 },
  // Northern Province
  { name: 'Burera',     province: 'Northern', lat: -1.467,  lng: 29.850 },
  { name: 'Gakenke',    province: 'Northern', lat: -1.683,  lng: 29.783 },
  { name: 'Gicumbi',    province: 'Northern', lat: -1.567,  lng: 30.100 },
  { name: 'Musanze',    province: 'Northern', lat: -1.500,  lng: 29.633 },
  { name: 'Rulindo',    province: 'Northern', lat: -1.717,  lng: 29.933 },
  // Southern Province
  { name: 'Gisagara',   province: 'Southern', lat: -2.617,  lng: 29.850 },
  { name: 'Huye',       province: 'Southern', lat: -2.583,  lng: 29.750 },
  { name: 'Kamonyi',    province: 'Southern', lat: -2.033,  lng: 29.867 },
  { name: 'Muhanga',    province: 'Southern', lat: -2.083,  lng: 29.750 },
  { name: 'Nyamagabe',  province: 'Southern', lat: -2.450,  lng: 29.483 },
  { name: 'Nyanza',     province: 'Southern', lat: -2.350,  lng: 29.750 },
  { name: 'Nyaruguru',  province: 'Southern', lat: -2.650,  lng: 29.533 },
  { name: 'Ruhango',    province: 'Southern', lat: -2.217,  lng: 29.783 },
  // Western Province
  { name: 'Karongi',    province: 'Western',  lat: -2.083,  lng: 29.333 },
  { name: 'Ngororero',  province: 'Western',  lat: -1.867,  lng: 29.550 },
  { name: 'Nyabihu',    province: 'Western',  lat: -1.650,  lng: 29.500 },
  { name: 'Nyamasheke', province: 'Western',  lat: -2.350,  lng: 29.150 },
  { name: 'Rubavu',     province: 'Western',  lat: -1.683,  lng: 29.333 },
  { name: 'Rutsiro',    province: 'Western',  lat: -1.967,  lng: 29.367 },
  { name: 'Rusizi',     province: 'Western',  lat: -2.483,  lng: 28.917 },
];

// ── Kigali City Sectors (35 Imirenge) ────────────────────
// Kigali Master Plan 2050 data: 3 Districts, 35 Sectors
const KIGALI_SECTORS = [
  // GASABO DISTRICT (15 sectors)
  { name: 'Bumbogo',    district: 'Gasabo',     lat: -1.837, lng: 30.107, cells: 4, role: 'Urban Expansion & Agro-ecological Transition Zone', landmark: 'Lake Muhazi Basin, Bumbogo Hills' },
  { name: 'Gatsata',    district: 'Gasabo',     lat: -1.879, lng: 30.072, cells: 6, role: 'Logistics, Light Industrial & Nyabugogo Gateway', landmark: 'Nyabugogo River Confluence, Transport Depots' },
  { name: 'Gikomero',   district: 'Gasabo',     lat: -1.820, lng: 30.168, cells: 5, role: 'Agricultural Catchment & Rural Heritage Park', landmark: 'Gikomero Memorial, Rural Terracing' },
  { name: 'Gisozi',     district: 'Gasabo',     lat: -1.895, lng: 30.082, cells: 4, role: 'Memorial, Cultural Heritage & Mixed Residential', landmark: 'Kigali Genocide Memorial, ULK Campus' },
  { name: 'Jabana',     district: 'Gasabo',     lat: -1.857, lng: 30.145, cells: 5, role: 'Energy Hub, Green Corridors & Industrial Buffer', landmark: 'Jabana Power Station, Mount Jali Base' },
  { name: 'Jali',       district: 'Gasabo',     lat: -1.843, lng: 30.133, cells: 6, role: 'Ecological Reserve, Mountain Tourism & Comms', landmark: 'Mount Jali Peak (2,075m), Forest Reserve' },
  { name: 'Kacyiru',    district: 'Gasabo',     lat: -1.935, lng: 30.089, cells: 4, role: 'Civic, Diplomatic & Government Ministries District', landmark: 'Prime Minister Office, Embassies, Inema Arts' },
  { name: 'Kimihurura', district: 'Gasabo',     lat: -1.948, lng: 30.101, cells: 3, role: 'Central Administrative & International Conference Hub', landmark: 'Kigali Convention Centre, Supreme Court' },
  { name: 'Kimironko',  district: 'Gasabo',     lat: -1.930, lng: 30.119, cells: 4, role: 'Commercial Transit Node & Mixed Urban Residential', landmark: 'Kimironko Market, Bus Terminal, Prison Site' },
  { name: 'Kinyinya',   district: 'Gasabo',     lat: -1.900, lng: 30.118, cells: 4, role: 'Vision City Modern Urban Township & Tech District', landmark: 'Vision City, High-Density Smart Housing' },
  { name: 'Ndera',      district: 'Gasabo',     lat: -1.890, lng: 30.175, cells: 5, role: 'Special Economic Zone Buffer & Medical Hub', landmark: 'Caraes Ndera Neuropsychiatric Hospital' },
  { name: 'Nduba',      district: 'Gasabo',     lat: -1.832, lng: 30.072, cells: 7, role: 'Environmental Buffer & Northern Hills Conservation', landmark: 'Nduba Ecological Ridge & Watershed' },
  { name: 'Remera',     district: 'Gasabo',     lat: -1.951, lng: 30.112, cells: 4, role: 'National Sports, Entertainment & Aviation Gateway', landmark: 'Amahoro National Stadium, BK Arena' },
  { name: 'Rusororo',   district: 'Gasabo',     lat: -1.857, lng: 30.192, cells: 8, role: 'Convention, Logistics & Innovation City Fringe', landmark: 'Intare Conference Arena, Eastern Gateway' },
  { name: 'Rutunga',    district: 'Gasabo',     lat: -1.871, lng: 30.095, cells: 6, role: 'Water Catchment, Agro-tourism & Lake Reserve', landmark: 'Lake Muhazi Shoreline & Terraces' },
  // KICUKIRO DISTRICT (10 sectors)
  { name: 'Gahanga',    district: 'Kicukiro',   lat: -2.053, lng: 30.071, cells: 6, role: 'Sports & Recreational Park, Southern Urban Growth', landmark: 'Gahanga International Cricket Stadium' },
  { name: 'Gatenga',    district: 'Kicukiro',   lat: -2.007, lng: 30.075, cells: 6, role: 'Medium Density Residential & Slope Forestry', landmark: 'Gatenga Youth Cultural Center' },
  { name: 'Gikondo',    district: 'Kicukiro',   lat: -1.987, lng: 30.065, cells: 4, role: 'Industrial Transition & Urban Residential Quarter', landmark: 'Former Magerwa Industrial Park, Memorial' },
  { name: 'Kagarama',   district: 'Kicukiro',   lat: -2.021, lng: 30.059, cells: 5, role: 'Scenic Residential Ridge & Mount Rebero Buffer', landmark: 'Rebero Slopes, Panoramic Kigali City View' },
  { name: 'Kanombe',    district: 'Kicukiro',   lat: -1.970, lng: 30.137, cells: 4, role: 'Aviation Core, Military Hospital & Residential', landmark: 'Kigali International Airport (KGL), Kanombe' },
  { name: 'Kicukiro',   district: 'Kicukiro',   lat: -1.997, lng: 30.059, cells: 4, role: 'District Administrative & Higher Education Hub', landmark: 'IPRC Kigali Polytechnic, District HQ' },
  { name: 'Kigarama',   district: 'Kicukiro',   lat: -2.030, lng: 30.092, cells: 5, role: 'Cultural Heritage, Memorial & Low-density Living', landmark: 'Rebero Genocide Memorial' },
  { name: 'Masaka',     district: 'Kicukiro',   lat: -2.039, lng: 30.091, cells: 6, role: 'Dry Port Logistics, Railway Terminal & Hospital', landmark: 'Masaka Hospital, Kigali Logistics Platform' },
  { name: 'Niboye',     district: 'Kicukiro',   lat: -2.021, lng: 30.046, cells: 4, role: 'Commercial High Street & Urban Residential Grid', landmark: 'Sonatubes Commercial Corridor' },
  { name: 'Nyarugunga', district: 'Kicukiro',   lat: -1.995, lng: 30.099, cells: 4, role: 'Eastern Aviation Gateway & Wetlands Protection', landmark: 'Kanombe Marshlands, Military Enclave' },
  // NYARUGENGE DISTRICT (10 sectors)
  { name: 'Gitega',     district: 'Nyarugenge', lat: -1.957, lng: 30.059, cells: 5, role: 'Historic Urban Core & Traditional Artisan Fabric', landmark: 'Historic Kigali Settlements, Craft Workshops' },
  { name: 'Kanyinya',   district: 'Nyarugenge', lat: -1.957, lng: 30.032, cells: 4, role: 'Mount Kigali Northern Ridge & Agro-tourism', landmark: 'Nyabarongo River Waterfront' },
  { name: 'Kigali',     district: 'Nyarugenge', lat: -1.946, lng: 30.060, cells: 5, role: 'Historic Mountain Settlement & Mount Kigali Peak', landmark: 'Mount Kigali Forest, Fazenda Sengha' },
  { name: 'Kimisagara', district: 'Nyarugenge', lat: -1.966, lng: 30.047, cells: 4, role: 'High-density Mixed Commercial & Cultural Quarter', landmark: 'Kimisagara Youth Centre, Market Border' },
  { name: 'Mageragere', district: 'Nyarugenge', lat: -1.995, lng: 30.017, cells: 7, role: 'Waterfront Development & Modern Correctional Site', landmark: 'Nyabarongo River Curve, Modern Facility' },
  { name: 'Muhima',     district: 'Nyarugenge', lat: -1.954, lng: 30.046, cells: 7, role: 'Central Transport Hub & Financial Valley Fringe', landmark: 'Nyabugogo Bus Terminal, Slopes to CBD' },
  { name: 'Nyakabanda', district: 'Nyarugenge', lat: -1.972, lng: 30.058, cells: 5, role: 'High-density Hillside Community & Mixed Use', landmark: 'Mount Kigali Foothills' },
  { name: 'Nyamirambo', district: 'Nyarugenge', lat: -1.985, lng: 30.041, cells: 5, role: 'Cultural Capital, Cosmopolitan Center & Sports', landmark: 'Kigali Pelé Stadium, Green Mosque, Biryogo' },
  { name: 'Nyarugenge', district: 'Nyarugenge', lat: -1.950, lng: 30.053, cells: 6, role: 'Central Business District (CBD) & Financial Core', landmark: 'City Hall, Bank of Kigali HQ, Camp Kigali' },
  { name: 'Rwezamenyo', district: 'Nyarugenge', lat: -1.972, lng: 30.046, cells: 4, role: 'Dense Urban Commercial & Hospitality Corridor', landmark: 'Nyamirambo Commercial Corridor' },
];

// ── Musanze District Sectors (15 Imirenge) ───────────────────
// Musanze Physical & Strategic Master Plan: 15 Sectors
const MUSANZE_SECTORS = [
  { name: 'Busogo',    district: 'Musanze', lat: -1.5596, lng: 29.5618, cells: 4, role: 'Agrarian Sciences Higher Education & Seed Research Hub', landmark: 'UR-College of Agriculture & Veterinary Medicine (CAVM), Busogo' },
  { name: 'Cyuve',     district: 'Musanze', lat: -1.4740, lng: 29.6557, cells: 5, role: 'University Corridor & High-density Urban Expansion', landmark: 'INES-Ruhengeri Campus, Cyuve Commercial Node' },
  { name: 'Gacaca',    district: 'Musanze', lat: -1.5023, lng: 29.6974, cells: 4, role: 'Volcano Foothills & Lake Ruhondo Northern Catchment', landmark: 'Gacaca Terraces, Lake Ruhondo Viewpoint' },
  { name: 'Gashaki',   district: 'Musanze', lat: -1.5333, lng: 29.7470, cells: 4, role: 'Twin Lakes Eco-tourism & Peninsula Fisheries', landmark: 'Lake Ruhondo Peninsula & Island Waterways' },
  { name: 'Gataraga',  district: 'Musanze', lat: -1.5355, lng: 29.5147, cells: 4, role: 'Royal Cultural Heritage & Forest Conservation Sanctuary', landmark: 'Buhanga Eco-Park (Coronation Forest of Rwandan Kings)' },
  { name: 'Kimonyi',   district: 'Musanze', lat: -1.5238, lng: 29.5926, cells: 4, role: 'Subterranean Speleological Tourism & Geothermal Zone', landmark: 'Musanze Caves (Ubuvumo bwa Musanze - 2km Lava Tube)' },
  { name: 'Kinigi',    district: 'Musanze', lat: -1.4338, lng: 29.5496, cells: 5, role: 'Global Mountain Gorilla Conservation & High-end Eco-tourism', landmark: 'Volcanoes National Park HQ, Kwita Izina Arena, Ellen Campus' },
  { name: 'Muhoza',    district: 'Musanze', lat: -1.5126, lng: 29.6452, cells: 4, role: 'District Administrative Core, Commercial Hub & Main Market', landmark: 'Musanze District Headquarters, Goico Plaza, Central Bus Terminal' },
  { name: 'Muko',      district: 'Musanze', lat: -1.5450, lng: 29.6195, cells: 4, role: 'River Basin Agro-processing & Mountain Slopes Buffer', landmark: 'Mukungwa River Cascade & Hydroelectric Station' },
  { name: 'Musanze',   district: 'Musanze', lat: -1.4779, lng: 29.5811, cells: 4, role: 'Historic Ruhengeri Township Core & Heritage Node', landmark: 'Ruhengeri Cathedral, Historic Ruhengeri Hospital' },
  { name: 'Nkotsi',    district: 'Musanze', lat: -1.5759, lng: 29.6188, cells: 4, role: 'Mount Kabuye Foothills & Cultural Agro-tourism', landmark: 'Nkotsi Terraces, Red Rocks Rwanda Cultural Centre' },
  { name: 'Nyange',    district: 'Musanze', lat: -1.4278, lng: 29.6256, cells: 4, role: 'Highland Volcanic Farming & Resilient Memorial Heritage', landmark: 'Nyange Volcanic Slopes, Sabyinyo Volcano Base' },
  { name: 'Remera',    district: 'Musanze', lat: -1.5420, lng: 29.7194, cells: 5, role: 'Mukungwa River Corridor & Tea Agro-industrial Zone', landmark: 'Remera Tea Plantations, Mukungwa Riverbank' },
  { name: 'Rwaza',     district: 'Musanze', lat: -1.5589, lng: 29.6671, cells: 4, role: 'Historic Christian Mission & Hydropower Heritage', landmark: 'Rwaza Catholic Parish (Founded 1903), Rwaza Falls' },
  { name: 'Shingiro',  district: 'Musanze', lat: -1.4988, lng: 29.5176, cells: 4, role: 'Volcanoes National Park Buffer Zone & Mountain Agribusiness', landmark: 'Mount Bisoke Base Trail, High-altitude Irish Potato Basin' },
];

const ALL_SECTORS = [...KIGALI_SECTORS, ...MUSANZE_SECTORS];
let currentSectorDistrict = 'Kigali';

window.switchSectorDistrict = (dist) => {
  currentSectorDistrict = dist === 'Musanze' ? 'Musanze' : 'Kigali';
  const tabKigali = document.getElementById('sectTabKigali');
  const tabMusanze = document.getElementById('sectTabMusanze');
  if (tabKigali) tabKigali.classList.toggle('active', currentSectorDistrict === 'Kigali');
  if (tabMusanze) tabMusanze.classList.toggle('active', currentSectorDistrict === 'Musanze');

  const title = document.getElementById('sectPanelTitle');
  const sub = document.getElementById('sectPanelSub');
  if (title) title.textContent = currentSectorDistrict === 'Musanze' ? 'MUSANZE // 15 SECTORS' : 'KIGALI // 35 SECTORS';
  if (sub) sub.textContent = currentSectorDistrict === 'Musanze' ? 'NORTHERN PROVINCE // IMIRENGE' : 'CITY MASTER PLAN // IMIRENGE';

  buildSectorTable(document.getElementById('sectSearchInput')?.value || '');

  // Pan and zoom map to the selected district in geostation mode
  if (currentSectorDistrict === 'Musanze') {
    setZoomExtent(8);
    syncMapZoomControl(8);
    zoomToPoint(29.62, -1.50, 3.2);
  } else {
    setZoomExtent(8);
    syncMapZoomControl(8);
    zoomToPoint(30.09, -1.94, 2.6);
  }
};

const isSmallScreen = () => window.innerWidth <= 900;

function collapseOverlaysForSmallScreen() {
  if (!isSmallScreen()) return;
  const distPanel = document.getElementById('distPanel');
  const distBtn = document.getElementById('distBtn');
  if (distPanel?.classList.contains('open')) {
    distPanel.classList.remove('open');
    distBtn?.classList.remove('on');
  }
  const sectPanel = document.getElementById('sectPanel');
  const sectBtn = document.getElementById('sectBtn');
  if (sectPanel?.classList.contains('open')) {
    sectPanel.classList.remove('open');
    sectBtn?.classList.remove('on');
    document.getElementById('mapWrap')?.classList.remove('sect-open');
  }
  const sip = document.getElementById('sectInfoPopup');
  if (sip) sip.style.display = 'none';
  const sPan = document.getElementById('sPan');
  if (sPan) {
    sPan.classList.add('panel-closed');
    sPan.classList.remove('mob-open');
  }
  document.getElementById('mobBackdrop')?.classList.remove('vis');
  closeKivuPanel({ manual: false, clearSelection: false });
  window.closeGmHud?.();
}

function showSectorPopup(s) {
  const popup = document.getElementById('sectInfoPopup');
  if (!popup || !s) return;
  // On mobile & small screens, keep the floating Sector Info Card hidden to maximize map space
  if (isSmallScreen()) {
    popup.style.display = 'none';
    return;
  }
  const titleEl = document.getElementById('sipTitle');
  const distEl = document.getElementById('sipDistrict');
  const provEl = document.getElementById('sipProvince');
  const cellsEl = document.getElementById('sipCells');
  const coordsEl = document.getElementById('sipCoords');
  const roleEl = document.getElementById('sipMasterPlan');
  const lmEl = document.getElementById('sipLandmarks');

  if (titleEl) titleEl.textContent = `${s.name.toUpperCase()} // SECTOR`;
  if (distEl) distEl.textContent = `${s.district} District`;
  if (provEl) provEl.textContent = s.district === 'Musanze' ? 'Northern Province' : 'City of Kigali';
  if (cellsEl) cellsEl.textContent = s.cells ? `${s.cells} Utugari (Cells)` : 'Subdivisions';
  if (coordsEl) coordsEl.textContent = `${Math.abs(s.lat).toFixed(4)}° S, ${Math.abs(s.lng).toFixed(4)}° E`;
  if (roleEl) roleEl.textContent = s.role || 'Administrative & Residential Unit';
  if (lmEl) lmEl.textContent = s.landmark || '—';

  popup.style.display = 'block';
}

function buildSectorTable(filterText = '') {
  const body = document.getElementById('sectPanelBody');
  if (!body) return;
  const byDist = {};
  const query = (filterText || '').toLowerCase().trim();

  const sourceSectors = currentSectorDistrict === 'Musanze' ? MUSANZE_SECTORS : KIGALI_SECTORS;
  sourceSectors.forEach(s => {
    if (query && !s.name.toLowerCase().includes(query) && !s.district.toLowerCase().includes(query)) {
      return;
    }
    (byDist[s.district] = byDist[s.district] || []).push(s);
  });

  const distOrder = currentSectorDistrict === 'Musanze'
    ? ['Musanze']
    : ['Gasabo', 'Kicukiro', 'Nyarugenge'];
  const distColors = {
    Gasabo: '#00d4aa',
    Kicukiro: '#ffb800',
    Nyarugenge: '#00a8ff',
    Musanze: '#ff8800',
  };

  const sections = distOrder.map(dist => {
    const list = byDist[dist] || [];
    if (list.length === 0) return '';
    const color = distColors[dist] || '#ffb800';
    const rows = list.map(s => {
      const activeClass = (currentFocusedSector?.name === s.name) ? ' active' : '';
      return `<div class="sect-row${activeClass}" data-sector="${s.name}" onclick="window.focusSector('${s.name}')">` +
        `<span class="sect-dot" style="background:${color}"></span>` +
        `<div class="sect-info-col">` +
          `<span class="sect-name">${s.name}</span>` +
          `<span class="sect-coord-sub">${Math.abs(s.lat).toFixed(3)}°S, ${Math.abs(s.lng).toFixed(3)}°E</span>` +
        `</div>` +
        `<span class="sect-action-arrow">›</span>` +
      `</div>`;
    }).join('');

    return `<div class="sect-dist-section">` +
      `<div class="sect-dist-hdr" style="color:${color}">` +
        `<span>${dist.toUpperCase()} DISTRICT</span>` +
        `<span class="sect-dist-count">${list.length}</span>` +
      `</div>` +
      rows +
    `</div>`;
  }).filter(Boolean).join('');

  body.innerHTML = sections || `<div class="sect-empty-msg">No sectors match "${filterText}"</div>`;
}

function buildHistFamilyTable() {
  const body = document.getElementById('histDistBody');
  if (!body) return;
  body.innerHTML = histFamilies.map(area =>
    `<button class="hist-family-row" data-hist-area="${area.id}" onclick="histFocusArea('${area.id}')">` +
    `<span class="hist-family-area">${area.label}</span>` +
    `<span class="hist-family-value">${area.families.toLocaleString()} families</span>` +
    `<span class="hist-family-districts">${area.districts}</span>` +
    `</button>`
  ).join('') +
    `<div class="hist-family-source">DOCUMENTED COHORTS // GAERG SURVEY REPORTING<br>` +
    `Grouped areas reflect source reporting, not inferred district estimates.</div>`;
}

function buildDistrictTable() {
  const body = document.getElementById('distPanelBody');
  if (!body) return;
  const byProv = {};
  DISTRICTS.forEach(d => { (byProv[d.province] = byProv[d.province] || []).push(d); });
  const order = ['Kigali', 'Eastern', 'Northern', 'Southern', 'Western'];
  body.innerHTML = order.map(prov => {
    const list = byProv[prov] || [];
    const color = PROV_COLORS[prov];
    const rows = list.map(d =>
      `<div class="dist-row" data-district="${d.name}" onclick="focusDistrict('${d.name}')">` +
      `<span class="dist-dot" style="background:${color}"></span>` +
      `<span class="dist-name">${d.name}</span>` +
      `</div>`
    ).join('');
    return `<div class="dist-prov-section">` +
      `<div class="dist-prov-hdr" style="color:${color}">` +
      `${prov.toUpperCase()} <span class="dist-prov-count">${list.length}</span></div>` +
      rows +
      `</div>`;
  }).join('');
}

function getActiveEvents(day) {
  return events.filter(e => e.day <= day);
}

// ── Core Update Loop ──────────────────────────────────────
function update(day, broadcast = false) {
  currentDay = day;
  const dt = dayToDate(day);
  const phase = getPhase(day);
  const active = getActiveEvents(day);
  const cumul = Math.round(sigmoid(day));
  const rate = Math.round(sigmoidRate(day));
  const mode = currentMode;

  // Header
  const hDate = document.getElementById('hDate');
  const hPhase = document.getElementById('hPhase');
  const hDay = document.getElementById('hDay');
  if (hDate) hDate.textContent = formatDate(dt);
  if (hPhase) hPhase.textContent = phase.n.toUpperCase();
  if (hDay) hDay.textContent = `DAY ${Math.max(0, day)} / 100`;

  // Timeline
  updateTimelinePosition(day, mode);

  // Stats
  updateStats(cumul, rate, active, day);

  // Map layers
  renderHeatmap(active, day, mode);
  renderRpfAdvance(day, mode);
  renderMarkers(active, day, mode);
  renderMemorialMarkers(mode);
  renderProvLabels(day);
  renderEventList(active);

  // Google Maps satellite markers (CRT mode)
  if (mode === 'crt' && isGmReady()) updateGmMarkers(active, day);

  if (broadcast) {
    broadcastChange('day', day);
  }
}

// ── Application State Representation ──────────────────────
function getAppState() {
  const audio = document.getElementById('bgAudio');
  const icard = document.getElementById('icard');
  const testModal = document.getElementById('testModal');
  const aiModal = document.getElementById('aiModal');
  const distPanel = document.getElementById('distPanel');
  const countLayer = document.querySelector('.prov-layer');

  return {
    day: currentDay,
    playing: isPlaying(),
    speed: getSpeed(),
    mode: currentMode,
    memorials: showMemorials,
    heatmap: showHeatmap,
    rpf: showRpfLayer,
    hist: histVisible,
    deathCount: countLayer ? !countLayer.classList.contains('hidden') : true,
    province: activeProvince,
    district: currentFocusedDistrict,
    histArea: currentFocusedHistArea,
    zoom: { k: currentZoomTransform.k, x: currentZoomTransform.x, y: currentZoomTransform.y },
    infoCard: {
      vis: icard?.classList.contains('vis') || false,
      eventId: currentOpenEventId,
      tab: currentOpenInfoTab || 'overview',
    },
    modals: {
      testimonies: testModal?.classList.contains('vis') || false,
      testTab: currentTestNavTab || 'home',
      testPage: currentTestPage || 1,
      ai: aiModal?.style.display === 'flex',
      aiDay: currentAiDay || currentDay,
      museum: document.body.classList.contains('museum-open'),
      districtPanel: distPanel?.classList.contains('open') || false,
      sectorPanel: document.getElementById('sectPanel')?.classList.contains('open') || false,
      visitKigali: currentMode === 'crt',
    },
    audio: {
      playing: audio ? !audio.paused : false,
      volume: audio ? audio.volume : 0.5,
    },
    gmState: (currentMode === 'crt') ? getGmState() : null,
    situationPanel: (() => {
      const p = document.getElementById('sPan');
      if (!p) return false;
      // On mobile, panel is open when it has mob-open; on desktop, open when NOT panel-closed
      return window.innerWidth < 768
        ? p.classList.contains('mob-open')
        : !p.classList.contains('panel-closed');
    })(),
    timestamp: Date.now(),
  };
}

// ── Remote State Applier (for Receiver/TV) ──────────────────
function applyAppState(data, { isFull } = {}) {
  if (isFull) {
    const s = data;
    if (typeof s.day === 'number') update(s.day);
    if (typeof s.playing === 'boolean') {
      setPlayingState(s.playing, day => update(day, true), () => currentDay);
    }
    if (typeof s.speed === 'number') {
      setSpeed(s.speed, day => update(day, true), () => currentDay);
    }
    if (s.mode && s.mode !== currentMode) {
      window.setMode(s.mode, { silent: true });
    }
    if (typeof s.memorials === 'boolean' && s.memorials !== showMemorials) {
      window.toggleMemorials({ silent: true });
    }
    if (typeof s.heatmap === 'boolean' && s.heatmap !== showHeatmap) {
      window.toggleHeatmap({ silent: true });
    }
    if (typeof s.rpf === 'boolean' && s.rpf !== showRpfLayer) {
      window.toggleRpf({ silent: true });
    }
    if (typeof s.hist === 'boolean' && s.hist !== histVisible) {
      window.toggleHist({ silent: true });
    }
    if (typeof s.deathCount === 'boolean') {
      const layer = document.querySelector('.prov-layer');
      const btn = document.getElementById('countBtn');
      if (layer) {
        layer.classList.toggle('hidden', !s.deathCount);
        btn?.classList.toggle('on', s.deathCount);
      }
    }
    if (s.province) highlightProvince(s.province);
    else clearProvinceHighlight();

    if (s.district) window.focusDistrict(s.district.name, { silent: true });
    else window.clearDistHighlight({ silent: true });

    if (s.histArea) window.histFocusArea(s.histArea, { silent: true });
    else window.histClearHighlight({ silent: true });

    if (s.zoom) setZoomTransform(s.zoom);

    // Sync Google Maps state (CRT/Visit Kigali mode)
    if (s.gmState) {
      applyGmState(s.gmState);
    }

    // Sync Situation Overview panel open/closed
    if (typeof s.situationPanel === 'boolean') {
      const panel = document.getElementById('sPan');
      const backdrop = document.getElementById('mobBackdrop');
      if (panel) {
        if (window.innerWidth < 768) {
          panel.classList.toggle('mob-open', s.situationPanel);
          backdrop?.classList.toggle('vis', s.situationPanel);
        } else {
          panel.classList.toggle('panel-closed', !s.situationPanel);
        }
      }
    }

    if (s.infoCard?.vis && s.infoCard.eventId) {
      window.__showEventById(s.infoCard.eventId, { silent: true });
      if (s.infoCard.tab) window.showTab(s.infoCard.tab, { silent: true });
    } else {
      window.closeIC({ silent: true });
    }

    if (s.modals?.testimonies) {
      if (s.modals.testTab === 'podcast') window.openPodcast({ silent: true });
      else window.openTestimonies({ silent: true });
      if (s.modals.testPage) openTestimoniesModal(s.modals.testPage);
    } else {
      window.closeTestimonies({ silent: true });
    }

    if (s.modals?.museum) window.openMuseum(undefined, { silent: true });
    else if (document.body.classList.contains('museum-open')) window.closeMuseum({ silent: true });

    if (s.modals?.ai) window.analyzeMatrix({ silent: true });
    else window.closeAI({ silent: true });

    if (typeof s.modals?.districtPanel === 'boolean') {
      const panel = document.getElementById('distPanel');
      const btn = document.getElementById('distBtn');
      panel?.classList.toggle('open', s.modals.districtPanel);
      btn?.classList.toggle('on', s.modals.districtPanel);
    }
    if (typeof s.modals?.sectorPanel === 'boolean') {
      const panel = document.getElementById('sectPanel');
      const btn = document.getElementById('sectBtn');
      panel?.classList.toggle('open', s.modals.sectorPanel);
      btn?.classList.toggle('on', s.modals.sectorPanel);
      if (s.modals.sectorPanel) {
        buildSectorTable();
        initSectors(KIGALI_SECTORS);
      }
    }
  } else {
    // Incremental change
    const { key, value } = data;
    switch (key) {
      case 'sector':
        if (value) window.focusSector(value.name, { silent: true });
        else window.clearSectHighlight({ silent: true });
        break;
      case 'day':
        update(value);
        break;
      case 'play':
        setPlayingState(value, day => update(day, true), () => currentDay);
        break;
      case 'speed':
        setSpeed(value, day => update(day, true), () => currentDay);
        break;
      case 'mode':
        window.setMode(value, { silent: true });
        break;
      case 'province':
        if (value) highlightProvince(value);
        else clearProvinceHighlight();
        break;
      case 'district':
        if (value) window.focusDistrict(value.name, { silent: true });
        else window.clearDistHighlight({ silent: true });
        break;
      case 'histArea':
        if (value) window.histFocusArea(value, { silent: true });
        else window.histClearHighlight({ silent: true });
        break;
      case 'memorials':
        if (value !== showMemorials) window.toggleMemorials({ silent: true });
        break;
      case 'heatmap':
        if (value !== showHeatmap) window.toggleHeatmap({ silent: true });
        break;
      case 'rpf':
        if (value !== showRpfLayer) window.toggleRpf({ silent: true });
        break;
      case 'hist':
        if (value !== histVisible) window.toggleHist({ silent: true });
        break;
      case 'deathCount': {
        const layer = document.querySelector('.prov-layer');
        const btn = document.getElementById('countBtn');
        if (layer) {
          layer.classList.toggle('hidden', !value);
          btn?.classList.toggle('on', value);
        }
        break;
      }
      case 'zoom':
        setZoomTransform(value);
        break;
      case 'gmState':
        applyGmState(value);
        break;
      case 'situationPanel': {
        const panel = document.getElementById('sPan');
        const backdrop = document.getElementById('mobBackdrop');
        if (panel) {
          if (window.innerWidth < 768) {
            panel.classList.toggle('mob-open', value);
            backdrop?.classList.toggle('vis', value);
          } else {
            panel.classList.toggle('panel-closed', !value);
          }
        }
        break;
      }
      case 'infoCard':
        if (value.vis && value.id) {
          window.__showEventById(value.id, { silent: true });
          if (value.tab) window.showTab(value.tab, { silent: true });
        } else {
          window.closeIC({ silent: true });
        }
        break;
      case 'infoTab':
        window.showTab(value, { silent: true });
        break;
      case 'testimonies':
        if (value.open) {
          if (value.tab === 'podcast') window.openPodcast({ silent: true });
          else window.openTestimonies({ silent: true });
          if (value.page) openTestimoniesModal(value.page);
        } else {
          window.closeTestimonies({ silent: true });
        }
        break;
      case 'museum':
        if (value.open) window.openMuseum(value.room, { silent: true });
        else window.closeMuseum({ silent: true });
        break;
      case 'ai':
        if (value.open) window.analyzeMatrix({ silent: true });
        else window.closeAI({ silent: true });
        break;
      case 'districtPanel': {
        const panel = document.getElementById('distPanel');
        const btn = document.getElementById('distBtn');
        panel?.classList.toggle('open', value);
        btn?.classList.toggle('on', value);
        break;
      }
      case 'sectorPanel': {
        const panel = document.getElementById('sectPanel');
        const btn = document.getElementById('sectBtn');
        panel?.classList.toggle('open', value);
        btn?.classList.toggle('on', value);
        if (value) {
          buildSectorTable();
          initSectors(KIGALI_SECTORS);
          const dp = document.getElementById('distPanel');
          const db = document.getElementById('distBtn');
          dp?.classList.remove('open');
          db?.classList.remove('on');
        }
        break;
      }
      case 'audio': {
        const audio = document.getElementById('bgAudio');
        if (audio) {
          if (value.playing) audio.play().catch(() => {});
          else audio.pause();
          if (typeof value.volume === 'number') audio.volume = value.volume;
        }
        break;
      }
    }
  }
}

// ── Initialization ────────────────────────────────────────
async function init() {
  const container = document.getElementById('mapWrap');

  await initMap(container);
  const ldg = document.getElementById('ldg');
  if (ldg) ldg.style.display = 'none';

  buildProvinceBars();
  buildTimeline();
  buildDistrictTable();
  buildKivuPanelTable();
  buildSectorTable();
  buildHistFamilyTable();
  initDistricts(); // async, loads ADM2 polygons in background
  // Sectors (4.3MB Kigali & Musanze ADM3 polygons) are now lazy-loaded on demand when SECT / Kigali is opened!

  // Timeline scrubber drag / touch binding
  bindTimelineEvents(day => update(day, true));

  // Initial UI state
  document.querySelector('.prov-layer')?.classList.add('hidden');
  setSpeed(0.5, day => update(day, true), () => currentDay);
  collapseOverlaysForSmallScreen();

  let _wasSmallScreen = isSmallScreen();
  window.addEventListener('resize', () => {
    const nowSmall = isSmallScreen();
    if (nowSmall && !_wasSmallScreen) {
      collapseOverlaysForSmallScreen();
    }
    _wasSmallScreen = nowSmall;
  });

  const isDisplayReceiver = checkIsReceiver();

  update(0);
  if (!isDisplayReceiver) {
    togglePlay(day => update(day, true), () => currentDay);
  }

  const bgAudio = document.getElementById('bgAudio');
  if (bgAudio) {
    bgAudio.volume = 0.5;
  }

  // Coordinate display on mouse move
  container.addEventListener('mousemove', e => {
    if (currentMode === 'crt') return;
    const rect = container.getBoundingClientRect();
    const [svgX, svgY] = currentZoomTransform.invert([e.clientX - rect.left, e.clientY - rect.top]);
    const coords = projection.invert([svgX, svgY]);
    if (coords) {
      const coordD = document.getElementById('coordD');
      if (coordD) {
        coordD.textContent =
          `${Math.abs(coords[1]).toFixed(4)} ${coords[1] < 0 ? 'S' : 'N'}, ` +
          `${Math.abs(coords[0]).toFixed(4)} ${coords[0] < 0 ? 'W' : 'E'}`;
      }
    }
  });

  // Resize handler — use ResizeObserver on the map container so we catch
  // any layout change that alters the SVG's rendered size (timeline panel,
  // sector panel, DevTools, window resize, etc.), not just window resize.
  let _resizeRaf = null;
  const _resizeObs = new ResizeObserver(() => {
    if (_resizeRaf) cancelAnimationFrame(_resizeRaf);
    _resizeRaf = requestAnimationFrame(() => {
      handleResize(container);
      update(currentDay);
    });
  });
  _resizeObs.observe(container);

  // Manual zoom hook for broadcast
  window.__onManualZoomPan = (transform) => {
    broadcastChange('zoom', transform);
  };

  // Google Maps state change hook for broadcast (zoom, pan, street view, search)
  window.__onGmChange = (key, value) => {
    broadcastChange(key, value);
  };

  // Arrow key zoom
  window.addEventListener('keydown', e => {
    if (document.body.classList.contains('museum-open')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentMode === 'crt' && isGmReady()) zoomGmIn();
      else {
        const maxK = kigaliActive ? 5 : 1.5;
        const k = Math.min(maxK, currentZoomTransform.k * 1.2);
        setMapZoom(k);
        broadcastChange('zoom', { k, x: currentZoomTransform.x, y: currentZoomTransform.y });
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentMode === 'crt' && isGmReady()) zoomGmOut();
      else {
        const k = Math.max(1, currentZoomTransform.k / 1.5);
        setMapZoom(k);
        broadcastChange('zoom', { k, x: currentZoomTransform.x, y: currentZoomTransform.y });
      }
    }
  });

  // ── Voice Control Initialization ─────────────────────────
  const duckAudio = (ducked) => {
    const audio = document.getElementById('bgAudio');
    if (!audio) return;
    if (ducked) {
      if (!audio.paused) {
        audio._wasPlayingBeforeVoice = true;
        audio.volume = Math.min(audio.volume, 0.08);
      }
    } else {
      if (audio._wasPlayingBeforeVoice) {
        audio._wasPlayingBeforeVoice = false;
        const slider = document.getElementById('volSlider');
        audio.volume = slider ? Number(slider.value) : 0.5;
      }
    }
  };

  const actionRunner = createKwibukActionRunner({
    getDay: () => currentDay,
    setDay: (day) => update(day, true),
    togglePlay: () => window.togglePlay(),
    setSpeed: (spd) => window.setSpd(spd),
    getPhase: (day) => getPhase(day),
    sigmoid: (day) => sigmoid(day),
    sigmoidRate: (day) => sigmoidRate(day),
    getActiveEvents: (day) => getActiveEvents(day),
    setMode: (mode) => window.setMode(mode),
    getMode: () => currentMode,
    focusDistrict: (name) => window.focusDistrict(name),
    clearDistHighlight: () => window.clearDistHighlight(),
    toggleMemorials: () => window.toggleMemorials(),
    getMemorialsVisible: () => showMemorials,
    toggleHeatmap: () => window.toggleHeatmap(),
    getHeatmapVisible: () => showHeatmap,
    toggleRpf: () => window.toggleRpf(),
    getRpfVisible: () => showRpfLayer,
    toggleHist: () => window.toggleHist(),
    getHistVisible: () => histVisible,
    toggleDeathCount: () => window.toggleDeathCount(),
    openTestimonies: () => window.openTestimonies(),
    openPodcast: () => window.openPodcast(),
    closeTestimonies: () => window.closeTestimonies(),
    testimoniesNext: () => window.testimoniesNext(),
    testimoniesPrev: () => window.testimoniesPrev(),
    setTestNav: (tab) => {
      const btn = document.querySelector(`.test-nav-btn[onclick*="${tab}"]`) || document.querySelector('.test-nav-btn');
      if (btn) window.setTestNav(btn, tab);
    },
    showTab: (t) => window.showTab(t),
    closeIC: () => window.closeIC(),
    showEventById: (id) => window.__showEventById(id),
    analyzeMatrix: () => window.analyzeMatrix(),
    closeAI: () => window.closeAI(),
    openMuseum: (r) => window.openMuseum(r),
    closeMuseum: () => window.closeMuseum(),
    museumRotate: (d) => window.museumRotate(d),
    museumReset: () => window.museumReset(),
    toggleDistrictPanel: () => window.toggleDistrictPanel(),
    openVisitKigali: () => window.openVisitKigali(),
    searchPlace: (q, opts) => searchGmPlace(q, opts),
    searchAnySector: (q) => {
      if (currentMode !== 'crt') window.setMode('crt');
      return searchGmPlace(`${q} sector`);
    },
    toggleStreetView: () => window.toggleStreetView(),
    exitStreetView: () => window.exitGmStreetView?.(),
    toggle3dKigali: (action) => {
      const container3d = document.getElementById('gMap3dContainer');
      const isCurrently3d = container3d?.style.display === 'block';
      if (action === 'exit' && !isCurrently3d) return;
      if (action === 'enter' && isCurrently3d) return;
      return window.toggleKigali3D?.();
    },
    zoomIn: () => window.zoomIn(),
    zoomOut: () => window.zoomOut(),
    setZoom: (v) => window.setZoom(v),
    togglePanel: () => window.togglePanel(),
    toggleAudio: () => window.toggleAudio(),
    setVolume: (v) => window.setVolume(v),
    castToTV: () => window.castToTV(),
    districts: DISTRICTS,
    sectors: ALL_SECTORS,
    focusSector: (name) => window.focusSector(name),
    clearSectHighlight: () => window.clearSectHighlight(),
  });

  initKwibukVoice({ runner: actionRunner, duckAudio });

  // ── Cast & Presentation Synchronization ──────────────────
  await initCastSync({
    getState: getAppState,
    applyState: applyAppState,
    showToast: (msg) => {
      const toast = document.getElementById('castToast');
      if (toast) {
        toast.innerHTML = `<span>⊡</span> ${msg}`;
        toast.classList.add('vis');
        setTimeout(() => toast.classList.remove('vis'), 4000);
      }
    }
  });

  // Initial mass-grave visibility state sync (hides casualty data & red circles when off)
  document.body.classList.toggle('mass-grave-off', !showMemorials);
  syncMassGraveVisibility(showMemorials);
}

// ── Global Event Handlers (bound to window for HTML onclick) ──
window.__showEventById = (id, opts = {}) => {
  currentOpenEventId = id;
  const ev = events.find(e => e.id === id);
  if (!ev) return;
  const p = projection([ev.lng, ev.lat]);
  if (p) showInfoCard(ev, p);
  if (!opts.silent) {
    broadcastChange('infoCard', { vis: true, id, tab: currentOpenInfoTab });
  }
};

window.selectProvince = (name, e, opts = {}) => {
  const isKigali = name === 'Kigali';

  if (activeProvince === name) {
    // De-select
    clearProvinceHighlight();
    highlightGmProvince('');
    if (!opts.silent) broadcastChange('province', null);
    if (kigaliActive) {
      kigaliActive = false;
      setZoomExtent(1.5);
      syncMapZoomControl(1.5);
      document.getElementById('mapWrap')?.classList.remove('kigali-active', 'sect-open');
      const sp = document.getElementById('sectPanel');
      sp?.classList.remove('open');
      document.getElementById('sectBtn')?.classList.remove('on');
      window.closeSectorPopup?.();
      window.resetMapZoom?.();
    }
    return;
  }

  highlightProvince(name);
  highlightGmProvince(name);
  if (!opts.silent) broadcastChange('province', name);

  // Kigali: expand zoom to 8x, show 35-sector panel on right & load Kigali sectors (desktop only)
  if (isKigali) {
    kigaliActive = true;
    setZoomExtent(8);
    syncMapZoomControl(8);
    if (!isSmallScreen()) {
      document.getElementById('mapWrap')?.classList.add('kigali-active', 'sect-open');
      const sp = document.getElementById('sectPanel');
      sp?.classList.add('open');
      document.getElementById('sectBtn')?.classList.add('on');
    } else {
      document.getElementById('mapWrap')?.classList.add('kigali-active');
    }
    // Mutual exclusivity: when SECT is ON, DIST must go OFF
    const dp = document.getElementById('distPanel');
    if (dp?.classList.contains('open')) {
      dp.classList.remove('open');
      document.getElementById('distBtn')?.classList.remove('on');
      if (!opts.silent) broadcastChange('districtPanel', false);
    }
    buildSectorTable();
    initSectors(KIGALI_SECTORS);
    zoomToPoint(30.09, -1.94, 2.6);
  } else if (kigaliActive) {
    kigaliActive = false;
    setZoomExtent(1.5);
    syncMapZoomControl(1.5);
    document.getElementById('mapWrap')?.classList.remove('kigali-active', 'sect-open');
    const sp = document.getElementById('sectPanel');
    sp?.classList.remove('open');
    document.getElementById('sectBtn')?.classList.remove('on');
    window.closeSectorPopup?.();
  }

  // Clean ArcGIS Master Plan style tooltip without lives-lost cards
  const ttip = document.getElementById('ttip');
  if (ttip) {
    ttip.innerHTML = `<div style="padding:4px 8px"><div style="font-size:11px;font-weight:700;color:var(--amb);letter-spacing:1.5px">${name.toUpperCase()} PROVINCE</div><div style="margin-top:2px;font-size:8.5px;color:var(--tx2)">${isKigali ? 'City of Kigali // 3 Districts, 35 Sectors' : 'Rwanda Administrative Region'}</div></div>`;
    if (e && e.clientX) {
      ttip.style.left = (e.clientX + 15) + 'px';
      ttip.style.top = (e.clientY + 15) + 'px';
    }
    ttip.style.opacity = '1';
    ttip.classList.add('vis');
    setTimeout(() => {
      ttip.style.opacity = '0';
      ttip.classList.remove('vis');
    }, 3200);
  }
};

window.setMode = (mode, opts = {}) => {
  hideHistLayer();
  if (mode === 'crt') hideRpfLayer();
  setMode(mode, () => update(currentDay));
  const visitBtn = document.getElementById('visitKigaliBtn');
  visitBtn?.classList.toggle('active', mode === 'crt');
  visitBtn?.setAttribute('aria-pressed', mode === 'crt' ? 'true' : 'false');
  if (mode === 'crt') {
    initGoogleMap()
      .then(() => {
        showGoogleMap();
        updateGmMarkers(getActiveEvents(currentDay), currentDay);
      })
      .catch(e => {
        console.warn('Google Maps init failed', e);
        showGoogleMapError(e);
      });
  } else {
    hideGoogleMap();
    syncMapZoomControl();
  }
  if (!opts.silent) {
    broadcastChange('mode', mode);
  }
};

window.togglePlay = (opts = {}) => {
  togglePlay(day => update(day, true), () => currentDay);
  if (!opts.silent) {
    broadcastChange('play', isPlaying());
  }
};

window.setSpd = (s, opts = {}) => {
  setSpeed(s, day => update(day, true), () => currentDay);
  if (!opts.silent) {
    broadcastChange('speed', s);
  }
};

window.openMuseum = (room, opts = {}) => {
  openMuseum(room);
  if (!opts.silent) {
    broadcastChange('museum', { open: true, room });
  }
};

// Deep link from the /museum landing page: /?museum=1 or /?museum=<room>
(() => {
  const room = new URLSearchParams(location.search).get('museum');
  if (room) window.addEventListener('load', () => openMuseum(room === '1' ? undefined : room));
})();

window.closeMuseum = (opts = {}) => {
  closeMuseum();
  if (!opts.silent) {
    broadcastChange('museum', { open: false });
  }
};

window.museumRotate = (delta) => rotateMuseum(delta);
window.museumReset = () => resetMuseum();
window.museumTimelineZoom = (factor) => zoomMuseumTimeline(factor);
window.museumTimelineReset = () => resetMuseumTimeline();
window.museumPlayTestimony = (videoId) => playMuseumTestimony(videoId);
window.toggleStreetView = () => toggleGmStreetView();
window.searchKigaliPlace = () => searchGmPlace(document.getElementById('gVisitInput')?.value);
window.openVisitKigali = async () => {
  if (currentMode !== 'crt') {
    window.setMode('crt');
  }
  try {
    await initGoogleMap();
    showGoogleMap();
    updateGmMarkers(getActiveEvents(currentDay), currentDay);
    await focusGmKigaliCityTower();
  } catch (e) {
    console.warn('Visit Kigali focus failed:', e);
    showGoogleMapError(e);
  }
};

window.toggleMemorials = (opts = {}) => {
  toggleMemLayer();
  syncMassGraveVisibility(showMemorials);
  update(currentDay);
  if (!opts.silent) {
    broadcastChange('memorials', showMemorials);
  }
};

window.toggleHeatmap = (opts = {}) => {
  toggleHeatLayer();
  update(currentDay);
  if (!opts.silent) {
    broadcastChange('heatmap', showHeatmap);
  }
};

window.toggleRpf = (opts = {}) => {
  hideHistLayer();
  toggleRpfLayer();
  update(currentDay);
  if (!opts.silent) {
    broadcastChange('rpf', showRpfLayer);
  }
};

window.toggleHist = (opts = {}) => {
  const on = toggleHistLayer();
  if (on) {
    hideRpfLayer();
    closeInfoCard();
    document.querySelectorAll('.fbtn[data-m]').forEach(btn => btn.classList.remove('on', 'on-a', 'on-r', 'on-h'));
    document.querySelectorAll('[data-m="hist"]').forEach(b => b.classList.add('on-h'));
  } else {
    clearDistrictHighlight();
    document.querySelectorAll('.hist-family-row').forEach(r => r.classList.remove('active'));
    setMode(currentMode, () => update(currentDay));
  }
  if (!opts.silent) {
    broadcastChange('hist', on);
  }
};

window.closeIC = (opts = {}) => {
  currentOpenEventId = null;
  closeInfoCard();
  if (!opts.silent) {
    broadcastChange('infoCard', { vis: false });
  }
};

const _hideSidePanels = () => {
  const mk = document.getElementById('mkPanel');
  const rt = document.getElementById('rtPanel');
  if (mk) mk.style.display = 'none';
  if (rt) rt.style.display = 'none';
};

window.openTestimonies = (opts = {}) => {
  currentTestNavTab = 'home';
  currentTestPage = 1;
  openTestimoniesModal(1);
  document.querySelectorAll('.test-nav-btn').forEach(b => b.classList.remove('test-nav-on'));
  document.querySelector('.test-nav-btn[onclick*="home"]')?.classList.add('test-nav-on');
  const testContent = document.getElementById('testContent');
  if (testContent) testContent.style.display = '';
  _hideSidePanels();
  const pagination = document.querySelector('.test-pagination');
  if (pagination) pagination.style.display = '';
  window.updateModalAux?.();
  if (!opts.silent) {
    broadcastChange('testimonies', { open: true, tab: 'home', page: 1 });
  }
};

window.openPodcast = (opts = {}) => {
  currentTestNavTab = 'podcast';
  currentTestPage = 6;
  openTestimoniesModal(6);
  document.querySelectorAll('.test-nav-btn').forEach(b => b.classList.remove('test-nav-on'));
  document.querySelector('.test-nav-btn[onclick*="podcast"]')?.classList.add('test-nav-on');
  const testContent = document.getElementById('testContent');
  if (testContent) testContent.style.display = '';
  _hideSidePanels();
  const pagination = document.querySelector('.test-pagination');
  if (pagination) pagination.style.display = 'none';
  window.updateModalAux?.();
  if (!opts.silent) {
    broadcastChange('testimonies', { open: true, tab: 'podcast', page: 6 });
  }
};

window.closeTestimonies = (opts = {}) => {
  document.getElementById('testModal')?.classList.remove('vis');
  if (!opts.silent) {
    broadcastChange('testimonies', { open: false });
  }
};

window.testimoniesPrev = () => {
  testimoniesPrev();
  broadcastChange('testimonies', { open: true, tab: currentTestNavTab, page: currentTestPage - 1 });
};

window.testimoniesNext = () => {
  testimoniesNext();
  broadcastChange('testimonies', { open: true, tab: currentTestNavTab, page: currentTestPage + 1 });
};

window.setTestNav = (btn, tab) => {
  currentTestNavTab = tab;
  document.querySelectorAll('.test-nav-btn').forEach(b => b.classList.remove('test-nav-on'));
  btn.classList.add('test-nav-on');

  const content    = document.getElementById('testContent');
  const mkPanel    = document.getElementById('mkPanel');
  const rtPanel    = document.getElementById('rtPanel');
  const pagination = document.querySelector('.test-pagination');

  const hideSidePanels = () => {
    if (mkPanel) mkPanel.style.display = 'none';
    if (rtPanel) rtPanel.style.display = 'none';
  };

  if (tab === 'memkeepers') {
    if (content) content.style.display = 'none';
    hideSidePanels();
    if (mkPanel) {
      mkPanel.style.display = 'flex';
      mkPanel.style.flexDirection = 'column';
    }
    renderMemoryKeepers();
  } else if (tab === 'rwandatech') {
    if (content) content.style.display = 'none';
    hideSidePanels();
    if (rtPanel) {
      rtPanel.style.display = 'flex';
      rtPanel.style.flexDirection = 'column';
    }
    const frame = document.getElementById('rtMeetFrame');
    if (frame && !frame.src) frame.src = frame.dataset.src;
  } else if (tab === 'podcast') {
    if (content) content.style.display = '';
    hideSidePanels();
    if (pagination) pagination.style.display = 'none';
    openTestimoniesModal(6);
  } else {
    if (content) content.style.display = '';
    hideSidePanels();
    if (pagination) pagination.style.display = '';
    if (tab === 'home') openTestimoniesModal(1);
  }

  broadcastChange('testimonies', { open: true, tab, page: currentTestPage });
};

window.filterMK = (btn, region) => {
  document.querySelectorAll('.mk-filter').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('.mk-card').forEach(card => {
    card.style.display = (region === 'all' || card.dataset.region === region) ? '' : 'none';
  });
};

window.showTab = (t, opts = {}) => {
  currentOpenInfoTab = t;
  showTab(t);
  if (!opts.silent) {
    broadcastChange('infoTab', t);
  }
};

window.analyzeMatrix = async (opts = {}) => {
  const day = currentDay;
  currentAiDay = day;
  if (day < 45) return;
  const active = getActiveEvents(day);
  const cumul = Math.round(sigmoid(day));
  const rate = Math.round(sigmoidRate(day));

  const modal = document.getElementById('aiModal');
  if (modal) modal.style.display = 'flex';
  const aiDay = document.getElementById('aiDay');
  if (aiDay) aiDay.textContent = day;
  const contentArea = document.getElementById('aiContent');
  if (contentArea) {
    contentArea.innerHTML = '<div class="ai-loading">Accessing Gemini Intelligence Layer...</div>';
  }

  if (!opts.silent) {
    broadcastChange('ai', { open: true, day });
  }

  const report = await synthesizeMatrix(day, cumul, rate, active);
  if (contentArea) {
    contentArea.innerHTML = report.split('\n\n').map(p => `<p>${p.replace(/\n/g, '<br/>')}</p>`).join('');
  }
};

window.closeAI = (opts = {}) => {
  const modal = document.getElementById('aiModal');
  if (modal) modal.style.display = 'none';
  if (!opts.silent) {
    broadcastChange('ai', { open: false });
  }
};

window.togglePanel = (opts = {}) => {
  // If 3D Kigali mode is currently hiding Situation Overview, exit 3D Kigali first so Situation Overview & HUD don't overlap
  if (document.body.classList.contains('kigali-3d-mode')) {
    window.toggleKigali3D?.();
    const panel = document.getElementById('sPan');
    panel?.classList.remove('panel-closed');
    if (window.innerWidth < 768) {
      panel?.classList.add('mob-open');
      document.getElementById('mobBackdrop')?.classList.add('vis');
    }
    if (!opts.silent) broadcastChange('situationPanel', true);
    return;
  }
  // If Kivu mode is currently hiding Situation Overview, exit Kivu mode first so Situation Overview can open cleanly
  if (document.body.classList.contains('kivu-mode')) {
    closeKivuPanel({ manual: true, clearSelection: false });
    const panel = document.getElementById('sPan');
    panel?.classList.remove('panel-closed');
    if (window.innerWidth < 768) {
      panel?.classList.add('mob-open');
      document.getElementById('mobBackdrop')?.classList.add('vis');
    }
    if (!opts.silent) broadcastChange('situationPanel', true);
    return;
  }
  const mobile = window.innerWidth < 768;
  let isOpen;
  if (mobile) {
    const panel = document.getElementById('sPan');
    const backdrop = document.getElementById('mobBackdrop');
    panel?.classList.toggle('mob-open');
    backdrop?.classList.toggle('vis');
    isOpen = panel?.classList.contains('mob-open') ?? false;
  } else {
    const panel = document.getElementById('sPan');
    panel?.classList.toggle('panel-closed');
    isOpen = panel ? !panel.classList.contains('panel-closed') : true;
  }
  if (!opts.silent) {
    broadcastChange('situationPanel', isOpen);
  }
};

window.setZoom = (v, opts = {}) => {
  if (currentMode === 'crt' && isGmReady()) setGmZoom(+v);
  else setMapZoom(+v);
  if (!opts.silent) {
    broadcastChange('zoom', { k: +v, x: currentZoomTransform.x, y: currentZoomTransform.y });
  }
};

window.zoomIn = (opts = {}) => {
  if (currentMode === 'crt' && isGmReady()) zoomGmIn();
  else {
    const maxK = kigaliActive ? 5 : 1.5;
    const k = Math.min(maxK, currentZoomTransform.k * 1.2);
    setMapZoom(k);
    if (!opts.silent) broadcastChange('zoom', { k, x: currentZoomTransform.x, y: currentZoomTransform.y });
  }
};

window.zoomOut = (opts = {}) => {
  if (currentMode === 'crt' && isGmReady()) zoomGmOut();
  else {
    const k = Math.max(1, currentZoomTransform.k / 1.5);
    setMapZoom(k);
    if (!opts.silent) broadcastChange('zoom', { k, x: currentZoomTransform.x, y: currentZoomTransform.y });
  }
};

window.toggleDistrictPanel = (opts = {}) => {
  const panel = document.getElementById('distPanel');
  const btn   = document.getElementById('distBtn');
  const open  = panel?.classList.toggle('open');
  btn?.classList.toggle('on', open);
  if (open) {
    const sectPanel = document.getElementById('sectPanel');
    const sectBtn = document.getElementById('sectBtn');
    if (sectPanel?.classList.contains('open')) {
      sectPanel.classList.remove('open');
      sectBtn?.classList.remove('on');
      window.closeSectorPopup?.();
      document.getElementById('mapWrap')?.classList.remove('sect-open');
      if (!opts.silent) broadcastChange('sectorPanel', false);
    }
  }
  if (!opts.silent) {
    broadcastChange('districtPanel', open);
  }
};

window.focusDistrict = (name, opts = {}) => {
  document.querySelectorAll('.dist-row').forEach(r => r.classList.remove('active'));
  document.querySelector(`.dist-row[data-district="${name}"]`)?.classList.add('active');
  const d = DISTRICTS.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!d) return;
  currentFocusedDistrict = d;

  if (name.toLowerCase() === 'musanze') {
    currentSectorDistrict = 'Musanze';
    const sp = document.getElementById('sectPanel');
    if (sp?.classList.contains('open')) {
      window.switchSectorDistrict('Musanze');
    }
  } else if (['gasabo', 'kicukiro', 'nyarugenge'].includes(name.toLowerCase())) {
    currentSectorDistrict = 'Kigali';
    const sp = document.getElementById('sectPanel');
    if (sp?.classList.contains('open')) {
      window.switchSectorDistrict('Kigali');
    }
  }

  if (currentMode === 'crt') {
    focusGmDistrict(d.name, d.lat, d.lng);
  } else {
    focusDistrictAt(name, d.lng, d.lat);
  }
  // On mobile & small screens, auto-hide district menu after selecting to maximize map space
  if (isSmallScreen()) {
    document.getElementById('distPanel')?.classList.remove('open');
    document.getElementById('distBtn')?.classList.remove('on');
  }
  if (!opts.silent) {
    broadcastChange('district', { name: d.name, lat: d.lat, lng: d.lng });
  }
};

window.clearDistHighlight = (opts = {}) => {
  currentFocusedDistrict = null;
  clearDistrictHighlight();
  clearGmDistrictHighlight();
  document.querySelectorAll('.dist-row').forEach(r => r.classList.remove('active'));
  if (!opts.silent) {
    broadcastChange('district', null);
  }
};

window.focusSector = async (name, opts = {}) => {
  document.querySelectorAll('.sect-row').forEach(r => r.classList.remove('active'));
  document.querySelector(`.sect-row[data-sector="${name}"]`)?.classList.add('active');
  const s = ALL_SECTORS.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!s) return;
  currentFocusedSector = s;
  showSectorPopup(s);

  // If in CRT mode, focus in Google Maps satellite mode at Z15 with yellow boundary marker
  if (currentMode === 'crt') {
    focusGmSector(s.name, s.lat, s.lng);
  } else {
    // Ensure lazy-loaded sector polygons exist before highlighting in Standard mode
    await initSectors(ALL_SECTORS);
    highlightSector(s.name, s.lng, s.lat);
  }
  // On mobile & small screens, auto-hide sector menu after selecting to maximize map space
  if (isSmallScreen()) {
    document.getElementById('sectPanel')?.classList.remove('open');
    document.getElementById('sectBtn')?.classList.remove('on');
    document.getElementById('mapWrap')?.classList.remove('sect-open');
  }

  if (!opts.silent) {
    broadcastChange('sector', { name: s.name, lat: s.lat, lng: s.lng, district: s.district });
  }
};

window.clearSectHighlight = (opts = {}) => {
  currentFocusedSector = null;
  clearSectorHighlight();
  clearGmSectorHighlight();
  document.querySelectorAll('.sect-row').forEach(r => r.classList.remove('active'));
  window.closeSectorPopup();
  if (!opts.silent) {
    broadcastChange('sector', null);
  }
};

window.closeSectorPopup = () => {
  const popup = document.getElementById('sectInfoPopup');
  if (popup) popup.style.display = 'none';
};

window.zoomToCurrentSector = () => {
  if (currentFocusedSector) {
    if (currentMode === 'crt') {
      focusGmSector(currentFocusedSector.name, currentFocusedSector.lat, currentFocusedSector.lng);
    } else {
      highlightSector(currentFocusedSector.name, currentFocusedSector.lng, currentFocusedSector.lat);
    }
  }
};

window.zoomToSectorSatellite = () => {
  if (currentFocusedSector) {
    if (currentMode !== 'crt') {
      window.setMode('crt');
    }
    focusGmSector(currentFocusedSector.name, currentFocusedSector.lat, currentFocusedSector.lng);
  }
};

window.openSectorStreetView = async () => {
  if (!currentFocusedSector) return;
  if (currentMode !== 'crt') {
    window.setMode('crt');
  }
  try {
    await initGoogleMap();
    showGoogleMap();
    await window.openGmStreetViewAt?.(currentFocusedSector.lat, currentFocusedSector.lng, {
      label: `${currentFocusedSector.name} Sector · ${currentFocusedSector.district}`,
      fallbackToKct: false,
    });
  } catch (e) {
    console.warn('Sector Street View error:', e);
  }
};

window.openStreetViewQuick = async () => {
  if (currentMode === 'crt' && document.getElementById('mapWrap')?.classList.contains('street-view-active')) {
    window.exitGmStreetView?.();
    return;
  }
  if (currentMode !== 'crt') {
    window.setMode('crt');
  }
  try {
    await initGoogleMap();
    showGoogleMap();
    if (currentFocusedSector) {
      await window.openGmStreetViewAt?.(currentFocusedSector.lat, currentFocusedSector.lng, {
        label: `${currentFocusedSector.name} Sector`,
        fallbackToKct: true,
      });
    } else {
      await toggleGmStreetView();
    }
  } catch (e) {
    console.warn('Quick Street View error:', e);
  }
};

window.filterSectorList = (val) => {
  buildSectorTable(val);
};

window.resetMapZoom = () => {
  if (currentMode === 'crt' && isGmReady()) {
    resetGmView();
  } else {
    resetMapZoom();
    syncMapZoomControl();
  }
};

window.toggleSectorPanel = (opts = {}) => {
  const panel = document.getElementById('sectPanel');
  const btn = document.getElementById('sectBtn');
  const open = panel?.classList.toggle('open');
  btn?.classList.toggle('on', !!open);
  const wrap = document.getElementById('mapWrap');
  const sPan = document.getElementById('sPan');

  if (open) {
    wrap?.classList.add('sect-open');
    // When in sector tab, situation overview must be off
    if (sPan && !sPan.classList.contains('panel-closed')) {
      sPan.classList.add('panel-closed');
      sPan.dataset.closedBySector = 'true';
    }
    // Mutual exclusivity: when SECT is ON, DIST must go OFF
    const distPanel = document.getElementById('distPanel');
    const distBtn = document.getElementById('distBtn');
    if (distPanel?.classList.contains('open')) {
      distPanel.classList.remove('open');
      distBtn?.classList.remove('on');
      if (!opts.silent) broadcastChange('districtPanel', false);
    }
    // If Musanze was active or clicked, open Musanze sectors tab
    if (currentFocusedDistrict?.name?.toLowerCase() === 'musanze') {
      window.switchSectorDistrict('Musanze');
    } else {
      buildSectorTable();
    }
    initSectors(ALL_SECTORS);
  } else {
    wrap?.classList.remove('sect-open');
    window.closeSectorPopup?.();
    // Restore situation overview if it was closed by sector panel
    if (sPan && sPan.dataset.closedBySector === 'true') {
      sPan.classList.remove('panel-closed');
      delete sPan.dataset.closedBySector;
    }
  }
  if (!opts.silent) {
    broadcastChange('sectorPanel', open);
  }
};

window.histFocusArea = (id, opts = {}) => {
  currentFocusedHistArea = id;
  document.querySelectorAll('.hist-family-row').forEach(r => r.classList.remove('active'));
  document.querySelector(`.hist-family-row[data-hist-area="${id}"]`)?.classList.add('active');
  const area = histFamilies.find(x => x.id === id);
  if (area) focusDistrictAt(area.label, area.lng, area.lat, false);
  if (!opts.silent) {
    broadcastChange('histArea', id);
  }
};

window.histClearHighlight = (opts = {}) => {
  currentFocusedHistArea = null;
  clearDistrictHighlight();
  document.querySelectorAll('.hist-family-row').forEach(r => r.classList.remove('active'));
  if (!opts.silent) {
    broadcastChange('histArea', null);
  }
};

window.castToTV = () => {
  castToTV();
};

window.toggleAudio = (opts = {}) => {
  const audio = document.getElementById('bgAudio');
  const btn = document.getElementById('audioBtn');
  if (!audio) return;
  if (audio.paused) {
    audio.play().catch(() => {});
    if (btn) {
      btn.textContent = '‖ AUX';
      btn.classList.add('playing');
    }
  } else {
    audio.pause();
    if (btn) {
      btn.textContent = '▶ AUX';
      btn.classList.remove('playing');
    }
  }
  if (!opts.silent) {
    broadcastChange('audio', { playing: !audio.paused, volume: audio.volume });
  }
};

window.updateModalAux = () => {
  const audio = document.getElementById('bgAudio');
  const btn = document.getElementById('modalAuxBtn');
  if (!btn || !audio) return;
  if (audio.paused) {
    btn.textContent = '▶ AUX';
    btn.classList.remove('playing');
  } else {
    btn.textContent = '‖ AUX';
    btn.classList.add('playing');
  }
};

window.setVolume = (v, opts = {}) => {
  const audio = document.getElementById('bgAudio');
  if (audio) audio.volume = +v;
  if (!opts.silent) {
    broadcastChange('audio', { playing: !audio?.paused, volume: +v });
  }
};

window.toggleDeathCount = (opts = {}) => {
  const layer = document.querySelector('.prov-layer');
  const btn = document.getElementById('countBtn');
  if (!layer) return;
  const hidden = layer.classList.toggle('hidden');
  btn?.classList.toggle('on', !hidden);
  if (!opts.silent) {
    broadcastChange('deathCount', !hidden);
  }
};

// Re-render trail when fade timer fires from rpf.js
document.addEventListener('rpf-fade-tick', () => update(currentDay));

// ── Boot ──────────────────────────────────────────────────
init();
