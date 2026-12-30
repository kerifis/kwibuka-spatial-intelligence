/**
 * Map module: D3 Mercator projection, topology loading, base layer rendering.
 */
import * as d3 from 'd3';
import * as topojson from 'topojson-client';
import cities from '../data/cities.json';
import histFamilies from '../data/histFamilies.json';
import provinces from '../data/provinces.json';
import { provSigmoid } from './sigmoid.js';

const FALLBACK_BORDER = [
  [29.02,-1.06],[29.35,-1.06],[29.68,-1.10],[30.02,-1.07],[30.47,-1.07],
  [30.51,-1.20],[30.53,-1.40],[30.82,-1.60],[30.90,-1.80],[30.89,-2.00],
  [30.82,-2.30],[30.55,-2.40],[30.42,-2.60],[30.10,-2.65],[29.70,-2.80],
  [29.35,-2.80],[29.20,-2.70],[29.00,-2.35],[28.86,-2.25],[28.90,-2.10],
  [29.15,-1.85],[29.10,-1.55],[28.98,-1.25],[29.02,-1.06]
];

const LAKE_KIVU = [
  [29.05,-1.68],[29.15,-1.78],[29.18,-1.90],[29.12,-2.02],[29.05,-2.12],
  [28.95,-2.20],[28.88,-2.15],[28.85,-2.05],[28.90,-1.92],[28.95,-1.82],
  [29.00,-1.73],[29.05,-1.68]
];

const NEIGHBORS = ['180', '800', '834', '108']; // DRC, Uganda, Tanzania, Burundi
const GEOBOUNDARIES_API = 'https://www.geoboundaries.org/api/current/gbOpen/RWA';

export let projection, pathGen, svg;
export let gGrid, gMap, gHeat, gRpf, gMark, gLbl, gProv, gDist, gHist, gSect;
export let activeProvince = null;
export let currentZoomTransform = d3.zoomIdentity;
let zoomBehavior, zoomRoot, mapContainer;
let rwProvData = null;
let rwDistData = null;
let rwCountryData = null;
let rwAllSectData = null;
let rwCountryPromise = null;
let rwProvPromise = null;
let rwDistPromise = null;
let rwAllSectPromise = null;
let currentMaxZoom = 8; // allow deep geostation sector zoom

export function highlightProvince(name) {
  activeProvince = name;
  if (!gMap) return;
  if (!name) {
    clearProvinceHighlight();
    return;
  }
  const lower = name.toLowerCase().trim();
  gMap.selectAll('.rw-prov-poly').each(function(d) {
    const n = ((d.properties && d.properties.shapeName) || '').toLowerCase().trim();
    const match = n.includes(lower) || lower.includes(n);
    d3.select(this)
      .style('fill', match ? 'rgba(255, 184, 0, 0.38)' : 'rgba(0, 255, 136, 0.05)')
      .style('stroke', match ? 'rgba(255, 184, 0, 0.95)' : 'rgba(0, 255, 136, 0.4)')
      .style('stroke-width', match ? '2px' : '1px');
  });
}

export function clearProvinceHighlight() {
  activeProvince = null;
  if (!gMap) return;
  gMap.selectAll('.rw-prov-poly')
    .style('fill', 'rgba(0, 255, 136, 0.05)')
    .style('stroke', 'rgba(0, 255, 136, 0.4)')
    .style('stroke-width', '1px');
}

export function setZoomTransform(t) {
  if (!svg || !zoomBehavior || !t) return;
  const transform = d3.zoomIdentity.translate(t.x, t.y).scale(t.k);
  currentZoomTransform = transform;
  svg.call(zoomBehavior.transform, transform);
}
let rwandaFeature = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [FALLBACK_BORDER] },
};

function normalizeGeoBoundaryDownloadUrl(url) {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const rawIndex = parts.indexOf('raw');

    if (
      (parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com') &&
      parts[0] === 'wmgeolab' &&
      parts[1] === 'geoBoundaries' &&
      rawIndex === 2 &&
      parts.length > 3
    ) {
      const ref = parts[rawIndex + 1];
      const filePath = parts.slice(rawIndex + 2).join('/');
      return `https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/${ref}/${filePath}`;
    }
  } catch (_) {
    return url;
  }

  return url;
}

async function loadGeoBoundary(level, preferSimplified = true) {
  const meta = await d3.json(`${GEOBOUNDARIES_API}/${level}/`);
  const rawUrl = preferSimplified
    ? (meta?.simplifiedGeometryGeoJSON || meta?.gjDownloadURL)
    : (meta?.gjDownloadURL || meta?.simplifiedGeometryGeoJSON);
  const downloadUrl = normalizeGeoBoundaryDownloadUrl(rawUrl);
  const collection = downloadUrl ? await d3.json(downloadUrl) : null;
  if (!collection?.features) return collection;

  return {
    ...collection,
    features: collection.features.map(normalizeD3Winding),
  };
}

/**
 * D3's spherical path renderer expects exterior rings in the opposite direction
 * from the GeoJSON right-hand rule used by geoBoundaries. Without normalization,
 * a selected district can render as the entire globe and break fit-to-district zoom.
 */
function normalizeD3Winding(feature) {
  const geometry = feature?.geometry;
  if (!geometry || d3.geoArea(feature) <= 2 * Math.PI) return feature;

  const reverseRings = polygon => polygon.map(ring => [...ring].reverse());
  const coordinates = geometry.type === 'Polygon'
    ? reverseRings(geometry.coordinates)
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates.map(reverseRings)
      : geometry.coordinates;

  return {
    ...feature,
    geometry: { ...geometry, coordinates },
  };
}

