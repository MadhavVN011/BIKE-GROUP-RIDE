import type { Voice } from 'expo-speech';

/** Some voices read "km" and "m" as letters. */
export function spokenText(text: string) {
  return text
    .replace(/(\d+)\.0 km\b/g, '$1 km')
    .replace(/\b1 km\b(?!\/)/g, (match, at: number) => /[\d.]/.test(text[at - 1] ?? '') ? match : '1 kilometer')
    .replace(/(\d) km\b(?!\/)/g, '$1 kilometers')
    .replace(/(\d) m\b/g, '$1 meters');
}

const countries: Record<string, string> = { IN: 'India', GB: 'UK', US: 'US' };
/** A phone can have dozens. */
const offered: Record<string, number> = { IN: 4, GB: 2, US: 2 };

/** English voices to choose from, Indian ones first because they know the road names best. */
export function voiceChoices(voices: Pick<Voice, 'identifier' | 'language'>[]) {
  const order = Object.keys(countries);
  const count: Record<string, number> = {};
  return voices
    .map(({ identifier, language }) => ({ id: identifier, country: /^en[-_]([A-Z]{2})/i.exec(language)?.[1].toUpperCase() ?? '' }))
    // The ones that need the internet would go quiet where there is no signal.
    .filter(({ id, country }) => country in countries && !/network/i.test(id))
    .sort((a, b) => order.indexOf(a.country) - order.indexOf(b.country) || a.id.localeCompare(b.id))
    .flatMap(({ id, country }) => {
      count[country] = (count[country] ?? 0) + 1;
      return count[country] > offered[country] ? [] : [{ id, label: `${countries[country]} ${count[country]}` }];
    });
}
