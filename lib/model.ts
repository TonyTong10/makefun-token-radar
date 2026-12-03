// Token radar model (peer-multiple-1).
//
// Question this board answers: if a protocol that records no token today issued one,
// what would the market plausibly pay for it, judging only by the sealed snapshot?
//
// The snapshot itself holds the answer's yardstick: 129 protocols in it already trade a
// token, each with a market cap and a TVL. Their mcap/TVL ratios say what the market
// currently pays per dollar of TVL, category by category. The model prices a pre-token
// protocol at its own category's peer ratio, shrunk toward the global median when the
// category has few traded peers, then adjusts for the protocol's own record:
//
//   implied = tvl_usd x peerMultiple(category) x growthAdj x ageAdj x breadthAdj
//
//   peerMultiple  median mcap/TVL of traded peers in the category, each peer's
//                 ratio winsorised to [0.01, 1.5] first so one outlier peer cannot
//                 set a whole category's price; then shrunk toward the global
//                 median: (n x categoryMedian + 6 x globalMedian) / (n + 6),
//                 clamped [0.02, 2.5]
//   growthAdj     1 + clamp(change_7d, -50, 100) x 0.35 / 100   (unreported: 1)
//   ageAdj        0.75 + 0.25 x min(age_days, 1095) / 1095     (unknown age: 365)
//   breadthAdj    1 + 0.03 x min(chains - 1, 5)
//
// No name is special-cased. Protocols whose token already trades are never ranked;
// they appear in the dashboard's live section at the market's own values, and they
// are the peers the multiples are measured from.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  age_floor: number;
  age_range: number;
  age_days_cap: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 6,
  multiple_floor: 0.02,
  multiple_cap: 2.5,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  age_floor: 0.75,
  age_range: 0.25,
  age_days_cap: 1095,
  unknown_age_days: 365,
  breadth_per_chain: 0.03,
  breadth_max_chains: 5,
};

export const MODEL_VERSION = 'peer-multiple-1';

/** Pre-token rows below the watchlist floor that the radar adds, largest TVL first. */
export const EARLY_ROWS = 200;

/** Traded protocols shown in the live section, largest market cap first. */
export const LIVE_ROWS = 30;

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  peer_multiple: number;
  peer_count: number;
  growth_adj: number;
  age_adj: number;
  breadth_adj: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

export interface CategoryPeer {
  category: string;
  peers: number;
  median_multiple: number | null;
  applied_multiple: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median_multiple: number;
  traded_peer_count: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  total_implied_usd: number;
  category_peers: CategoryPeer[];
  rows: BoardRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from listed_at to as_of; null when either date is missing or unparsable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol records no token when all three token fields are null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are wrappers or staking products of a token that already trades. */
const WRAPPER_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);

/** Whether a below-floor protocol belongs on the radar at all. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX') return false;
  if (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  return true;
}

export interface PeerTable {
  globalMedian: number;
  tradedCount: number;
  byCategory: Map<string, { count: number; median: number }>;
}

/** One traded peer's mcap/TVL ratio, winsorised so a single outlier cannot price a category. */
const RATIO_FLOOR = 0.01;
const RATIO_CAP = 1.5;

/** The traded peers' mcap/TVL ratios, overall and per category. */
export function buildPeerTable(snapshot: Snapshot): PeerTable {
  const ratios: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, RATIO_FLOOR, RATIO_CAP);
    ratios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key);
    if (list) list.push(ratio);
    else grouped.set(key, [ratio]);
  }
  const byCategory = new Map<string, { count: number; median: number }>();
  for (const [key, list] of grouped) byCategory.set(key, { count: list.length, median: median(list) });
  return { globalMedian: ratios.length > 0 ? median(ratios) : 0.2, tradedCount: ratios.length, byCategory };
}

