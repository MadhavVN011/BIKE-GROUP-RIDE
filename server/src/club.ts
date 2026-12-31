import { DurableObject } from 'cloudflare:workers';
import {
  codeAlphabet, limits, type Access, type ErrorCode, type Partner, type SignedIn,
} from '../../src/live/protocol.ts';
import type { Env } from './ride.ts';
import { hashToken, newToken } from './tokens.ts';

/** How often to note that a partner used the app, so opening it does not write every time. */
const seenEvery = 10 * 60 * 1000;
const captainPhones = 5;
const ridesKept = 10;
const partnerCodeLength = 8;

type StoredPartner = {
  id: string;
  name: string;
  addedAt: number;
  seenAt: number | null;
  cutOff: boolean;
  codeHash: ArrayBuffer;
  /** The phone that signed in last. An earlier one is signed out by that. */
  tokenHash: ArrayBuffer | null;
  /** Newest last. Cutting someone off also takes them out of these. */
  rides: string[];
};

type StoredClub = {
  partners: StoredPartner[];
  /** The captain's phones. Changing the captain's code signs them all out. */
  captain: { tokenHash: ArrayBuffer; codeHash: ArrayBuffer }[];
};

export type Member = Access & { id: string };

/** Who may use the app. There is one of these for the whole server. */
export class Club extends DurableObject<Env> {
  private club: StoredClub;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.club = ctx.storage.kv.get<StoredClub>('club') ?? { partners: [], captain: [] };
  }

  async signIn(typed: string): Promise<SignedIn | ErrorCode> {
    const codeHash = await hashToken(plain(typed));
    const captainHash = await this.captainHash();
    const token = newToken();
    const tokenHash = await hashToken(token);
    if (captainHash && same(codeHash, captainHash)) {
      this.club.captain = [...this.club.captain, { tokenHash, codeHash }].slice(-captainPhones);
      this.save();
      return { token, name: 'Captain', role: 'captain' };
    }
    const partner = this.club.partners.find((other) => same(other.codeHash, codeHash));
    if (!partner) return 'wrong-code';
    if (partner.cutOff) return 'cut-off';
    partner.tokenHash = tokenHash;
    partner.seenAt = Date.now();
    this.save();
    return { token, name: partner.name, role: 'partner' };
  }

  /** Who a phone belongs to, or why it may not use the app. */
  async member(token: string): Promise<Member | ErrorCode> {
    const tokenHash = await hashToken(token);
    const captainHash = await this.captainHash();
    if (captainHash && this.club.captain.some((phone) => same(phone.tokenHash, tokenHash) && same(phone.codeHash, captainHash))) {
      return { id: 'captain', name: 'Captain', role: 'captain' };
    }
    const partner = this.club.partners.find((other) => other.tokenHash && same(other.tokenHash, tokenHash));
    if (!partner) return 'signed-out';
    if (partner.cutOff) return 'cut-off';
    if (Date.now() - (partner.seenAt ?? 0) > seenEvery) {
      partner.seenAt = Date.now();
      this.save();
    }
    return { id: partner.id, name: partner.name, role: 'partner' };
  }

  /** Call after a partner entered a ride. False when they were cut off meanwhile, so they have to be taken out again. */
  entered(id: string, code: string) {
    if (id === 'captain') return true;
    const partner = this.find(id);
    if (!partner || partner.cutOff) return false;
    partner.rides = [...partner.rides.filter((other) => other !== code), code].slice(-ridesKept);
    this.save();
    return true;
  }

  partners(): Partner[] {
    return this.club.partners.map(({ id, name, seenAt, cutOff }) => ({ id, name, seenAt, cutOff }));
  }

  async add(name: string): Promise<{ id: string; code: string } | ErrorCode> {
    const { code, codeHash } = await newCode();
    if (this.club.partners.length >= limits.partners) return 'full';
    const id = crypto.randomUUID();
    this.club.partners.push({ id, name, addedAt: Date.now(), seenAt: null, cutOff: false, codeHash, tokenHash: null, rides: [] });
    this.save();
    return { id, code };
  }

  /** For a lost code or phone. The old code and phone stop working. */
  async renew(id: string): Promise<{ id: string; code: string } | ErrorCode> {
    const { code, codeHash } = await newCode();
    const partner = this.find(id);
    if (!partner) return 'not-found';
    Object.assign(partner, { codeHash, tokenHash: null });
    this.save();
    await this.takeOut([partner]);
    return { id, code };
  }

  /** Without an id it is about every partner. */
  async setCutOff(cutOff: boolean, id: string | null): Promise<ErrorCode | null> {
    const partners = this.club.partners.filter((partner) => id === null || partner.id === id);
    if (id !== null && partners.length === 0) return 'not-found';
    for (const partner of partners) partner.cutOff = cutOff;
    this.save();
    if (cutOff) await this.takeOut(partners);
    return null;
  }

  async remove(id: string): Promise<ErrorCode | null> {
    const partner = this.find(id);
    if (!partner) return 'not-found';
    this.club.partners = this.club.partners.filter((other) => other !== partner);
    this.save();
    await this.takeOut([partner]);
    return null;
  }

  /** Closes their connections. Nothing they send reaches a ride after this. */
  private async takeOut(partners: StoredPartner[]) {
    const ids = partners.map(({ id }) => id);
    const codes = new Set(partners.flatMap(({ rides }) => rides));
    const results = await Promise.allSettled([...codes].map((code) => this.env.RIDES.getByName(code).cutOff(ids)));
    for (const result of results) if (result.status === 'rejected') console.error('Could not reach a ride:', result.reason);
    // Kept when a ride could not be reached, so cutting off again tries again.
    if (results.some(({ status }) => status === 'rejected')) throw new Error('A partner may still be connected to a ride');
    for (const partner of partners) partner.rides = [];
    this.save();
  }

  private find(id: string) {
    return this.club.partners.find((partner) => partner.id === id);
  }

  /** Null when the server was set up without a captain's code. Then nobody can sign in as captain. */
  private async captainHash() {
    const code = plain(this.env.CAPTAIN_CODE ?? '');
    return code.length >= partnerCodeLength ? hashToken(code) : null;
  }

  private save() {
    this.ctx.storage.kv.put('club', this.club);
  }
}

const plain = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();

const same = (a: ArrayBuffer, b: ArrayBuffer) => crypto.subtle.timingSafeEqual(a, b);

async function newCode() {
  // Leaving out the numbers above the last full round keeps every letter equally likely.
  const letters: string[] = [];
  while (letters.length < partnerCodeLength) {
    const [value] = crypto.getRandomValues(new Uint8Array(1));
    if (value < 256 - 256 % codeAlphabet.length) letters.push(codeAlphabet[value % codeAlphabet.length]);
  }
  const code = letters.join('');
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, codeHash: await hashToken(code) };
}
