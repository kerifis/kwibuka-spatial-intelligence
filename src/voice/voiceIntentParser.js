/**
 * Natural-language voice intent parser for Kwibuka Spatial Intelligence.
 * Maps spoken English / French / Kinyarwanda-place-name commands into
 * Kwibuka action runner calls — with first-class coverage for searching
 * every area, sector, district, building, landmark, and business in
 * Kigali and across Rwanda.
 */

const RWANDA_DISTRICTS_SET = new Set([
  'gasabo', 'kicukiro', 'nyarugenge',
  'bugesera', 'gatsibo', 'kayonza', 'kirehe', 'ngoma', 'nyagatare', 'rwamagana',
  'burera', 'gakenke', 'gicumbi', 'musanze', 'rulindo',
  'gisagara', 'huye', 'kamonyi', 'muhanga', 'nyamagabe', 'nyanza', 'nyaruguru', 'ruhango',
  'karongi', 'ngororero', 'nyabihu', 'nyamasheke', 'rubavu', 'rutsiro', 'rusizi',
]);

const KNOWN_SECTORS_SET = new Set([
  // Kigali 35 sectors
  'bumbogo', 'gatsata', 'gikomero', 'gisozi', 'jabana', 'jali', 'kacyiru',
  'kimihurura', 'kimironko', 'kinyinya', 'ndera', 'nduba', 'remera', 'rusororo', 'rutunga',
  'gahanga', 'gatenga', 'gikondo', 'kagarama', 'kanombe', 'kicukiro', 'kigarama', 'masaka', 'niboye', 'nyarugunga',
  'gitega', 'kanyinya', 'kimisagara', 'mageragere', 'muhima', 'nyakabanda', 'nyamirambo', 'nyarugenge', 'rwezamenyo',
  // Musanze 15 sectors
  'busogo', 'cyuve', 'gacaca', 'gashaki', 'gataraga', 'kimonyi', 'kinigi',
  'muhoza', 'muko', 'nkotsi', 'nyange', 'rwaza', 'shingiro',
]);

const BUSINESS_OR_BUILDING_HINTS = /\b(tower|hotel|bank|hospital|clinic|pharmacy|market|mall|plaza|complex|centre|center|coffee|cafe|restaurant|bar|lodge|resort|school|university|college|campus|church|mosque|cathedral|embassy|ministry|office|stadium|arena|airport|station|terminal|supermarket|shop|store|building|house|apartments|street|avenue|road|roundabout|kn\s*\d|kg\s*\d|kk\s*\d|memorial|museum|park|forest|caves|heights|bk|mtn|airtel|equity|i&m|rssb|chic|marriott|serena|radisson|simba|heaven|inema|chuk|faisal|mille collines)\b/i;

function cleanPlaceQuery(raw) {
  return String(raw || '')
    .replace(/^(please|hey\s+google|hey\s+kwibuka|ok\s+google|kwibuka|can\s+you|could\s+you|i\s+want\s+to)\s+/i, '')
    .replace(/^(search(\s+for)?|find(\s+me)?|locate|look\s+up|where\s+is|show(\s+me)?|go\s+to|take\s+me\s+to|fly\s+to|navigate\s+to|zoom\s+(in\s+)?(to|on)|focus(\s+on)?|open|visit)\s+/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/\s+(please|now|on\s+the\s+map|in\s+google\s+maps?|on\s+satellite)$/i, '')
    .replace(/[?.!,]+$/g, '')
    .trim();
}

/**
 * Parse a spoken transcript into `{ name, args }` for `createKwibukActionRunner`.
 * Returns `null` if the transcript is empty or too short noise.
 */
