// Launch Radar model (launch-radar-2).
//
// Reads a DefiLlama snapshot of protocols, keeps the ones that record no
// token yet and are genuine launch candidates, and prices each candidate
// from the multiples the snapshot's own already-launched protocols trade
// at: implied value = TVL x category multiple x growth adjustment x
// maturity adjustment x breadth adjustment. Pure functions only: the
// same snapshot always produces the same board.

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

export type Confidence = 'High' | 'Medium' | 'Speculative';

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
  confidence: Confidence;
  implied_value_usd: number;
  category_multiple: number;
  growth_pct: number;
  growth_adj: number;
  maturity_adj: number;
  breadth_adj: number;
  age_days: number | null;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number | null;
}

export interface ExcludedRow {
  slug: string;
  name: string;
  tvl_usd: number;
  reason: string;
}

export interface CategoryMultiple {
  category: string;
  launched: number;
  raw_median: number;
  multiple: number;
}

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
    categories: number;
    constants: Record<string, number>;
  };
  rows: BoardRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
  multiples: CategoryMultiple[];
}

export const MODEL_VERSION = 'launch-radar-2';

const CONSTANTS: Record<string, number> = {
  shrink_prior: 4,
  multiple_min: 0.04,
  multiple_max: 4,
  growth_weight: 0.4,
  growth_clamp_min: -50,
  growth_clamp_max: 150,
  growth_adj_min: 0.55,
  growth_adj_max: 1.6,
  maturity_base: 0.72,
  maturity_span: 0.5,
  maturity_default_age_days: 300,
  maturity_cap_days: 1460,
  breadth_per_extra_chain: 0.025,
  breadth_max_extra_chains: 6,
};

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round4 = (x: number): number => Math.round(x * 10000) / 10000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A protocol records no token when the snapshot carries neither a gecko id nor a symbol for it. */
export function isPreToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Why a pre-token record is not a launch candidate, or null when it is one.
 * Mirrors the snapshot watchlist's own exclusions: wrapped, staked or
 * bridged products of tokens that already trade, exchange house products,
 * and re-releases of a protocol that already shipped a version.
 */
export function exclusionReason(p: Protocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) {
    return `category ${p.category}: a wrapped, staked or bridged product of a token that already trades, or an exchange's own venue`;
  }
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) {
    return 'name marks it as a wrapped or staked product of a token that already trades';
  }
  if (/ (V2|v2|2\.0)$/.test(p.name)) {
    return 'name ends in a version marker: a re-release of a protocol that already shipped';
  }
  for (const exchange of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(exchange)) {
      return `name begins with ${exchange}: an exchange's own product, not an independent launch candidate`;
    }
  }
  return null;
}

export interface Calibration {
  global_median: number;
  table: CategoryMultiple[];
  multipleOf: Map<string, number>;
}

/**
 * Measure mcap/TVL on the snapshot's tokenised protocols (mcap and TVL
 * both positive). Each category's multiple is its median ratio shrunk
 * toward the global median with a prior of 4, clamped to [0.04, 4] and
 * rounded to 4 decimals, so a category with one loud member cannot set
 * its own price.
 */
export function calibrate(protocols: Protocol[]): Calibration {
  const launched = protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const globalRaw = median(launched.map((p) => (p.mcap_usd as number) / p.tvl_usd));
  const global_median = round4(globalRaw);

  const byCategory = new Map<string, number[]>();
  for (const p of launched) {
    if (p.category === null) continue;
    const list = byCategory.get(p.category) ?? [];
    list.push((p.mcap_usd as number) / p.tvl_usd);
    byCategory.set(p.category, list);
  }

  const table: CategoryMultiple[] = [];
  const multipleOf = new Map<string, number>();
  for (const category of [...byCategory.keys()].sort()) {
    const ratios = byCategory.get(category) as number[];
    const raw = median(ratios);
    const shrunk = (ratios.length * raw + CONSTANTS.shrink_prior * globalRaw) / (ratios.length + CONSTANTS.shrink_prior);
    const multiple = round4(clamp(shrunk, CONSTANTS.multiple_min, CONSTANTS.multiple_max));
    table.push({ category, launched: ratios.length, raw_median: round4(raw), multiple });
    multipleOf.set(category, multiple);
  }
  return { global_median, table, multipleOf };
}

