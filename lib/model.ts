// Launch Radar model: one sealed snapshot in, one ranked board of pre-token protocols out.
//
// The idea in one paragraph. A protocol that records no token has no market price, so the radar
// prices it the way the market prices its already-launched peers: inside this same snapshot, every
// tokenised protocol carries both a TVL and a market cap, and the ratio of the two is what a dollar
// of TVL is worth in that line of business. The model measures that ratio per category from the
// snapshot itself (a median, shrunk toward the global median when a category has few traded names),
// then applies it to each pre-token protocol's TVL and adjusts for the three things the snapshot
// says about momentum and staying power: seven-day TVL growth, how long the protocol has run, and
// how many chains it runs on. No protocol name is ever special-cased; one function prices every row,
// and the dashboard shows every input of every row's number.
//
//   multiple(category) = (n x category median mcap/TVL + 4 x global median) / (n + 4), clamped
//   growth_adj         = clamp(1 + clamp(change_7d, -50, 150) / 100 x 0.40, 0.55, 1.60)
//   maturity_adj       = 0.72 + 0.50 x min(age_days, 1460) / 1460      (unknown age: 300 days)
//   breadth_adj        = 1 + 0.025 x min(chains - 1, 6)
//   implied_value_usd  = max(1, round(tvl_usd x multiple x growth_adj x maturity_adj x breadth_adj))
//
// The board ranks every pre-token protocol in the snapshot (the watchlist is its floor, never its
// ceiling). Protocols whose token already trades are never ranked: the dashboard lists the largest
// of them apart, at the market's own values, as the calibration set the multiples came from.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it and the board's rows carry its inputs. */
export const MODEL_VERSION = 'launch-radar-2';

/** The model's fixed constants. The category multiples are NOT here: they are measured per run. */
export const MODEL = {
  shrink_prior: 4,
  multiple_floor: 0.04,
  multiple_cap: 4,
  growth_weight: 0.4,
  growth_floor: -50,
  growth_cap: 150,
  growth_adj_floor: 0.55,
  growth_adj_cap: 1.6,
  maturity_base: 0.72,
  maturity_range: 0.5,
  maturity_days: 1460,
  unknown_age_days: 300,
  breadth_step: 0.025,
  breadth_max_extra_chains: 6,
};

/** One category's measured multiple: the raw median, the sample behind it, the shrunk value used. */
export interface CategoryMultiple {
  category: string;
  traded_protocols: number;
  raw_median: number;
  multiple: number;
}

/** The calibration the model measured from the snapshot's tokenised protocols. */
export interface Calibration {
  global_median: number;
  traded_protocols: number;
  categories: CategoryMultiple[];
}

/** The model's arithmetic for one row, kept whole so the dashboard can show its work. */
export interface ModelParts {
  category_multiple: number;
  growth_pct: number;
  growth_adj: number;
  maturity_adj: number;
  breadth_adj: number;
  age_days: number | null;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  confidence: 'High' | 'Medium' | 'Speculative';
  implied_value_usd: number;
  model: ModelParts;
  farm_steps: string[];
}

/** A tokenised protocol, listed apart at the market's own values; never a board row. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number;
}

/** Everything the dashboard renders, written beside it as data.js. */
export interface RadarData {
  meta: {
    as_of: string;
    source: string;
    floor_usd: number;
    model_version: string;
    protocols: number;
    pre_token: number;
    watchlist: number;
    board_rows: number;
    global_median: number;
    categories: CategoryMultiple[];
    constants: typeof MODEL;
  };
  rows: BoardRow[];
  live: LiveRow[];
  excluded: { slug: string; name: string; tvl_usd: number; reason: string }[];
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A protocol is pre-token when the snapshot records no token for it: no gecko id and no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Why a pre-token record is still not a launch candidate, or null when it is one. Recording no
 * token is not the same as having none to launch: wrapped, staked and bridged products ride on a
 * parent whose token already trades, exchange books are not protocols waiting to issue, and a
 * versioned deployment's token is its family's, not its own. These are the snapshot's own
 * watchlist exclusions, applied to the whole board: patterns over the record's fields, never a
 * list of names. The dashboard shows every excluded protocol with its reason.
 */
const NOT_A_CANDIDATE_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && NOT_A_CANDIDATE_CATEGORY.has(p.category)) {
    return `category ${p.category}: a wrapped, staked, bridged or exchange product of a token that already trades`;
  }
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) {
    return 'its name marks it as a wrapped or staked product of a token that already trades';
  }
  if (/\s(V2|v2|2\.0)$/.test(p.name)) {
    return 'a versioned deployment: any token is its protocol family\u2019s, not this deployment\u2019s';
  }
  for (const exchange of EXCHANGE_PREFIX) {
    if (p.name === exchange || p.name.startsWith(`${exchange} `) || p.name.startsWith(`${exchange}-`)) {
      return 'an exchange\u2019s own book, not a protocol waiting to issue a token';
    }
  }
  return null;
}

