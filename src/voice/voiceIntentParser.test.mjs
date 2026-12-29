import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVoiceIntent } from './voiceIntentParser.js';

test('voiceIntentParser: searches buildings and businesses in Kigali', () => {
  assert.deepEqual(parseVoiceIntent('search Kigali City Tower'), {
    name: 'search_place',
    args: { query: 'Kigali City Tower' },
  });
  assert.deepEqual(parseVoiceIntent('Where is Question Coffee'), {
    name: 'search_place',
    args: { query: 'Question Coffee' },
  });
  assert.deepEqual(parseVoiceIntent('Take me to Bank of Kigali'), {
    name: 'search_place',
    args: { query: 'Bank of Kigali' },
  });
  assert.deepEqual(parseVoiceIntent('Find King Faisal Hospital please'), {
    name: 'search_place',
    args: { query: 'King Faisal Hospital' },
  });
  assert.deepEqual(parseVoiceIntent('Simba Supermarket'), {
    name: 'search_place',
    args: { query: 'Simba Supermarket' },
  });
});

test('voiceIntentParser: routes districts and sectors across Kigali and Rwanda', () => {
  assert.deepEqual(parseVoiceIntent('focus on Gasabo district'), {
    name: 'focus_district',
    args: { name: 'gasabo' },
  });
  assert.deepEqual(parseVoiceIntent('show me Rubavu'), {
    name: 'focus_district',
    args: { name: 'Rubavu' },
  });
  assert.deepEqual(parseVoiceIntent('go to Kimihurura sector'), {
    name: 'focus_sector',
    args: { name: 'kimihurura' },
  });
  assert.deepEqual(parseVoiceIntent('Nyamirambo'), {
    name: 'focus_sector',
    args: { name: 'Nyamirambo' },
  });
  assert.deepEqual(parseVoiceIntent('Nyamata sector'), {
    name: 'search_place',
    args: { query: 'nyamata sector' },
  });
  assert.deepEqual(parseVoiceIntent('Kiyovu'), {
    name: 'search_place',
    args: { query: 'Kiyovu' },
  });
});

test('voiceIntentParser: handles 3D Kigali and Street View at places', () => {
  assert.deepEqual(parseVoiceIntent('open street view at Kigali City Tower'), {
    name: 'open_street_view',
    args: { query: 'Kigali City Tower' },
  });
  assert.deepEqual(parseVoiceIntent('Kigali Convention Centre in street view'), {
    name: 'open_street_view',
    args: { query: 'Kigali Convention Centre' },
  });
  assert.deepEqual(parseVoiceIntent('show CHIC Complex in 3D'), {
    name: 'toggle_3d_kigali',
    args: { query: 'CHIC Complex' },
  });
  assert.deepEqual(parseVoiceIntent('3D Kigali'), {
    name: 'toggle_3d_kigali',
    args: { action: 'enter' },
  });
});