function districtFocusTransform(bounds, padding = 80) {
  const [[x0, y0], [x1, y1]] = bounds;
  const W = mapContainer.clientWidth;
  const H = mapContainer.clientHeight;
  const availableW = Math.max(1, W - 2 * padding);
  const availableH = Math.max(1, H - 2 * padding);
  const fitScale = 0.82 * Math.min(
    availableW / Math.max(1, x1 - x0),
    availableH / Math.max(1, y1 - y0)
  );
  const k = Math.max(1, Math.min(currentMaxZoom, fitScale));

  return d3.zoomIdentity
    .translate(W / 2 - k * (x0 + x1) / 2, H / 2 - k * (y0 + y1) / 2)
    .scale(k);
}

/**
 * Check whether a longitude/latitude pair falls inside Rwanda's outline.
 * Uses the loaded Natural Earth feature when available, otherwise the local fallback border.
 */
export function isPointInRwanda(lng, lat) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  return d3.geoContains(rwandaFeature, [lng, lat]);
}

/**
 * Initialize the D3 map: projection, SVG layers, topology loading.
 * @param {HTMLElement} container - The map container element
 * @returns {Promise<void>}
 */
export async function initMap(container) {
  mapContainer = container;
  const W = container.clientWidth;
  const H = container.clientHeight;

  svg = d3.select('#mSvg')
    .attr('viewBox', `0 0 ${W} ${H}`)
    .attr('preserveAspectRatio', 'xMidYMid meet');

  const rwBounds = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [FALLBACK_BORDER] } };
  projection = d3.geoMercator();
  projection.fitExtent([[30, 30], [W - 30, H - 30]], rwBounds);

  pathGen = d3.geoPath().projection(projection);

  // SVG defs for heatmap gradients
  const defs = svg.append('defs');
  [
    { id: 'heat',  color: '#ff2244' },
    { id: 'heatG', color: '#00ff88' },
    { id: 'heatA', color: '#ffb800' },
  ].forEach(({ id, color }) => {
    const g = defs.append('radialGradient').attr('id', id);
    g.append('stop').attr('offset', '0%').attr('stop-color', color).attr('stop-opacity', 0.6);
    g.append('stop').attr('offset', '35%').attr('stop-color', color).attr('stop-opacity', 0.25);
    g.append('stop').attr('offset', '100%').attr('stop-color', color).attr('stop-opacity', 0);
  });

  // Create zoom-root group — all layers live inside so D3 zoom transforms them together
  zoomRoot = svg.append('g').attr('class', 'zoom-root');

  // Create layer groups (order = z-index)
  gGrid = zoomRoot.append('g').attr('class', 'grid-layer');
  gMap  = zoomRoot.append('g').attr('class', 'map-layer');
  gHeat = zoomRoot.append('g').attr('class', 'heat-layer');
  gDist = zoomRoot.append('g').attr('class', 'dist-layer');
  gSect = zoomRoot.append('g').attr('class', 'sector-layer');
  gHist = zoomRoot.append('g').attr('class', 'hist-family-layer');
  gRpf  = zoomRoot.append('g').attr('class', 'rpf-layer');
  gProv = zoomRoot.append('g').attr('class', 'prov-layer');
  gMark = zoomRoot.append('g').attr('class', 'marker-layer');
  gLbl  = zoomRoot.append('g').attr('class', 'label-layer');

  // D3 zoom behavior — smooth continuous zoom (matches Kigali masterplan style)
  zoomBehavior = d3.zoom()
    .scaleExtent([1, currentMaxZoom])
    .wheelDelta(event => -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002))
    .on('zoom', event => {
      currentZoomTransform = event.transform;
      zoomRoot.attr('transform', event.transform);
      const slider = document.getElementById('zoomSlider');
      if (slider) slider.value = event.transform.k;
      const val = document.getElementById('zoomVal');
      if (val) val.textContent = event.transform.k.toFixed(1) + 'x';
      updateSectorGeostationZoom(event.transform.k);
      if (event.sourceEvent) {
        window.__onManualZoomPan?.({ k: event.transform.k, x: event.transform.x, y: event.transform.y });
      }
    });

  svg.call(zoomBehavior);

  // Grid lines
  for (let la = -3; la <= -1; la += 0.25) {
    const a = projection([28, la]), b = projection([31.5, la]);
    if (a && b) gGrid.append('line')
      .attr('x1', a[0]).attr('y1', a[1]).attr('x2', b[0]).attr('y2', b[1])
      .attr('class', 'grid-ln');
  }
  for (let lo = 28.5; lo <= 31; lo += 0.25) {
    const a = projection([lo, -0.8]), b = projection([lo, -3]);
    if (a && b) gGrid.append('line')
      .attr('x1', a[0]).attr('y1', a[1]).attr('x2', b[0]).attr('y2', b[1])
      .attr('class', 'grid-ln');
  }

  // Load world topology and render
  let rwandaLoaded = false;
  try {
    const world = await d3.json(
      'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json'
    );
    if (world?.objects?.countries) {
      const countries = topojson.feature(world, world.objects.countries);

      // Neighbor countries (faded)
      gMap.selectAll('.neighbor')
        .data(countries.features.filter(f => NEIGHBORS.includes(f.id)))
        .enter().append('path')
        .attr('d', pathGen).attr('class', 'c-fill c-bdr');

      // Rwanda border outline only
      const rw = countries.features.find(f => f.id === '646');
      if (rw) {
        rwandaFeature = rw;
        gMap.append('path').datum(rw).attr('d', pathGen).attr('class', 'rw-fill');
        rwandaLoaded = true;
      }
    }
  } catch (e) {
    console.warn('Topology fetch failed, using fallback', e);
  }

  // Fallback if topology didn't load
  if (!rwandaLoaded) {
    const geo = {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [FALLBACK_BORDER] },
    };
    gMap.append('path').datum(geo).attr('d', pathGen).attr('class', 'rw-fill');
  }

  // Load interactive ADM1 provinces (geoBoundaries)
  try {
    rwProvData = await getProvinceGeoJson();
    if (rwProvData?.features?.length) {
      gMap.selectAll('.rw-prov-poly')
        .data(rwProvData.features)
        .enter().append('path')
        .attr('class', 'rw-prov-poly')
        .attr('d', pathGen)
        .style('fill', 'rgba(0, 255, 136, 0.05)')
        .style('stroke', 'rgba(0, 255, 136, 0.4)')
        .style('stroke-width', '1px')
        .style('cursor', 'pointer')
        .on('mouseover', function() {
          d3.select(this).style('fill', 'rgba(255, 184, 0, 0.3)');
        })
        .on('mouseout', function() {
          d3.select(this).style('fill', 'rgba(0, 255, 136, 0.05)');
        })
        .on('click', function(e, d) {
          let name = (d.properties && d.properties.shapeName) || '';
          if(name.toLowerCase().includes('kigali')) name = 'Kigali';
          else if(name.toLowerCase().includes('east')) name = 'Eastern';
          else if(name.toLowerCase().includes('north')) name = 'Northern';
          else if(name.toLowerCase().includes('west')) name = 'Western';
          else if(name.toLowerCase().includes('south')) name = 'Southern';

          if (window.selectProvince) {
            window.selectProvince(name, e);
          } else {
            const count = document.querySelector(`[data-prov="${name}"] .pov-count`)?.textContent || '0';
            const ttip = d3.select('#ttip');
            ttip.html(`<div style="padding:4px"><div style="font-size:11px;font-weight:600;color:var(--amb)">${name.toUpperCase()} PROVINCE</div><div style="margin-top:4px;color:var(--tx0)"><span style="color:var(--red)">${count}</span> LIVES LOST</div></div>`)
              .style('left', (e.clientX + 15) + 'px')
              .style('top', (e.clientY + 15) + 'px')
              .style('opacity', 1).classed('vis', true);

            setTimeout(() => ttip.style('opacity', 0).classed('vis', false), 3500);
          }
        });
    }
  } catch(e) {
    console.warn('Failed to load interactive ADM1 provinces', e);
  }

  // Lake Kivu
  gMap.append('path')
    .datum({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [LAKE_KIVU] } })
    .attr('d', pathGen).attr('class', 'lake');

  // Province overlay cards permanently removed per user request (clean ArcGIS style)

  // City markers (wrapped in geostationary groups so labels stay screen-fixed on zoom)
  cities.forEach(c => {
    const p = projection([c.lng, c.lat]);
    if (!p) return;
    const k = currentZoomTransform?.k || 1;
    const cg = gLbl.append('g')
      .datum({ ...c, __pt: p })
      .attr('class', 'city-marker-group')
      .attr('transform', `translate(${p[0]},${p[1]}) scale(${1 / k})`);
    cg.append('circle')
      .attr('cx', 0).attr('cy', 0)
      .attr('r', c.major ? 2.5 : 1.5)
      .attr('class', 'city-dot');
    cg.append('text')
      .attr('x', 5).attr('y', 3)
      .text(c.n).attr('class', 'city-lbl')
      .style('font-size', c.major ? '9px' : '7px');
  });

  renderHistFamilyLabels();
}