/** The multiple applied to one category: its peers' median, shrunk toward the global median. */
export function peerMultiple(category: string | null, peers: PeerTable, model: ModelConstants): { multiple: number; count: number } {
  const entry = peers.byCategory.get(category ?? 'Uncategorised');
  if (!entry) return { multiple: clamp(peers.globalMedian, model.multiple_floor, model.multiple_cap), count: 0 };
  const shrunk = (entry.count * entry.median + model.shrink_k * peers.globalMedian) / (entry.count + model.shrink_k);
  return { multiple: clamp(shrunk, model.multiple_floor, model.multiple_cap), count: entry.count };
}

export interface Scored {
  implied: number;
  peerMultiple: number;
  peerCount: number;
  growthAdj: number;
  ageAdj: number;
  breadthAdj: number;
  age: number | null;
}

/** One protocol's implied value and the pieces it is built from. */
export function scoreProtocol(p: SnapshotProtocol, snapshot: Snapshot, peers: PeerTable, model: ModelConstants): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { multiple, count } = peerMultiple(p.category, peers, model);
  const growthPct = clamp(num(p.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthAdj = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = clamp(age ?? model.unknown_age_days, 0, model.age_days_cap);
  const ageAdj = model.age_floor + (ageForModel / model.age_days_cap) * model.age_range;
  const breadthAdj = 1 + model.breadth_per_chain * Math.min(Math.max(p.chains.length - 1, 0), model.breadth_max_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthAdj * ageAdj * breadthAdj));
  return { implied, peerMultiple: multiple, peerCount: count, growthAdj, ageAdj, breadthAdj, age };
}

/** The board: every watchlist protocol, plus the largest rankable pre-token protocols below the floor. */
export function buildBoard(snapshot: Snapshot, peers: PeerTable, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => ({ p, s: scoreProtocol(p, snapshot, peers, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: s.age,
    on_watchlist: watch.has(p.slug),
    implied_value_usd: s.implied,
    peer_multiple: round4(s.peerMultiple),
    peer_count: s.peerCount,
    growth_adj: round4(s.growthAdj),
    age_adj: round4(s.ageAdj),
    breadth_adj: round4(s.breadthAdj),
    farm_steps: farmPlan(p, s.age),
  }));
}

/** Traded protocols at the market's own values: the peers, shown apart from the ranked board. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round4(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
    }));
}

/** Every category the board or the peers touch, with the multiple the model applies to it. */
export function categoryPeers(snapshot: Snapshot, peers: PeerTable, model: ModelConstants): CategoryPeer[] {
  const names = new Set<string>();
  for (const p of snapshot.protocols) names.add(p.category ?? 'Uncategorised');
  return [...names]
    .sort()
    .map((category) => {
      const entry = peers.byCategory.get(category);
      const { multiple } = peerMultiple(category === 'Uncategorised' ? null : category, peers, model);
      return {
        category,
        peers: entry?.count ?? 0,
        median_multiple: entry ? round4(entry.median) : null,
        applied_multiple: round4(multiple),
      };
    });
}

