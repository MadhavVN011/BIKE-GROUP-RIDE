import Storage from 'expo-sqlite/kv-store';

export type Profile = {
  name: string;
  color: string;
  /** Shared only with people in the same ride, so they can call. */
  phone: string;
  /** Speak turns and alerts, for riders with a helmet headset. */
  spoken: boolean;
  /** One of the phone's voices, or null for its usual one. */
  voice: string | null;
  /** How fast it speaks. 1 is normal. */
  rate: number;
};

export const riderColors = ['#1A6FE3', '#7B1FA2', '#00796B', '#C2185B', '#E65100', '#455A64', '#5D4037', '#283593'];

const key = 'profile';
const empty: Profile = { name: '', color: riderColors[0], phone: '', spoken: true, voice: null, rate: 1 };

export async function loadProfile(): Promise<Profile> {
  const saved = await Storage.getItem(key);
  return saved ? { ...empty, ...JSON.parse(saved) } : { ...empty, color: riderColors[Math.floor(Math.random() * riderColors.length)] };
}

export function saveProfile(profile: Profile) {
  return Storage.setItem(key, JSON.stringify(profile));
}
