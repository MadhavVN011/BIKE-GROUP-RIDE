import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spokenText, voiceChoices } from '../src/live/spokenText.ts';

test('distances are written out for the voice', () => {
  assert.equal(spokenText('Joel has stopped. 1.2 km behind'), 'Joel has stopped. 1.2 kilometers behind');
  assert.equal(spokenText('HP pump in 1.0 km'), 'HP pump in 1 kilometer');
  assert.equal(spokenText('The route is 120 m away, 11.0 km on'), 'The route is 120 meters away, 11 kilometers on');
  assert.equal(spokenText('Message from Asha. Slow down, 80 km/h'), 'Message from Asha. Slow down, 80 km/h');
});

test('only English voices that work without signal are offered, Indian ones first', () => {
  const voices = [
    ['en-us-x-sfg-local', 'en-US'], ['hi-in-x-hia-local', 'hi-IN'], ['en-in-x-ena-network', 'en-IN'],
    ['en-in-x-enc-local', 'en-IN'], ['en-in-x-ena-local', 'en-IN'], ['en-GB-language', 'en-GB'],
  ].map(([identifier, language]) => ({ identifier, language }));
  assert.deepEqual(voiceChoices(voices), [
    { id: 'en-in-x-ena-local', label: 'India 1' }, { id: 'en-in-x-enc-local', label: 'India 2' },
    { id: 'en-GB-language', label: 'UK 1' }, { id: 'en-us-x-sfg-local', label: 'US 1' },
  ]);
});