/** Whole days between the day DefiLlama began tracking the protocol and the snapshot's day. */
export function ageDays(p: SnapshotProtocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const start = Date.parse(`${p.listed_at}T00:00:00Z`);
  const end = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

/**
 * Measure what a dollar of TVL is worth per category from the snapshot's own tokenised protocols:
 * the median market-cap-to-TVL ratio, shrunk toward the global median by sample size so a category
 * with two traded names cannot price a board on noise.
 */
export function calibrate(protocols: SnapshotProtocol[]): Calibration {
  const ratios: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    ratios.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key);
    if (list) list.push(ratio);
    else byCategory.set(key, [ratio]);
  }
  const globalMedian = ratios.length > 0 ? median(ratios) : 0.25;
  const categories: CategoryMultiple[] = [];
  for (const key of [...byCategory.keys()].sort()) {
    const list = byCategory.get(key)!;
    const raw = median(list);
    const shrunk = (list.length * raw + MODEL.shrink_prior * globalMedian) / (list.length + MODEL.shrink_prior);
    categories.push({
      category: key,
      traded_protocols: list.length,
      raw_median: Math.round(raw * 10_000) / 10_000,
      multiple: Math.round(clamp(shrunk, MODEL.multiple_floor, MODEL.multiple_cap) * 10_000) / 10_000,
    });
  }
  return { global_median: Math.round(globalMedian * 10_000) / 10_000, traded_protocols: ratios.length, categories };
}

/** The multiple one protocol is priced with: its category's, or the global median when unmeasured. */
function multipleFor(p: SnapshotProtocol, cal: Calibration): number {
  const hit = cal.categories.find((c) => c.category === (p.category ?? 'Uncategorised'));
  return hit ? hit.multiple : cal.global_median;
}

/** The model's arithmetic for one protocol. One function prices every row; no name is special. */
export function priceProtocol(p: SnapshotProtocol, asOf: string, cal: Calibration): { implied: number; parts: ModelParts } {
  const age = ageDays(p, asOf);
  const growthPct = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const growthAdj = clamp(1 + (growthPct / 100) * MODEL.growth_weight, MODEL.growth_adj_floor, MODEL.growth_adj_cap);
  const ageForMaturity = age ?? MODEL.unknown_age_days;
  const maturityAdj = MODEL.maturity_base + MODEL.maturity_range * (Math.min(Math.max(ageForMaturity, 0), MODEL.maturity_days) / MODEL.maturity_days);
  const breadthAdj = 1 + MODEL.breadth_step * Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_extra_chains);
  const multiple = multipleFor(p, cal);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthAdj * maturityAdj * breadthAdj));
  return {
    implied,
    parts: {
      category_multiple: multiple,
      growth_pct: Math.round(growthPct * 100) / 100,
      growth_adj: Math.round(growthAdj * 10_000) / 10_000,
      maturity_adj: Math.round(maturityAdj * 10_000) / 10_000,
      breadth_adj: Math.round(breadthAdj * 10_000) / 10_000,
      age_days: age,
    },
  };
}

/** How much a reader can lean on a row: size, track record and reported momentum together. */
function confidenceOf(p: SnapshotProtocol, age: number | null): 'High' | 'Medium' | 'Speculative' {
  let score = 0;
  if (p.tvl_usd >= 100_000_000) score += 2;
  else if (p.tvl_usd >= 25_000_000) score += 1;
  if (age !== null && age >= 730) score += 2;
  else if (age !== null && age >= 365) score += 1;
  if (p.change_7d !== null) score += 1;
  if (p.chains.length >= 3) score += 1;
  return score >= 5 ? 'High' : score >= 3 ? 'Medium' : 'Speculative';
}

// ---------------------------------------------------------------------------
// Farm plans. Every row carries a plan a reader can start today: the same
// playbook shape for every protocol, filled with that protocol's own chains,
// category and size, and with a cost and a time on every step. Plans are
// derived, never written per protocol by hand.
// ---------------------------------------------------------------------------

/** What one transaction costs on the chain a plan runs on, in plain words. */
function gasWords(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $4–18 of gas per transaction at normal load';
  if (c === 'solana') return 'well under a cent of fees per transaction';
  if (c === 'bsc' || c === 'bnb chain') return 'about $0.10–0.30 of gas per transaction';
  if (['arbitrum', 'base', 'optimism', 'zksync era', 'linea', 'scroll', 'mantle', 'blast', 'mode', 'taiko', 'polygon', 'avax', 'avalanche', 'fantom', 'sonic', 'gnosis', 'celo'].includes(c))
    return 'a few cents of gas per transaction';
  return 'low gas, usually under $0.50 per transaction';
}