function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const listed = Date.parse(`${listedAt}T00:00:00Z`);
  const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
  if (Number.isNaN(listed) || Number.isNaN(asOfMs)) return null;
  return Math.floor((asOfMs - listed) / 86400000);
}

export interface Priced {
  implied_value_usd: number;
  category_multiple: number;
  growth_pct: number;
  growth_adj: number;
  maturity_adj: number;
  breadth_adj: number;
  age_days: number | null;
}

/** Price one candidate. The parts are rounded to 4 decimals first, so the arithmetic a reader checks on the page reproduces the implied value exactly. */
export function priceProtocol(p: Protocol, calibration: Calibration, asOf: string): Priced {
  const category_multiple =
    p.category !== null && calibration.multipleOf.has(p.category)
      ? (calibration.multipleOf.get(p.category) as number)
      : calibration.global_median;

  const growth_pct = clamp(p.change_7d ?? 0, CONSTANTS.growth_clamp_min, CONSTANTS.growth_clamp_max);
  const growth_adj = round4(
    clamp(1 + (growth_pct / 100) * CONSTANTS.growth_weight, CONSTANTS.growth_adj_min, CONSTANTS.growth_adj_max),
  );

  const age_days = ageInDays(p.listed_at, asOf);
  const effectiveAge = Math.min(age_days ?? CONSTANTS.maturity_default_age_days, CONSTANTS.maturity_cap_days);
  const maturity_adj = round4(CONSTANTS.maturity_base + (CONSTANTS.maturity_span * effectiveAge) / CONSTANTS.maturity_cap_days);

  const breadth_adj = round4(
    1 + CONSTANTS.breadth_per_extra_chain * Math.min(Math.max(p.chains.length - 1, 0), CONSTANTS.breadth_max_extra_chains),
  );

  const implied_value_usd = Math.max(1, Math.round(p.tvl_usd * category_multiple * growth_adj * maturity_adj * breadth_adj));
  return { implied_value_usd, category_multiple, growth_pct, growth_adj, maturity_adj, breadth_adj, age_days };
}

/** Confidence from evidence, not enthusiasm: size, age, reported momentum, reach. */
export function confidence(p: Protocol, ageDays: number | null): Confidence {
  let score = 0;
  if (p.tvl_usd >= 100000000) score += 2;
  else if (p.tvl_usd >= 25000000) score += 1;
  if (ageDays !== null && ageDays >= 730) score += 2;
  else if (ageDays !== null && ageDays >= 365) score += 1;
  if (p.change_7d !== null) score += 1;
  if (p.chains.length >= 3) score += 1;
  if (score >= 5) return 'High';
  if (score >= 3) return 'Medium';
  return 'Speculative';
}

// ---------------------------------------------------------------- farm plans

const CHEAP_GAS_CHAINS = new Set([
  'Arbitrum', 'Optimism', 'Base', 'Polygon', 'Avalanche', 'Linea', 'Scroll', 'zkSync Era',
  'Mantle', 'Mode', 'Blast', 'Taiko', 'Zora', 'Unichain', 'Ink', 'Soneium', 'xDai', 'Celo',
  'Fantom', 'Sonic', 'Metis', 'Boba', 'Moonbeam', 'Moonriver', 'Aurora', 'Near', 'Aptos',
  'Sui', 'Tron', 'Cronos', 'Kava', 'Berachain', 'Monad', 'Hyperliquid L1', 'Sei', 'Starknet',
  'Fuel', 'Eclipse', 'Gnosis', 'Fraxtal', 'Manta', 'Lisk', 'World Chain', 'X Layer', 'Katana',
]);

function gasPhrase(chain: string): string {
  if (chain === 'Ethereum') return 'about $4–18 of gas per transaction at normal load';
  if (chain === 'Solana') return 'well under a cent';
  if (chain === 'BSC') return 'about $0.10–0.30';
  if (CHEAP_GAS_CHAINS.has(chain)) return 'a few cents';
  return 'low gas, usually under $0.50';
}

function capitalTier(tvl: number): string {
  if (tvl >= 250000000) return '$1,000–$5,000';
  if (tvl >= 50000000) return '$400–$1,500';
  if (tvl >= 10000000) return '$150–$600';
  return '$40–$200';
}

type Playbook = 'lending' | 'dexs' | 'derivatives' | 'bridge' | 'staking' | 'yield' | 'nft' | 'launchpad' | 'generic';