function renderHistFamilyLabels() {
  gHist.selectAll('*').remove();
  const k = currentZoomTransform?.k || 1;
  histFamilies.forEach(area => {
    const pt = projection([area.lng, area.lat]);
    if (!pt) return;
    const group = gHist.append('g')
      .datum({ ...area, __pt: pt })
      .attr('class', 'hist-family-label')
      .attr('data-hist-area', area.id)
      .attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`)
      .on('click', () => window.histFocusArea?.(area.id));

    group.append('circle').attr('r', 4).attr('class', 'hist-family-dot');
    group.append('text')
      .attr('x', 8).attr('y', -5)
      .attr('class', 'hist-family-name')
      .text(area.label.toUpperCase());
    group.append('text')
      .attr('x', 8).attr('y', 7)
      .attr('class', 'hist-family-count')
      .text(`${area.families.toLocaleString()} FAMILIES`);
  });
}

/**
 * Update province casualty counters on the map.
 * @param {number} day
 */
export function renderProvLabels(day) {
  Object.entries(provinces).forEach(([name, p]) => {
    const count = Math.round(provSigmoid(day, p.onset, p.share));
    gProv.select(`[data-prov="${name}"] .pov-count`)
      .text(count > 0 ? count.toLocaleString() : '0');
  });
}

/**
 * Programmatically zoom to a scale level, centered on the map.
 * @param {number} scale - Target scale (1–8)
 */
export function setMapZoom(scale) {
  const k = Math.max(1, Math.min(currentMaxZoom, +scale));
  const W = mapContainer.clientWidth;
  const H = mapContainer.clientHeight;
  svg.transition().duration(220).call(
    zoomBehavior.transform,
    d3.zoomIdentity.translate(W / 2 * (1 - k), H / 2 * (1 - k)).scale(k)
  );
}

/**
 * Update the maximum zoom level dynamically (e.g., expand when Kigali is active).
 * @param {number} max - New max zoom scale
 */
export function setZoomExtent(max) {
  currentMaxZoom = Math.max(8, +max);
  if (zoomBehavior) zoomBehavior.scaleExtent([1, currentMaxZoom]);
}

export function syncMapZoomControl(maxZoom) {
  const slider = document.getElementById('zoomSlider');
  const val = document.getElementById('zoomVal');
  const max = maxZoom ?? currentMaxZoom;
  if (slider) {
    slider.min = '1';
    slider.max = String(max);
    slider.step = max > 2 ? '0.1' : '0.05';
    slider.value = currentZoomTransform.k;
  }
  if (val) val.textContent = currentZoomTransform.k.toFixed(1) + 'x';
  document.getElementById('mapWrap')?.classList.remove('crt-zoom');
}

/**
 * Handle window resize: update projection and re-render paths.
 */
export function handleResize(container) {
  const W = container.clientWidth;
  const H = container.clientHeight;
  svg.attr('viewBox', `0 0 ${W} ${H}`);
  const rwBounds = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [FALLBACK_BORDER] } };
  projection.fitExtent([[30, 30], [W - 30, H - 30]], rwBounds);
  // Reset zoom on resize to avoid stale transform on re-projected coords
  if (zoomBehavior) {
    currentZoomTransform = d3.zoomIdentity;
    svg.call(zoomBehavior.transform, d3.zoomIdentity);
  }

  gMap.selectAll('.rw-prov-poly').attr('d', pathGen);
  gMap.selectAll('path').attr('d', pathGen);
  gDist.selectAll('.rw-dist-poly').attr('d', pathGen);

  // Redraw sector and district boundary paths with updated projection
  gSect.selectAll('.rw-sect-poly').attr('d', pathGen);
  gSect.selectAll('.kigali-dist-outline').attr('d', pathGen);

  // Recompute centroids for district label groups and update transforms
  gSect.selectAll('.kigali-dist-label-group').each(function() {
    const el = d3.select(this);
    const d = el.datum();
    if (!d) return;
    const c = pathGen.centroid(d);
    el.datum({ ...d, __c: c });
    const k = currentZoomTransform?.k || 1;
    if (c && !isNaN(c[0]) && !isNaN(c[1])) {
      el.attr('transform', `translate(${c[0]},${c[1]}) scale(${1 / k})`);
    }
  });

  // Recompute centroids for sector marker groups and update transforms
  gSect.selectAll('.sect-marker-group').each(function() {
    const el = d3.select(this);
    const d = el.datum();
    if (!d) return;
    let pt = null;
    if (rwSectData?.features) {
      const lower = d.name?.toLowerCase().trim();
      const feat = lower && rwSectData.features.find(
        f => (f.properties?.shapeName || '').toLowerCase().trim() === lower
      );
      if (feat) {
        const c = pathGen.centroid(feat);
        if (c && !isNaN(c[0]) && !isNaN(c[1])) pt = c;
      }
    }
    if (!pt && d.lng != null && d.lat != null) pt = projection([d.lng, d.lat]);
    if (pt) {
      el.datum({ ...d, __pt: pt });
      const k = currentZoomTransform?.k || 1;
      el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
    }
  });

  // Reposition province cards
  Object.entries(provinces).forEach(([name, p]) => {
    const pt = projection([p.center[1], p.center[0]]);
    if (pt) gProv.select(`[data-prov="${name}"]`).attr('transform', `translate(${pt[0]},${pt[1]})`);
  });

  // Reposition grid lines
  gGrid.selectAll('*').remove();
  for (let la = -3; la <= -1; la += 0.25) {
    const a = projection([28, la]), b = projection([31.5, la]);
    if (a && b) gGrid.append('line').attr('x1', a[0]).attr('y1', a[1]).attr('x2', b[0]).attr('y2', b[1]).attr('class', 'grid-ln');
  }
  for (let lo = 28.5; lo <= 31; lo += 0.25) {
    const a = projection([lo, -0.8]), b = projection([lo, -3]);
    if (a && b) gGrid.append('line').attr('x1', a[0]).attr('y1', a[1]).attr('x2', b[0]).attr('y2', b[1]).attr('class', 'grid-ln');
  }

  // Reposition cities
  const k = currentZoomTransform?.k || 1;
  gLbl.selectAll('.city-marker-group').each(function(d) {
    if (!d) return;
    const p = projection([d.lng, d.lat]);
    if (!p) return;
    d3.select(this)
      .datum({ ...d, __pt: p })
      .attr('transform', `translate(${p[0]},${p[1]}) scale(${1 / k})`);
  });

  renderHistFamilyLabels();
}

/**
 * Load ADM2 district boundaries from geoBoundaries and render invisible polygons.
 * Called after initMap() during app init.
 */
export async function initDistricts() {
  try {
    rwDistData = await getDistrictGeoJson();
    if (rwDistData?.features?.length) {
      gDist.selectAll('.rw-dist-poly')
        .data(rwDistData.features)
        .enter().append('path')
        .attr('class', 'rw-dist-poly')
        .attr('d', pathGen)
        .attr('data-name', d => (d.properties.shapeName || '').toLowerCase());
    }
  } catch (e) {
    console.warn('ADM2 district layer unavailable', e);
  }
}

export async function getRwandaGeoJson() {
  if (rwCountryData?.features?.length) return rwCountryData;
  if (!rwCountryPromise) {
    rwCountryPromise = loadGeoBoundary('ADM0', true)
      .then(data => {
        if (data?.features?.length) {
          rwCountryData = data;
          return rwCountryData;
        }
        return { type: 'FeatureCollection', features: [rwandaFeature] };
      })
      .catch(() => ({ type: 'FeatureCollection', features: [rwandaFeature] }));
  }
  return rwCountryPromise;
}

export async function getProvinceGeoJson() {
  if (rwProvData?.features?.length) return rwProvData;
  if (!rwProvPromise) {
    rwProvPromise = loadGeoBoundary('ADM1', true)
      .then(data => {
        if (data?.features?.length) rwProvData = data;
        return rwProvData;
      })
      .finally(() => { rwProvPromise = null; });
  }
  return rwProvPromise;
}

export async function getDistrictGeoJson() {
  if (rwDistData?.features?.length) return rwDistData;
  if (!rwDistPromise) {
    rwDistPromise = loadGeoBoundary('ADM2', true)
      .then(data => {
        if (data?.features?.length) rwDistData = data;
        return rwDistData;
      })
      .finally(() => { rwDistPromise = null; });
  }
  return rwDistPromise;
}

export async function getAllSectorGeoJson() {
  if (rwAllSectData?.features?.length) return rwAllSectData;
  if (!rwAllSectPromise) {
    rwAllSectPromise = loadGeoBoundary('ADM3', true)
      .then(data => {
        if (data?.features?.length) {
          rwAllSectData = data;
          return rwAllSectData;
        }
        return getSectorGeoJson();
      })
      .catch(() => getSectorGeoJson())
      .finally(() => { rwAllSectPromise = null; });
  }
  return rwAllSectPromise;
}

/**
 * Highlight the named district polygon and zoom the map to it.
 * Returns true if a match was found in the loaded ADM2 data.
 * @param {string} name - District name (fuzzy-matched)
 */
export function highlightDistrict(name) {
  gDist.selectAll('.rw-dist-poly').classed('dist-highlighted', false);
  if (!rwDistData) return false;

  const lower = name.toLowerCase().trim();
  let found = null;

  gDist.selectAll('.rw-dist-poly').each(function(d) {
    if (found) return;
    const n = (d.properties.shapeName || '').toLowerCase().trim();
    if (n === lower || n.includes(lower) || lower.includes(n)) {
      d3.select(this).classed('dist-highlighted', true);
      found = d;
    }
  });

  if (found) {
    svg.transition().duration(650).call(
      zoomBehavior.transform,
      districtFocusTransform(pathGen.bounds(found), 90)
    );
    return true;
  }
  return false;
}

/** Remove any district highlight and heat circles. */
export function clearDistrictHighlight() {
  if (!gDist) return;
  gDist.selectAll('.rw-dist-poly').classed('dist-highlighted', false);
  gDist.selectAll('.dist-heat-wrapper, .dist-heat-circle').remove();
}

let mapMassGraveVisible = false;

/** Synchronize mass grave layer visibility with map heat/focus indicators */
export function syncMassGraveVisibility(show) {
  mapMassGraveVisible = !!show;
  if (!show) {
    if (gDist) gDist.selectAll('.dist-heat-wrapper, .dist-heat-circle').remove();
    if (gHeat) gHeat.selectAll('*').remove();
  }
}

/**
 * Render Kigali sector marker pins and labels in geostationary mode (screen-fixed size).
 * Labels are centered at the geographic polygon centroid of each sector.
 * @param {Array} sectors - Array of { name, district, lat, lng }
 */
export function renderSectorMarkers(sectors) {
  if (!gSect || !sectors) return;
  gSect.selectAll('.sect-marker-group').remove();

  const currentK = currentZoomTransform?.k || 1;

  const groups = gSect.selectAll('.sect-marker-group')
    .data(sectors, d => d.name)
    .enter().append('g')
    .attr('class', 'sect-marker-group')
    .attr('data-sector', d => d.name)
    .each(function(d) {
      let pt = null;
      if (rwSectData?.features) {
        const lower = d.name.toLowerCase().trim();
        const feat = rwSectData.features.find(f => (f.properties?.shapeName || '').toLowerCase().trim() === lower);
        if (feat) {
          const c = pathGen.centroid(feat);
          if (c && !isNaN(c[0]) && !isNaN(c[1])) pt = c;
        }
      }
      if (!pt) pt = projection([d.lng, d.lat]);
      d3.select(this).datum({ ...d, __pt: pt });
    })
    .attr('transform', function() {
      const pt = d3.select(this).datum().__pt;
      return pt ? `translate(${pt[0]},${pt[1]}) scale(${1 / currentK})` : '';
    })
    .style('cursor', 'pointer')
    .on('mouseenter', function(event, d) {
      d3.select(this).classed('hovered', true);
      const lower = d.name.toLowerCase();
      gSect.selectAll(`.rw-sect-poly[data-name="${lower}"]`).classed('sect-hover', true);
    })
    .on('mouseleave', function(event, d) {
      d3.select(this).classed('hovered', false);
      const lower = d.name.toLowerCase();
      gSect.selectAll(`.rw-sect-poly[data-name="${lower}"]`).classed('sect-hover', false);
    })
    .on('click', (event, d) => {
      if (window.focusSector) window.focusSector(d.name);
    });

  // Crisp geostationary label centered directly at polygon centroid (no pin dot clutter)
  groups.append('text')
    .attr('x', 0)
    .attr('y', 0)
    .attr('class', 'sect-marker-label')
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'central')
    .text(d => d.name);

  updateSectorGeostationZoom(currentK);
}

/**
 * Synchronize sector boundaries and labels during zoom in geostation mode.
 * - Sector geographic limits (boundaries) scale realistically without distortion.
 * - Sector names and district labels are counter-scaled by 1/k so their screen size stays constant.
 * - Red district boundaries and red district labels demarcate Gasabo, Kicukiro, and Nyarugenge.
 * @param {number} k - Current zoom scale
 */
export function updateSectorGeostationZoom(k) {
  if (!gSect) return;

  // 1. Realistic Sector Geographic Limits (Borders)
  // Smoothly fade in boundaries as user zooms into Kigali (k >= 1.2)
  const sectOpacity = k < 1.2 ? 0 : Math.min(1, (k - 1.2) / 0.4);
  gSect.selectAll('.rw-sect-poly')
    .style('opacity', sectOpacity)
    .style('pointer-events', sectOpacity > 0.3 ? 'auto' : 'none');

  // 2. Kigali District Red Outlines (Gasabo, Kicukiro, Nyarugenge)
  const distOpacity = k < 1.15 ? 0 : Math.min(1, (k - 1.15) / 0.35);
  gSect.selectAll('.kigali-dist-outline')
    .style('opacity', distOpacity);

  // 3. Geostationary Red District Labels (Gasabo, Kicukiro, Nyarugenge)
  gSect.selectAll('.kigali-dist-label-group').each(function() {
    const el = d3.select(this);
    const d = el.datum();
    const c = d?.__c;
    if (c) {
      el.attr('transform', `translate(${c[0]},${c[1]}) scale(${1 / k})`);
    }
    const showDistLbl = k >= 1.2 && k <= 4.2;
    el.style('opacity', showDistLbl ? 0.95 : (k > 4.2 ? 0.4 : 0));
  });

  // 4. Geostationary Sector Labels (Clean Screen-Fixed Centroid Names)
  // Scale each group by 1 / k so font size stays constant on screen (never grow!)
  gSect.selectAll('.sect-marker-group').each(function() {
    const el = d3.select(this);
    const d = el.datum();
    const pt = d?.__pt || (d ? projection([d.lng, d.lat]) : null);
    if (pt) {
      el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
    }
    // Only show sector names when zooming into Kigali (k >= 1.5) to prevent text clutter at overview
    const showLabels = k >= 1.5;
    el.style('opacity', showLabels ? 1 : 0)
      .style('pointer-events', showLabels ? 'auto' : 'none');
  });

  // 4b. Keep larger city & HIST area labels screen-fixed (never scale up on zoom)
  if (gLbl) {
    gLbl.selectAll('.city-marker-group').each(function() {
      const el = d3.select(this);
      const pt = el.datum()?.__pt;
      if (pt) el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
    });
  }
  if (gHist) {
    gHist.selectAll('.hist-family-label').each(function() {
      const el = d3.select(this);
      const pt = el.datum()?.__pt;
      if (pt) el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
    });
  }

  // 5. Geostationary Sector & District Heat Indicators (Screen-fixed scale, stays compact on zoom)
  gSect.selectAll('.sect-heat-wrapper').each(function() {
    const el = d3.select(this);
    const pt = el.datum();
    if (pt) el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
  });

  gDist.selectAll('.dist-heat-wrapper').each(function() {
    const el = d3.select(this);
    const pt = el.datum();
    if (pt) el.attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);
  });

  // Keep pulse indicators crisp with non-scaling stroke
  gSect.selectAll('.sect-heat-circle')
    .style('vector-effect', 'non-scaling-stroke');
  gDist.selectAll('.dist-heat-circle')
    .style('vector-effect', 'non-scaling-stroke');
}

/**
 * Highlight a Kigali sector polygon (ADM3) by name and zoom to it.
 * Works like focusDistrictAt() with ArcGIS-style smooth easing and dual sonar indicators.
 * @param {string} name - Sector name (fuzzy-matched against ADM3 shapeName)
 * @param {number} lng
 * @param {number} lat
 */
export function highlightSector(name, lng, lat) {
  if (!gSect) return;
  gSect.selectAll('.rw-sect-poly').classed('sect-highlighted', false);
  gSect.selectAll('.sect-heat-wrapper, .sect-heat-circle').remove();
  gSect.selectAll('.sect-marker-group').classed('active', false);
  gSect.selectAll(`.sect-marker-group[data-sector="${name}"]`).classed('active', true);

  const pt = projection([lng, lat]);

  // Dual sonar pulse indicator matching Kigali masterplan spatial radar style (smaller, crisp, geostationary)
  if (pt) {
    const k = currentZoomTransform?.k || 1;
    const wrapper = gSect.append('g')
      .datum(pt)
      .attr('class', 'sect-heat-wrapper')
      .attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);

    const ring1 = wrapper.append('circle')
      .attr('class', 'sect-heat-circle')
      .attr('cx', 0).attr('cy', 0).attr('r', 2.5)
      .style('fill', 'none').style('stroke', '#ffb800').style('stroke-width', '1.2px')
      .style('vector-effect', 'non-scaling-stroke')
      .style('pointer-events', 'none');
    ring1.append('animate').attr('attributeName', 'r').attr('from', 2.5).attr('to', 9)
      .attr('dur', '1.6s').attr('repeatCount', 'indefinite');
    ring1.append('animate').attr('attributeName', 'opacity').attr('from', 1).attr('to', 0)
      .attr('dur', '1.6s').attr('repeatCount', 'indefinite');

    const ring2 = wrapper.append('circle')
      .attr('class', 'sect-heat-circle')
      .attr('cx', 0).attr('cy', 0).attr('r', 4.5)
      .style('fill', 'none').style('stroke', 'rgba(255, 184, 0, 0.45)').style('stroke-width', '0.8px')
      .style('vector-effect', 'non-scaling-stroke')
      .style('pointer-events', 'none');
    ring2.append('animate').attr('attributeName', 'r').attr('from', 4.5).attr('to', 15)
      .attr('dur', '1.6s').attr('repeatCount', 'indefinite');
    ring2.append('animate').attr('attributeName', 'opacity').attr('from', 0.6).attr('to', 0)
      .attr('dur', '1.6s').attr('repeatCount', 'indefinite');

    wrapper.append('circle')
      .attr('class', 'sect-heat-circle')
      .attr('cx', 0).attr('cy', 0).attr('r', 2)
      .style('fill', '#ffb800').style('stroke', '#ffffff').style('stroke-width', '0.8px')
      .style('vector-effect', 'non-scaling-stroke')
      .style('pointer-events', 'none');
  }

  // Try ADM3 polygon highlight
  let polygonBounds = null;
  if (gSect.selectAll('.rw-sect-poly').size() > 0) {
    const lower = name.toLowerCase().trim();
    gSect.selectAll('.rw-sect-poly').each(function(d) {
      if (polygonBounds) return;
      const n = (d.properties?.shapeName || '').toLowerCase().trim();
      if (n === lower || n.includes(lower) || lower.includes(n)) {
        d3.select(this).classed('sect-highlighted', true);
        polygonBounds = pathGen.bounds(d);
      }
    });
  }

  // Smooth continuous zoom (ArcGIS WebAppViewer style)
  const W = mapContainer.clientWidth;
  const H = mapContainer.clientHeight;
  if (polygonBounds) {
    svg.transition().duration(750).ease(d3.easeCubicOut).call(
      zoomBehavior.transform,
      districtFocusTransform(polygonBounds, 80)
    );
  } else if (pt) {
    const k = Math.min(currentMaxZoom, 5.0);
    svg.transition().duration(750).ease(d3.easeCubicOut).call(
      zoomBehavior.transform,
      d3.zoomIdentity.translate(W / 2 - k * pt[0], H / 2 - k * pt[1]).scale(k)
    );
  }
}

/** Remove any sector highlight. */
export function clearSectorHighlight() {
  if (!gSect) return;
  gSect.selectAll('.rw-sect-poly').classed('sect-highlighted', false);
  gSect.selectAll('.sect-heat-wrapper, .sect-heat-circle').remove();
  gSect.selectAll('.sect-marker-group').classed('active', false);
}

/**
 * Reset map zoom smoothly back to default scale (1.0x).
 */
export function resetMapZoom() {
  if (!zoomBehavior) return;
  svg.transition().duration(650).ease(d3.easeCubicOut).call(
    zoomBehavior.transform,
    d3.zoomIdentity
  );
}

let rwSectData = null;

/**
 * Load Kigali & Musanze ADM3 sector boundaries and cache them for MapLibre/D3 and Google Maps.
 */
export async function getSectorGeoJson() {
  if (rwSectData?.features?.length) return rwSectData;
  try {
    const [kigaliMod, musanzeMod] = await Promise.all([
      import('../data/kigaliSectors.json'),
      import('../data/musanzeSectors.json'),
    ]);
    const kigaliSectorsJson = kigaliMod.default || kigaliMod;
    const musanzeSectorsJson = musanzeMod.default || musanzeMod;
    const kigaliFeats = (kigaliSectorsJson?.features || []).map(normalizeD3Winding);
    const musanzeFeats = (musanzeSectorsJson?.features || []).map(normalizeD3Winding);
    rwSectData = {
      type: 'FeatureCollection',
      features: [...kigaliFeats, ...musanzeFeats]
    };
    return rwSectData;
  } catch (e) {
    console.warn('Local sector GeoJSON error, trying remote', e);
    try {
      const data = await loadGeoBoundary('ADM3');
      if (!data?.features) return null;
      rwSectData = data;
      return rwSectData;
    } catch (err) {
      console.warn('ADM3 sector layer unavailable', err);
      return null;
    }
  }
}

/**
 * Initialize Kigali and Musanze sector polygon layers (ADM3), district boundaries, and marker labels.
 * @param {Array} [sectors] - Optional sector list to render fallback markers immediately
 */
export async function initSectors(sectors) {
  if (!gSect) return;

  // 1. Render Sector Boundaries (ADM3 for Kigali & Musanze)
  if (gSect.selectAll('.rw-sect-poly').size() === 0) {
    try {
      const data = await getSectorGeoJson();
      if (data?.features?.length) {
        gSect.selectAll('.rw-sect-poly')
          .data(data.features)
          .enter().append('path')
          .attr('class', 'rw-sect-poly')
          .attr('d', pathGen)
          .attr('data-name', d => (d.properties?.shapeName || '').toLowerCase())
          .attr('data-district', d => (d.properties?.district || '').toLowerCase())
          .attr('vector-effect', 'non-scaling-stroke')
          .style('cursor', 'pointer')
          .on('click', (event, d) => {
            const name = d.properties?.shapeName || '';
            if (window.focusSector) window.focusSector(name);
          })
          .on('mouseenter', function(event, d) {
            d3.select(this).classed('sect-hover', true);
            const name = d.properties?.shapeName;
            if (name) gSect.selectAll(`.sect-marker-group[data-sector="${name}"]`).classed('hovered', true);
          })
          .on('mouseleave', function(event, d) {
            d3.select(this).classed('sect-hover', false);
            const name = d.properties?.shapeName;
            if (name) gSect.selectAll(`.sect-marker-group[data-sector="${name}"]`).classed('hovered', false);
          });
      }
    } catch (e) {
      console.warn('ADM3 sector layer render error', e);
    }
  }

  // 2. Render District Red Boundary Outlines (Gasabo, Kicukiro, Nyarugenge, Musanze)
  if (gSect.selectAll('.kigali-dist-outline').size() === 0) {
    try {
      const [kigDistMod, musDistMod] = await Promise.all([
        import('../data/kigaliDistricts.json'),
        import('../data/musanzeDistrict.json'),
      ]);
      const kigaliDistrictsJson = kigDistMod.default || kigDistMod;
      const musanzeDistrictJson = musDistMod.default || musDistMod;
      const allDists = [
        ...(kigaliDistrictsJson?.features || []),
        ...(musanzeDistrictJson?.features || [])
      ].map(normalizeD3Winding);

      gSect.selectAll('.kigali-dist-outline')
        .data(allDists)
        .enter().append('path')
        .attr('class', 'kigali-dist-outline')
        .attr('d', pathGen)
        .attr('data-district', d => (d.properties?.shapeName || '').toLowerCase());

      const distGroups = gSect.selectAll('.kigali-dist-label-group')
        .data(allDists)
        .enter().append('g')
        .attr('class', 'kigali-dist-label-group')
        .attr('data-district', d => (d.properties?.shapeName || '').toLowerCase())
        .each(function(d) {
          const c = pathGen.centroid(d);
          d3.select(this).datum({ ...d, __c: c });
        })
        .attr('transform', function() {
          const c = d3.select(this).datum().__c;
          const k = currentZoomTransform?.k || 1;
          return c ? `translate(${c[0]},${c[1]}) scale(${1 / k})` : '';
        });

      distGroups.append('text')
        .attr('class', 'kigali-dist-label')
        .attr('text-anchor', 'middle')
        .attr('dominant-baseline', 'central')
        .text(d => d.properties?.shapeName || '');
    } catch (e) {
      console.warn('District outline layer error', e);
    }
  }

  // 3. Render Geostationary Sector Name Labels
  if (sectors && gSect.selectAll('.sect-marker-group').size() === 0) {
    renderSectorMarkers(sectors);
  }

  updateSectorGeostationZoom(currentZoomTransform?.k || 1);
}

/**
 * Zoom the map to a geographic point at scale k.
 * @param {number} lng
 * @param {number} lat
 * @param {number} k - zoom scale (default 3.5)
 */
export function zoomToPoint(lng, lat, k = 1.5) {
  const pt = projection([lng, lat]);
  if (!pt) return;
  const W = mapContainer.clientWidth;
  const H = mapContainer.clientHeight;
  svg.transition().duration(650).call(
    zoomBehavior.transform,
    d3.zoomIdentity.translate(W / 2 - k * pt[0], H / 2 - k * pt[1]).scale(k)
  );
}

/**
 * Focus a district: always draws a red heatmap indicator at (lng, lat),
 * additionally highlights the ADM2 polygon when available, and optionally zooms in.
 * Works even before geoBoundaries has loaded.
 * @param {string}  name     - district name for polygon fuzzy-match
 * @param {number}  lng
 * @param {number}  lat
 * @param {boolean} zoom     - whether to pan/zoom the map (default true; pass false for HIST mode)
 */
export function focusDistrictAt(name, lng, lat, zoom = true) {
  // ── Clear previous state ──────────────────────────────
  gDist.selectAll('.rw-dist-poly').classed('dist-highlighted', false);
  gDist.selectAll('.dist-heat-wrapper, .dist-heat-circle').remove();

  const pt = projection([lng, lat]);

  // ── Draw red heat indicator at centre ONLY when MASS GRAVE is on ──────────
  if (pt && mapMassGraveVisible) {
    const k = currentZoomTransform?.k || 1;
    const wrapper = gDist.append('g')
      .datum(pt)
      .attr('class', 'dist-heat-wrapper')
      .attr('transform', `translate(${pt[0]},${pt[1]}) scale(${1 / k})`);

    // Outer expanding sonar ring (SVG SMIL animation) - smaller & crisp
    const ring = wrapper.append('circle')
      .attr('class', 'dist-heat-circle')
      .attr('cx', 0).attr('cy', 0)
      .attr('r', 3)
      .style('fill', 'none')
      .style('stroke', '#ff2244')
      .style('stroke-width', '1.2px')
      .style('vector-effect', 'non-scaling-stroke')
      .style('pointer-events', 'none');
    ring.append('animate')
      .attr('attributeName', 'r')
      .attr('from', 3).attr('to', 11)
      .attr('dur', '1.8s').attr('repeatCount', 'indefinite');
    ring.append('animate')
      .attr('attributeName', 'opacity')
      .attr('from', 0.85).attr('to', 0)
      .attr('dur', '1.8s').attr('repeatCount', 'indefinite');

    // Radial gradient glow using existing #heat defs - much smaller
    wrapper.append('circle')
      .attr('class', 'dist-heat-circle')
      .attr('cx', 0).attr('cy', 0)
      .attr('r', 5.5)
      .style('fill', 'url(#heat)')
      .style('pointer-events', 'none');

    // Solid centre dot - smaller
    wrapper.append('circle')
      .attr('class', 'dist-heat-circle dist-heat-dot')
      .attr('cx', 0).attr('cy', 0)
      .attr('r', 2)
      .style('fill', '#ff2244')
      .style('stroke', 'rgba(255,255,255,0.85)')
      .style('stroke-width', '0.8px')
      .style('pointer-events', 'none');
  }

  // ── Try ADM2 polygon highlight ────────────────────────
  let polygonBounds = null;
  if (rwDistData) {
    const lower = name.toLowerCase().trim();
    gDist.selectAll('.rw-dist-poly').each(function(d) {
      if (polygonBounds) return;
      const n = (d.properties.shapeName || '').toLowerCase().trim();
      if (n === lower || n.includes(lower) || lower.includes(n)) {
        d3.select(this).classed('dist-highlighted', true);
        polygonBounds = pathGen.bounds(d);
      }
    });
  }

  // ── Zoom (skipped in HIST mode) ───────────────────────
  if (zoom) {
    const W = mapContainer.clientWidth;
    const H = mapContainer.clientHeight;

    if (polygonBounds) {
      svg.transition().duration(700).call(
        zoomBehavior.transform,
        districtFocusTransform(polygonBounds)
      );
    } else if (pt) {
      const k = 1.5;
      svg.transition().duration(700).call(
        zoomBehavior.transform,
        d3.zoomIdentity.translate(W / 2 - k * pt[0], H / 2 - k * pt[1]).scale(k)
      );
    }
  }
}