/** Everything the dashboard renders, computed once from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const peers = buildPeerTable(snapshot);
  const board = buildBoard(snapshot, peers, model);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median_multiple: round4(peers.globalMedian),
    traded_peer_count: peers.tradedCount,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    category_peers: categoryPeers(snapshot, peers, model),
    rows: board,
    live: liveRows(snapshot),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} outranks rank ${i} on implied value`;
  }
  if (byRank.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** The dashboard's dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

// --- Farm plans -----------------------------------------------------------
// One plan per protocol, built from its own record: the category picks the core
// action, its TVL sets the position size, its age sets the qualifying window,
// its chains say where to act. Every step states what it costs and how long
// it takes, in one string of 20..600 characters.

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 300;
  if (p.tvl_usd >= 500_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  if (p.tvl_usd >= 20_000_000) return 75;
  return 40;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $6-15 of gas at normal congestion';
  if (c === 'bitcoin' || c === 'tron') return 'under $2 of network fees';
  return 'under $1 of gas on this chain';
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('money market')) {
    return `Supply $${capital} of USDC on ${name} (${chain}), then borrow a small amount against it and repay within the week so both sides of the market see your wallet.`;
  }
  if (c.includes('dex') || c.includes('amm') || c.includes('exchange')) {
    return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and make one small swap a week through the same pool.`;
  }
  if (c.includes('bridge') || c.includes('cross')) {
    return `Bridge $${capital} of USDC through ${name} into ${chain}, then use the bridged funds inside its own app instead of bridging straight back.`;
  }
  if (c.includes('restak')) {
    return `Restake $${capital} of the staking asset through ${name} on ${chain} and keep the restaking receipt in the same wallet.`;
  }
  if (c.includes('stak')) {
    return `Stake $${capital} of the native asset through ${name} on ${chain} and leave the staking position untouched.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis') || c.includes('options')) {
    return `Deposit $${capital} of USDC as margin on ${name} (${chain}) and keep one small, hedged position open rather than churning trades.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} on ${name} and hold one position in a liquid market until it resolves.`;
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault') || c.includes('yield')) {
    return `Deposit $${capital} into ${name}'s main vault on ${chain} and hold the vault shares; do not chase the highest advertised yield into an empty vault.`;
  }
  if (c.includes('stable')) {
    return `Mint $${capital} of ${name}'s stable asset on ${chain} and keep it in the wallet, or park it in the protocol's own savings module.`;
  }
  if (c.includes('rwa')) {
    return `Buy $${capital} of ${name}'s tokenised asset on ${chain} and hold it in the same wallet for the full window.`;
  }
  if (c.includes('insurance') || c.includes('cover')) {
    return `Buy $${capital} of cover through ${name} on ${chain} and keep the policy active for its whole term.`;
  }
  if (c.includes('payment')) {
    return `Move $${capital} through ${name} on ${chain} in two or three real payments instead of one round-trip transfer.`;
  }
  if (c.includes('chain') || c.includes('rollup') || c.includes('layer')) {
    return `Bridge $${capital} onto ${name} and use two or three different apps on it, so the wallet reads as a user of the chain, not a passer-by.`;
  }
  if (c.includes('index') || c.includes('etf')) {
    return `Buy $${capital} of ${name}'s index token on ${chain} and hold it without rebalancing.`;
  }
  if (c.includes('privacy')) {
    return `Deposit $${capital} into ${name} on ${chain} through its standard flow and leave it there; privacy pools reward patience, not volume.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open for the whole window.`;
}

export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const secondChain = p.chains[1];
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const young = age !== null && age < 180;
  const steps = [
    `Start with a fresh wallet used only for farming, funded with $${capital} plus a small gas buffer; keep the seed phrase offline and never reuse a wallet that holds savings. Cost: ${gas} for the first funding transfer. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)} Cost: $${capital} of capital and ${gas}. Time: about 20 minutes to set up.`,
    young
      ? `${p.name} is young (${age} days on DefiLlama), so split the position: half now, half after two weeks of watching that withdrawals work. Cost: one extra transaction, ${gas}. Time: 5 minutes.`
      : `Add one small top-up or claim action in week two so the wallet shows activity in more than one week, not a single deposit. Cost: ${gas}. Time: 5 minutes.`,
    `Hold for at least ${hold} days and touch the position once a week (a tiny deposit, a claim, a vote) so several weekly snapshots count it. Cost: roughly $1-3 of gas a week. Time: 10 minutes a week for ${hold} days.`,
    secondChain
      ? `Repeat a smaller $${Math.max(25, Math.round(capital / 3))} position on ${secondChain}, ${p.name}'s second chain, so the same wallet is active wherever the protocol counts users. Cost: the smaller deposit and ${gasFor(secondChain)}. Time: 15 minutes.`
      : `Once a month, screenshot the position and note the date, amount and transaction hashes in a simple log; if a points page exists, check it monthly and only from links the protocol itself publishes. Cost: nothing. Time: 5 minutes a month.`,
    `When you unwind, withdraw in one go and keep the log: wallet, dates, amounts, hashes. If a token or points claim appears, claim only from the protocol's own site and never pay a fee to claim. Cost: ${gas} to withdraw. Time: 10 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}