/** A sensible farming size for the protocol's scale: big books reward depth, small ones presence. */
function sizeWords(tvl: number): string {
  if (tvl >= 250_000_000) return '$1,000–$5,000';
  if (tvl >= 50_000_000) return '$400–$1,500';
  if (tvl >= 10_000_000) return '$150–$600';
  return '$40–$200';
}

function chainList(p: SnapshotProtocol, n: number): string {
  return p.chains.slice(0, n).join(' and ') || 'its main chain';
}

/** The two core product actions of a plan, by what the protocol does. */
function coreActions(p: SnapshotProtocol): [string, string] {
  const cat = (p.category ?? '').toLowerCase();
  const size = sizeWords(p.tvl_usd);
  if (cat.includes('lending') || cat.includes('cdp')) {
    return [
      `Supply ${size} of a major asset (ETH or a stablecoin) as collateral on ${chainList(p, 1)}, then borrow 30–40% against it and repay within the week: one full lend–borrow–repay cycle, keeping the health factor above 1.6 at all times.`,
      `Repeat the cycle weekly and vary the assets you supply, so your history shows real use rather than one deposit: aim for 8–10 active weeks, and never let a position sit within 15% of its liquidation price.`,
    ];
  }
  if (cat.includes('dex') || cat.includes('aggregat') || cat.includes('swap')) {
    return [
      `Route your ordinary swaps through ${p.name} on ${chainList(p, 2)} instead of your usual venue: ${size} of volume a week across at least 3 different pairs, so the activity reads as trading, not wash volume.`,
      `Provide ${size} to one of its main liquidity pools for 4+ weeks and claim every fee or reward payout on schedule; concentrated ranges earn more but need a 10-minute check twice a week to stay in range.`,
    ];
  }
  if (cat.includes('deriv') || cat.includes('perp') || cat.includes('option') || cat.includes('futures')) {
    return [
      `Open small, hedged perpetual positions on ${chainList(p, 1)}: ${size} of margin, leverage at or under 3x, one long and one short across different assets so funding, not direction, is your main cost.`,
      `Trade on at least 3 separate days a week for 6–8 weeks and close every position you open; a steady record of round trips is what volume-based point systems count, and it caps your market risk.`,
    ];
  }
  if (cat.includes('bridge')) {
    return [
      `Bridge ${size} to a chain you actually use through ${p.name}, then bridge a similar amount back 1–2 weeks later: round trips in both directions, not one-way exits.`,
      `Spread crossings over 6+ weeks and vary the routes and assets; keep each crossing small enough that bridge fees and the wait stay under 1% of the amount moved.`,
    ];
  }
  if (cat.includes('staking') || cat.includes('restak')) {
    return [
      `Stake ${size} of ETH or the chain's native asset through ${p.name} on ${chainList(p, 1)} and hold the receipt token in the same wallet: most snapshots reward duration and balance, not transactions.`,
      `Put the receipt token to one careful second use (a low-risk vault or lending market that accepts it) and keep it there 6+ weeks; skip leveraged looping, which adds liquidation risk for little extra credit.`,
    ];
  }
  if (cat.includes('yield') || cat.includes('vault') || cat.includes('farm') || cat.includes('curator') || cat.includes('allocator')) {
    return [
      `Deposit ${size} into one of ${p.name}'s core vaults on ${chainList(p, 1)} and leave it compounding for at least 6 weeks; moving money in and out weekly reads as mercenary and earns less in most point systems.`,
      `Claim and re-deposit rewards on a fixed day each week (about 10 minutes), and add a second, smaller vault after week 3 so your history spans more than one strategy.`,
    ];
  }
  if (cat.includes('nft')) {
    return [
      `Make 2–3 real trades a week on ${chainList(p, 1)} — buy one item you would hold anyway, list one you own — with ${size} of total capital; wash-trading the same items between your own wallets is detectable and disqualifying.`,
      `Use one of the platform's lending or staking features with a small position for 4+ weeks, so your wallet shows more than marketplace flips.`,
    ];
  }
  if (cat.includes('launch') || cat.includes('pad')) {
    return [
      `Take part in one launch per month at the smallest tier (${size} total across the season) and hold what you receive for at least 2 weeks instead of selling on day one.`,
      `Complete every public task the launchpad lists for its own community (testnet trials, feedback forms, referrals you can genuinely make) as they appear; these are usually free and take under 30 minutes each.`,
    ];
  }
  return [
    `Use ${p.name}'s core product on ${chainList(p, 2)} with ${size} of capital at least twice a week for 6–10 weeks: real, repeated use of the main feature is the signal every points or snapshot system reads first.`,
    `Try each secondary feature once (a second market, a vault, a referral or a mobile flow) and keep a small balance parked in the product between sessions, so the wallet reads as a user, not a drive-by.`,
  ];
}