function playbookFor(category: string | null): Playbook {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lending') || c.startsWith('cdp') || c.includes('collateral')) return 'lending';
  if (c.includes('dex') || c.includes('aggregator')) return 'dexs';
  if (c.includes('derivative') || c.includes('perps') || (c.includes('option') && !c.includes('vault'))) return 'derivatives';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('staking') || c.includes('restaking')) return 'staking';
  if (c.includes('yield') || c.includes('vault') || c.includes('curator') || c.includes('allocator')) return 'yield';
  if (c.includes('nft')) return 'nft';
  if (c.includes('launchpad')) return 'launchpad';
  return 'generic';
}

function coreSteps(kind: Playbook, name: string, chain: string): [string, string] {
  switch (kind) {
    case 'lending':
      return [
        `Supply collateral in ${name}'s core market on ${chain} — a mainstream asset the market already prices well — and leave it supplied for at least six weeks, so the position reads as real usage rather than a drive-by deposit.`,
        `Borrow 30–40% against that collateral, keep the health factor above 1.6 at all times, and repay in weekly cycles rather than one lump sum; a dozen clean borrow–repay rounds over six or more weeks builds the usage record.`,
      ];
    case 'dexs':
      return [
        `Route your ordinary swaps through ${name} on ${chain} instead of your usual venue: at least three different pairs a week, in normal sizes, spread across the week rather than batched into a single hour.`,
        `Provide liquidity to one of ${name}'s main pools and keep the position open for four or more weeks, rebalancing only when the range or the pool's volume moves; steady LP time matters more than a large, short-lived position.`,
      ];
    case 'derivatives':
      return [
        `Open small hedged positions on ${name} — for example a long and a short that mostly offset — at no more than 3x leverage, sized so a liquidation would be an annoyance, not a loss that matters.`,
        `Run round trips about three days a week: open, hold for some hours, close, and record the fees paid. Consistent modest flow over six or more weeks is the pattern; never chase size just to look important.`,
      ];
    case 'bridge':
      return [
        `Bridge a working amount to ${chain} through ${name}, then bridge it back a few days later; repeat the round trip in both directions, so the route is used the way a real user uses it.`,
        `Spread the round trips over six or more weeks — roughly one a week in alternating directions — and vary the amount modestly each time instead of moving the same sum on a fixed schedule.`,
      ];
    case 'staking':
      return [
        `Stake a working amount through ${name} on ${chain} and hold the receipt token in the same wallet; an unbroken hold of six or more weeks is the clearest signal a staking protocol can ask for.`,
        `Make one careful second use of the receipt token — for example as collateral in a conservative market — only if you fully understand the added risk, and unwind it well before any unstaking window closes.`,
      ];
    case 'yield':
      return [
        `Deposit into one of ${name}'s core vaults on ${chain} and leave the position untouched for six or more weeks; a vault position that simply stays is exactly the behaviour curators reward.`,
        `Claim and re-deposit any rewards about once a week (roughly 10 minutes), and after week 3 split a smaller second deposit into another of ${name}'s vaults, so your activity spans more than one strategy.`,
      ];
    case 'nft':
      return [
        `Make 2–3 real trades a week on ${name} — buy pieces you would happily keep and list at honest prices — and never wash-trade with your own wallets, which marketplaces detect and discount.`,
        `Use ${name}'s secondary features as a normal collector would: place bids, accept a fair offer now and then, and keep a small balance parked on the platform between trades over six or more weeks.`,
      ];
    case 'launchpad':
      return [
        `Take part in at most one launch a month on ${name}, at its smallest tier, and only in projects you have actually read about; a launchpad record of considered picks reads better than raw volume.`,
        `Complete the public tasks each launch asks for — the allowlist steps, the community posts, the holding periods — in full and on time, and keep the resulting position rather than flipping it on day one.`,
      ];
    default:
      return [
        `Use ${name}'s core product on ${chain} twice a week for 6–10 weeks, in the size your step-1 budget allows: real, repeated use of the main feature is the activity a launch snapshot is most likely to count.`,
        `Try each secondary feature ${name} offers at least once — the settings, the referral or points page, the smaller markets — and keep a small balance parked in the protocol between sessions.`,
      ];
  }
}

