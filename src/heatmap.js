/**
 * Heatmap module: radial gradient circles that grow with time.
 */
import { gHeat, projection } from './map.js';
import { provSigmoid, TOTAL_LIVES } from './sigmoid.js';
import provinces from '../data/provinces.json';
import { showMemorials } from './memorials.js';

export let showHeatmap = true;

/**
 * Toggle heatmap layer visibility.
 * @param {boolean} [forceState] - Optional explicit boolean state
 * @returns {boolean} - Current visibility
 */
export function toggleHeatmap(forceState) {
  if (typeof forceState === 'boolean') {
    showHeatmap = forceState;
  } else {
    showHeatmap = !showHeatmap;
  }
  const sw = document.getElementById('heatSw');
  if (sw) sw.classList.toggle('on', showHeatmap);
  return showHeatmap;
}

/**
 * Render heatmap circles for active events + province ambient heat.
 * @param {Array} events - Active events up to current day
 * @param {number} day - Current timeline day
 * @param {string} mode - Display mode (std, nvg, crt, flir)
 */
export function renderHeatmap(events, day, mode) {
  gHeat.selectAll('*').remove();
  if (!showHeatmap) return;
  const gradId = mode === 'nvg' ? 'heatG' : mode === 'crt' ? 'heatA' : 'heat';

  // Per-event heatmap circles (only when MASS GRAVE toggle is on)
  if (showMemorials) {
    events.filter(e => e.lives > 100 && e.type !== 'Memorial').forEach(ev => {
      const p = projection([ev.lng, ev.lat]);
      if (!p) return;
      const age = day - ev.day;
      const growthFactor = Math.min(1, age / 15);
      const baseR = Math.sqrt(ev.lives / 50000) * 60;
      const r = baseR * growthFactor + 8;
      const op = Math.min(0.55, ev.lives / 50000 + 0.08) * growthFactor;
      gHeat.append('circle')
        .attr('cx', p[0]).attr('cy', p[1]).attr('r', r)
        .attr('fill', `url(#${gradId})`).attr('opacity', op);
    });
  }

  // Province-level ambient heat (only when MASS GRAVE toggle is on)
  if (showMemorials) {
    Object.entries(provinces).forEach(([, v]) => {
      const val = provSigmoid(day, v.onset, v.share);
      if (val < 1000) return;
      const p = projection([v.center[1], v.center[0]]);
      if (!p) return;
      const r = Math.sqrt(val / TOTAL_LIVES) * 50 + 5;
      const op = Math.min(0.25, val / TOTAL_LIVES + 0.03);
      gHeat.append('circle')
        .attr('cx', p[0]).attr('cy', p[1]).attr('r', r)
        .attr('fill', `url(#${gradId})`).attr('opacity', op);
    });
  }
}