export function parseVoiceIntent(rawTranscript) {
  const original = String(rawTranscript || '').trim();
  if (original.length < 2) return null;

  const lower = original.toLowerCase().replace(/[?.!,]+$/g, '').trim();

  // ── 1. Street View commands ──────────────────────────────
  if (/\b(exit|close|leave|stop)\s+(google\s+)?street\s*view\b/i.test(lower)) {
    return { name: 'toggle_street_view', args: { action: 'exit' } };
  }
  const svAtMatch = original.match(/\b(?:open\s+|show\s+|go\s+to\s+)?(?:google\s+)?street\s*view\s+(?:of|at|in|near|for|on)\s+(.+)$/i);
  if (svAtMatch && svAtMatch[1]) {
    const q = cleanPlaceQuery(svAtMatch[1]);
    if (q) return { name: 'open_street_view', args: { query: q } };
  }
  const placeInSvMatch = original.match(/^(.+?)\s+(?:in|on)\s+(?:google\s+)?street\s*view$/i);
  if (placeInSvMatch && placeInSvMatch[1]) {
    const q = cleanPlaceQuery(placeInSvMatch[1]);
    if (q) return { name: 'open_street_view', args: { query: q } };
  }
  if (/^(?:open\s+|enter\s+|show\s+|toggle\s+)?(?:google\s+)?street\s*view$/i.test(lower)) {
    return { name: 'toggle_street_view', args: {} };
  }

  // ── 2. 3D Kigali commands ────────────────────────────────
  if (/\b(exit|close|leave|stop)\s+3d(\s+kigali)?\b/i.test(lower)) {
    return { name: 'toggle_3d_kigali', args: { action: 'exit' } };
  }
  const in3dMatch = original.match(/^(.+?)\s+in\s+3d$/i) || original.match(/\b3d\s+(?:view\s+of\s+|of\s+|at\s+|in\s+)?(.+)$/i);
  if (in3dMatch && in3dMatch[1] && !/^(kigali|map|mode|city|buildings?|view|museum)$/i.test(in3dMatch[1].trim())) {
    const q = cleanPlaceQuery(in3dMatch[1]);
    if (q) return { name: 'toggle_3d_kigali', args: { query: q } };
  }
  if (/\b(3d\s+kigali|kigali\s+3d|3d\s+city|3d\s+buildings?|3d\s+mode|three\s+d\s+kigali)\b/i.test(lower)) {
    return { name: 'toggle_3d_kigali', args: { action: 'enter' } };
  }

  // ── 3. Timeline & playback commands ──────────────────────
  const dayMatch = lower.match(/\b(?:day|jump\s+to\s+day|go\s+to\s+day)\s+(\d{1,3})\b/i);
  if (dayMatch) {
    return { name: 'set_timeline_day', args: { day: Number(dayMatch[1]) } };
  }
  const speedMatch = lower.match(/\bspeed\s+(0\.5|1|2|4|8)x?\b/i);
  if (speedMatch) {
    return { name: 'set_timeline_speed', args: { speed: Number(speedMatch[1]) } };
  }
  if (/^(play|resume|start)(\s+timeline)?$/i.test(lower)) {
    return { name: 'play_timeline', args: { action: 'play' } };
  }
  if (/^(pause|stop)(\s+timeline)?$/i.test(lower)) {
    return { name: 'play_timeline', args: { action: 'pause' } };
  }

  // ── 4. Display modes & zoom ──────────────────────────────
  if (/\b(night\s*vision|nvg)\b/i.test(lower)) {
    return { name: 'set_display_mode', args: { mode: 'nvg' } };
  }
  if (/\b(thermal|flir|infrared)\b/i.test(lower)) {
    return { name: 'set_display_mode', args: { mode: 'flir' } };
  }
  if (/^(?:switch\s+to\s+|open\s+)?(standard|normal|default)(\s+mode|\s+map)?$/i.test(lower)) {
    return { name: 'set_display_mode', args: { mode: 'std' } };
  }
  if (/^(?:switch\s+to\s+|open\s+)?(satellite|crt|google\s+maps?)(\s+mode|\s+view)?$/i.test(lower)) {
    return { name: 'set_display_mode', args: { mode: 'crt' } };
  }
  if (/^visit\s+kigali$/i.test(lower)) {
    return { name: 'visit_kigali', args: {} };
  }
  if (/^zoom\s+in$/i.test(lower)) {
    return { name: 'zoom_map', args: { direction: 'in' } };
  }
  if (/^zoom\s+out$/i.test(lower)) {
    return { name: 'zoom_map', args: { direction: 'out' } };
  }

  // ── 5. Tabs, layers, & modals ────────────────────────────
  if (/\b(100\s+voices|testimonies)\b/i.test(lower)) {
    return { name: 'navigate_tab', args: { tab: 'testimonies' } };
  }
  if (/\bpodcast\b/i.test(lower)) {
    return { name: 'navigate_tab', args: { tab: 'podcast' } };
  }
  if (/\b(virtual\s+museum|3d\s+museum|open\s+museum)\b/i.test(lower)) {
    return { name: 'navigate_tab', args: { tab: 'museum' } };
  }
  if (/\b(toggle|show|hide)\s+(mass\s+graves?|memorials?)\b/i.test(lower)) {
    return { name: 'toggle_layer', args: { layer: 'memorials' } };
  }
  if (/\b(toggle|show|hide)\s+(heat\s*map)\b/i.test(lower)) {
    return { name: 'toggle_layer', args: { layer: 'heatmap' } };
  }
  if (/\b(toggle|show|hide)\s+rpf\b/i.test(lower)) {
    return { name: 'toggle_layer', args: { layer: 'rpf' } };
  }
  if (/^(close|dismiss)(\s+(modal|popup|card|all))?$/i.test(lower)) {
    return { name: 'close_modal', args: { modal: 'all' } };
  }
  if (/^clear(\s+(district|sector|selection|highlight))?$/i.test(lower)) {
    return lower.includes('sector')
      ? { name: 'clear_sector_highlight', args: {} }
      : { name: 'clear_district_highlight', args: {} };
  }

  // ── 6. Explicit District / Sector / Building / Business / Area Search ──
  const cleaned = cleanPlaceQuery(original);
  if (!cleaned) return null;
  const cleanedLower = cleaned.toLowerCase();

  // Explicit "X district" or "district of X"
  const explicitDist = cleanedLower.match(/^(.+?)\s+district$/i) || cleanedLower.match(/^district\s+(?:of\s+)?(.+)$/i);
  if (explicitDist && explicitDist[1]) {
    const dName = explicitDist[1].trim();
    if (RWANDA_DISTRICTS_SET.has(dName)) {
      return { name: 'focus_district', args: { name: dName } };
    }
    return { name: 'search_place', args: { query: cleaned } };
  }

  // Explicit "X sector" or "sector of X" or "umurenge wa X"
  const explicitSect = cleanedLower.match(/^(.+?)\s+(?:sector|umurenge)$/i) || cleanedLower.match(/^(?:sector|umurenge)\s+(?:of|wa)?\s*(.+)$/i);
  if (explicitSect && explicitSect[1]) {
    const sName = explicitSect[1].trim();
    if (KNOWN_SECTORS_SET.has(sName)) {
      return { name: 'focus_sector', args: { name: sName } };
    }
    return { name: 'search_place', args: { query: `${sName} sector` } };
  }

  // If the utterance mentions a building, business, street, hotel, bank, etc., always run universal place search!
  if (BUSINESS_OR_BUILDING_HINTS.test(cleaned)) {
    return { name: 'search_place', args: { query: cleaned } };
  }

  // Exact match on a Kigali/Musanze sector name (prefer sector focus unless it's also a district name like Nyarugenge/Kicukiro/Musanze)
  if (KNOWN_SECTORS_SET.has(cleanedLower) && !RWANDA_DISTRICTS_SET.has(cleanedLower)) {
    return { name: 'focus_sector', args: { name: cleaned } };
  }

  // Exact match on one of Rwanda's 30 districts
  if (RWANDA_DISTRICTS_SET.has(cleanedLower)) {
    return { name: 'focus_district', args: { name: cleaned } };
  }

  // Everything else (any area, neighborhood, cell, sector across Rwanda, building, business, hotel, bank, shop, street)
  // routes directly into the Universal Kigali & Rwanda Spatial Search!
  return { name: 'search_place', args: { query: cleaned } };
}