/** A five-step plan a reader could actually follow, with costs and times stated. */
export function farmPlan(p: Protocol): string[] {
  const chain = p.chains[0] ?? 'Ethereum';
  const setup =
    `Set up a wallet you control (a fresh address is fine) and fund it on ${chain}, where gas runs ${gasPhrase(chain)} per transaction. ` +
    `Open ${p.name} only from its official app, bookmark it, and put ${capitalTier(p.tvl_usd)} of working capital in play; the setup takes about 20 minutes, once.`;
  const [core1, core2] = coreSteps(playbookFor(p.category), p.name, chain);
  const presence =
    `Show up between sessions: vote in ${p.name}'s governance or Snapshot polls when they open (free, about 5 minutes each), join its community calls and quests, and keep a simple session log of dates, actions and amounts. ` +
    `Steady weekly presence over 6–10 weeks counts for more than one large deposit.`;
  const risk =
    `Cap the risk: never more than 5% of your stack in ${p.name} or any one pre-token protocol. Re-check its TVL weekly — it stood at $${String(Math.round(p.tvl_usd)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} in this snapshot — and withdraw if TVL falls 40% in a week or the team goes silent for a month.`;
  return [setup, core1, core2, presence, risk];
}

// ---------------------------------------------------------------- the board

export function buildBoard(snapshot: Snapshot): RadarData {
  const calibration = calibrate(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const preToken = snapshot.protocols.filter(isPreToken);

  const candidates = preToken.filter((p) => exclusionReason(p) === null);
  const priced = candidates.map((p) => ({ p, priced: priceProtocol(p, calibration, snapshot.as_of) }));
  priced.sort((a, b) => {
    if (b.priced.implied_value_usd !== a.priced.implied_value_usd) return b.priced.implied_value_usd - a.priced.implied_value_usd;
    if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
    return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
  });

  const rows: BoardRow[] = priced.map(({ p, priced: pr }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: [...p.chains],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    token_status: 'pre-token',
    on_watchlist: watchlist.has(p.slug),
    confidence: confidence(p, pr.age_days),
    implied_value_usd: pr.implied_value_usd,
    category_multiple: pr.category_multiple,
    growth_pct: pr.growth_pct,
    growth_adj: pr.growth_adj,
    maturity_adj: pr.maturity_adj,
    breadth_adj: pr.breadth_adj,
    age_days: pr.age_days,
    farm_steps: farmPlan(p),
  }));

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => {
      const d = (b.mcap_usd as number) - (a.mcap_usd as number);
      if (d !== 0) return d;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    })
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      mcap_tvl: p.tvl_usd > 0 ? round4((p.mcap_usd as number) / p.tvl_usd) : null,
    }));

  const excluded: ExcludedRow[] = preToken
    .map((p) => ({ p, reason: exclusionReason(p) }))
    .filter((x): x is { p: Protocol; reason: string } => x.reason !== null)
    .sort((a, b) => {
      if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
      return a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0;
    })
    .map(({ p, reason }) => ({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, reason }));

  return {
    meta: {
      as_of: snapshot.as_of,
      source: snapshot.source,
      floor_usd: snapshot.floor_usd,
      model_version: MODEL_VERSION,
      protocols: snapshot.protocols.length,
      pre_token: preToken.length,
      watchlist: snapshot.watchlist.length,
      board_rows: rows.length,
      global_median: calibration.global_median,
      categories: calibration.table.length,
      constants: { ...CONSTANTS },
    },
    rows,
    live,
    excluded,
    multiples: calibration.table,
  };
}

/** Null when the board is fit for the gate; otherwise a sentence naming the first problem. */
export function boardIssue(board: { rows: BoardRow[] }, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, outside 100–4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    const row = byRank[i];
    if (row.rank !== i + 1) return `ranks are not exactly 1..N: rank ${row.rank} sits at position ${i + 1}`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (!known.has(row.slug)) return `slug ${row.slug} is not one of the snapshot's protocols`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) return `row ${row.slug} has an implied value under 1`;
    if (i > 0 && row.implied_value_usd > byRank[i - 1].implied_value_usd) return `implied value rises at rank ${row.rank} (${row.slug})`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} has ${row.farm_steps.length} farm steps, outside 3–12`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} has a farm step of ${len} characters, outside 20–600`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}

/** The dashboard's data file: one global, assigned once. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