/** One protocol's farm plan: setup, two core actions, presence, and the risk rules. 5 steps. */
export function farmPlan(p: SnapshotProtocol): string[] {
  const main = p.chains[0] ?? 'its main chain';
  const [coreA, coreB] = coreActions(p);
  return [
    `Set up: use a wallet you control and fund it on ${main} (${gasWords(main)}). Start at ${p.name}'s official app only, bookmark it, and budget ${sizeWords(p.tvl_usd)} of working capital for this protocol. Setup takes about 20 minutes, once.`,
    coreA,
    coreB,
    `Show up like a user: vote in every governance or Snapshot poll ${p.name} runs (free, about 5 minutes each), join its community calls or quests when they run, and keep a simple log of your sessions — consistent weekly presence over 6–10 weeks is what separates farmers who qualify from one-day visitors.`,
    `Risk rules: never park more than 5% of your stack in one pre-token protocol, re-check its TVL weekly (it stands at $${Math.round(p.tvl_usd).toLocaleString('en-US')} in this snapshot), and withdraw if TVL falls 40% in a week or the team goes silent for a month — an airdrop is a bonus, never the reason to hold a bad position.`,
  ];
}

// ---------------------------------------------------------------------------
// Board assembly and the gate's own shape, checked before anything is wrote.
// ---------------------------------------------------------------------------

/** Parse and lightly validate the sealed snapshot document. */
export function parseSnapshot(text: string): Snapshot {
  const doc = JSON.parse(text) as Snapshot;
  if (!doc || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('snapshot: expected an object with protocols[] and watchlist[]');
  }
  return doc;
}

/** Build the ranked board and everything the dashboard renders. Deterministic in the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const cal = calibrate(snapshot.protocols);
  const watch = new Set(snapshot.watchlist);
  const pre = snapshot.protocols.filter(isPreToken);
  const candidates = pre.filter((p) => exclusionReason(p) === null);
  const excluded = pre
    .filter((p) => exclusionReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, reason: exclusionReason(p)! }));
  const priced = candidates.map((p) => {
    const { implied, parts } = priceProtocol(p, snapshot.as_of, cal);
    return { p, implied, parts };
  });
  // Rank by implied value; ties fall to TVL, then slug, so two runs write the same bytes.
  priced.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = priced.map((row, i) => ({
    rank: i + 1,
    slug: row.p.slug,
    name: row.p.name,
    category: row.p.category,
    chains: row.p.chains,
    tvl_usd: row.p.tvl_usd,
    change_7d: row.p.change_7d,
    listed_at: row.p.listed_at,
    token_status: 'pre-token',
    on_watchlist: watch.has(row.p.slug),
    confidence: confidenceOf(row.p, row.parts.age_days),
    implied_value_usd: row.implied,
    model: row.parts,
    farm_steps: farmPlan(row.p),
  }));
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl: p.tvl_usd > 0 ? Math.round((p.mcap_usd! / p.tvl_usd) * 10_000) / 10_000 : 0,
    }));
  const radar: RadarData = {
    meta: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      model_version: MODEL_VERSION,
      protocols: snapshot.protocols.length,
      pre_token: pre.length,
      watchlist: snapshot.watchlist.length,
      board_rows: board.length,
      global_median: cal.global_median,
      categories: cal.categories,
      constants: MODEL,
    },
    rows: board,
    live,
    excluded,
  };
  return { board, radar };
}

/** The gate's shape, checked in the program itself: null when the board is fit to hand in. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4_000) return `board holds ${board.length} rows, outside 100–4,000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `row ${i}: rank is ${row.rank}, expected ${i + 1}`;
    if (!slugs.has(row.slug)) return `row ${row.slug}: not a protocol in the snapshot`;
    if (seen.has(row.slug)) return `row ${row.slug}: slug appears twice`;
    seen.add(row.slug);
    if (!(row.implied_value_usd >= 1) || row.implied_value_usd > 100_000_000_000_000) return `row ${row.slug}: implied value out of range`;
    if (row.implied_value_usd > prev) return `row ${row.slug}: implied value rises as rank ascends`;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug}: ${row.farm_steps.length} farm steps, outside 3–12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug}: a farm step is ${len} characters, outside 20–600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist protocol ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data, as a script that sets window.RADAR. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
