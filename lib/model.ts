// Token radar value model (Node 22, standard library only, erasable TypeScript).
//
// The idea in one line: a protocol with no token is priced the way the market already prices its
// peers. For every category the snapshot itself tells us what traded tokens are worth per dollar of
// TVL (market cap / TVL of the protocols that do record a token). A pre-token protocol's implied
// launch value is its TVL times that peer multiple, adjusted for its 7-day TVL momentum, for how long
// it has run without a token, and for how many chains it already lives on. No protocol name is
// hardcoded anywhere: every number comes from the snapshot's ten fields.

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

/** Every tunable constant of the model, in one place, shipped to the dashboard as-is. */
export const MODEL = {
  version: 'peer-multiple-2',
  // Peer multiple: log-space median of mcap/TVL in the category, shrunk toward the global median.
  shrink_k: 4,
  multiple_floor: 0.03,
  multiple_cap: 1.0,
  // Momentum: 1 + weight * ln(1 + change_7d/100), change clamped to [-50, +100] %.
  growth_weight: 0.6,
  growth_clamp: [-50, 100] as [number, number],
  growth_mult_range: [0.6, 1.4] as [number, number],
  // Time without a token (days since DefiLlama began tracking it).
  age_unknown_days: 365,
  // Breadth: +4% per extra chain, up to 6 chains.
  breadth_step: 0.04,
  breadth_max_chains: 6,
  // Farming economics (assumptions, stated on the page).
  airdrop_share: 0.08, // share of the launch value usually set aside for the community drop
  farm_days: 90, // the farming window a plan budgets for
};

/** Gas per transaction by chain, in US dollars: rough late-2026 figures, an assumption the page states. */
const GAS_USD: Record<string, number> = {
  Ethereum: 2.5, Bitcoin: 1.5, Solana: 0.01, Arbitrum: 0.05, Base: 0.03, Optimism: 0.04, Polygon: 0.02,
  Binance: 0.08, Avalanche: 0.05, Sui: 0.01, Aptos: 0.01, Sonic: 0.02, Hyperliquid: 0.02, 'Hyperliquid L1': 0.02,
  TON: 0.03, Tron: 0.5, Bittensor: 0.01, Plume: 0.02, Linea: 0.04, Scroll: 0.05, 'zkSync Era': 0.05,
  Mantle: 0.03, Monad: 0.02, Ink: 0.02, Plasma: 0.01, 'Robinhood Chain': 0.02, Berachain: 0.02, Unichain: 0.02, Katana: 0.02, Stellar: 0.01, Near: 0.01, Cardano: 0.2,
};
const GAS_DEFAULT_USD = 0.2;
const NO_APPROVE = new Set(['Solana', 'Sui', 'Aptos', 'Bitcoin', 'TON', 'Near', 'Stellar', 'Cardano', 'Bittensor']);

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const DERIVATIVE_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

export type Status = 'pre-token' | 'parent-token' | 'trades';

/** How the snapshot records a protocol's token. */
export function tokenStatus(p: SnapshotProtocol): Status {
  if (p.gecko_id === null && p.symbol === null) return 'pre-token';
  if (p.gecko_id === null) return 'parent-token'; // a ticker but no token of its own: a product of a protocol that trades
  return 'trades';
}

/** Why a pre-token protocol is left off the board, or null when it is a candidate. */
export function exclusion(p: SnapshotProtocol): string | null {
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return `category ${p.category} wraps a token that trades`;
  if (VERSIONED.test(p.name)) return 'versioned deployment of another protocol';
  if (DERIVATIVE_WORD.test(p.name)) return 'wrapped or staked product';
  if (EXCHANGE_PREFIX.test(p.name)) return "an exchange's product";
  return null;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const d = (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(d) ? Math.max(0, Math.round(d)) : null;
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export interface PeerMultiple { category: string; comps: number; median: number; multiple: number; peers: string[] }

/** Peer multiples from the snapshot: what traded tokens are worth per dollar of TVL, per category. */
export function peerMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, PeerMultiple> } {
  const traded = snapshot.protocols.filter((p) => tokenStatus(p) === 'trades' && (p.mcap_usd ?? 0) > 0 && p.tvl_usd > 0);
  const logs = traded.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const globalLog = median(logs);
  const groups = new Map<string, SnapshotProtocol[]>();
  for (const p of traded) {
    const c = p.category ?? 'Uncategorised';
    groups.set(c, [...(groups.get(c) ?? []), p]);
  }
  const byCategory = new Map<string, PeerMultiple>();
  const cats = new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorised'));
  for (const c of [...cats].sort()) {
    const peers = groups.get(c) ?? [];
    const n = peers.length;
    const catLog = n > 0 ? median(peers.map((p) => Math.log(p.mcap_usd! / p.tvl_usd))) : globalLog;
    const k = MODEL.shrink_k;
    const shrunk = Math.exp((n * catLog + k * globalLog) / (n + k));
    byCategory.set(c, {
      category: c,
      comps: n,
      median: round(Math.exp(catLog), 4),
      multiple: round(clamp(shrunk, MODEL.multiple_floor, MODEL.multiple_cap), 4),
      peers: peers.sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 5).map((p) => p.slug),
    });
  }
  return { global: round(Math.exp(globalLog), 4), byCategory };
}

const round = (x: number, d: number): number => Math.round(x * 10 ** d) / 10 ** d;

export function growthMult(change: number | null): number {
  const g = clamp(change ?? 0, MODEL.growth_clamp[0], MODEL.growth_clamp[1]);
  return round(clamp(1 + MODEL.growth_weight * Math.log(1 + g / 100), MODEL.growth_mult_range[0], MODEL.growth_mult_range[1]), 4);
}

/**
 * Time without a token. Fresh listings are unproven (0.75); the 6 to 18 month stretch is where
 * points programmes usually convert into a token (1.2); past three years without a token the odds
 * of one fade (down to 0.6).
 */
export function ageMult(age: number | null): number {
  const a = age ?? MODEL.age_unknown_days;
  let m: number;
  if (a < 30) m = 0.75;
  else if (a < 180) m = 0.75 + ((a - 30) / 150) * 0.45;
  else if (a <= 540) m = 1.2;
  else if (a <= 1460) m = 1.2 - ((a - 540) / 920) * 0.5;
  else m = Math.max(0.6, 0.7 - (a - 1460) / 3650);
  return round(m, 4);
}

export function breadthMult(chains: number): number {
  return round(1 + MODEL.breadth_step * (Math.min(Math.max(chains, 1), MODEL.breadth_max_chains) - 1), 4);
}

export interface FarmStep { text: string; cost_usd: number; minutes: number }

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  // Extra keys (the gate allows them): the model's working, so the page and the code agree.
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  watchlist: boolean;
  peer_multiple: number;
  peer_comps: number;
  growth_mult: number;
  age_mult: number;
  breadth_mult: number;
  airdrop_pool_usd: number;
  per_1k_usd: number;
  confidence: 'high' | 'medium' | 'low';
  farm_chain: string;
  plan: FarmStep[];
  plan_cost_usd: number;
  plan_minutes: number;
}

/**
 * The chain a plan uses: the first DefiLlama lists (it lists the largest TVL first). When that is
 * Ethereum and one of the next two is a cheaper chain we know the gas of, the plan moves there.
 */
function planChain(chains: string[]): string {
  const first = chains[0] ?? 'Ethereum';
  if (first !== 'Ethereum') return first;
  return chains.slice(1, 3).find((c) => (GAS_USD[c] ?? Infinity) < 0.5) ?? first;
}

const usd = (x: number): string => (x >= 100 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toFixed(2)}`);

type Family = 'dex' | 'lend' | 'vault' | 'perp' | 'rwa' | 'stake' | 'chain' | 'other';

function family(category: string | null): Family {
  const c = (category ?? '').toLowerCase();
  if (/dex|liquidity|amm/.test(c)) return 'dex';
  if (/lend|cdp|collateral|borrow/.test(c)) return 'lend';
  if (/derivative|perp|options|prediction|basis/.test(c)) return 'perp';
  if (/rwa|real world|treasur/.test(c)) return 'rwa';
  if (/restak|staking pool|validator/.test(c)) return 'stake';
  if (/^chain$|rollup|layer/.test(c)) return 'chain';
  if (/curator|allocator|yield|vault|farm|index|stablecoin|cedefi|governance|insurance/.test(c)) return 'vault';
  return 'other';
}

/** A concrete plan: what to do, on which chain, what it costs and how long it takes. */
export function farmPlan(p: SnapshotProtocol, perK: number, change: number | null): { chain: string; steps: FarmStep[] } {
  const chain = planChain(p.chains);
  const gas = GAS_USD[chain] ?? GAS_DEFAULT_USD;
  const bridgeCost = chain === 'Ethereum' ? 2 : chain === 'Solana' || chain === 'Bitcoin' ? 3 : 1.5;
  const days = MODEL.farm_days;
  const name = p.name;
  const fam = family(p.category);
  const tx = NO_APPROVE.has(chain) ? '1 tx' : '2 tx: approve + deposit';
  const steps: FarmStep[] = [];
  steps.push({
    text: `Check first: DefiLlama records no token for ${name}. Open its official app and docs (reach them from DefiLlama's protocol page, never from ads or DMs) and confirm there is no live token and whether a points or season programme runs. 10 minutes, free.`,
    cost_usd: 0, minutes: 10,
  });
  steps.push({
    text: `Fund a fresh wallet on ${chain} with stablecoins (USDC) plus about ${usd(Math.max(gas * 8, 1))} of gas. ${chain === 'Ethereum' ? 'Withdraw straight from an exchange (about $1-3 fee), 5-15 minutes.' : `Bridge cost about ${usd(bridgeCost)}, 5-15 minutes.`}`,
    cost_usd: round(bridgeCost + gas * 8, 2), minutes: 15,
  });
  const action: Record<Family, string> = {
    dex: `Provide liquidity in ${name}'s deepest stable or blue-chip pool on ${chain} (${tx}, about ${usd(gas * 2)}). Prefer a wide or full range so the position stays in range without rebalancing; swap through the pool weekly as well, since volume is usually counted.`,
    lend: `Supply USDC to ${name} on ${chain} (${tx}, about ${usd(gas * 2)}). If the programme counts borrows, borrow up to 30% of the supply and re-supply once; never loop past a 50% loan-to-value.`,
    vault: `Deposit USDC into ${name}'s largest curated vault on ${chain} (${tx}, about ${usd(gas * 2)}). Pick the vault with the longest track record, not the highest APY, and note its withdrawal delay before you deposit.`,
    perp: `Open a small delta-neutral position on ${name} on ${chain}: deposit USDC as margin (2 tx, about ${usd(gas * 2)}) and trade at 1-2x leverage with tight size; volume and open interest are what such programmes usually reward, and fees run about 0.05-0.1% of volume.`,
    rwa: `Complete ${name}'s onboarding (KYC can take 1-3 days), then subscribe with USDC on ${chain} (2 tx, about ${usd(gas * 2)}). Check the minimum ticket and the redemption window before you send funds.`,
    stake: `Stake or delegate through ${name} on ${chain} (2 tx, about ${usd(gas * 2)}). Note the unbonding period: it is your exit time if the plan has to stop early.`,
    chain: `Bridge to ${name} and use it the way its early users do: hold the native stablecoin, make one swap and one deposit in its largest app each week (about ${usd(gas * 6)} a week in gas).`,
    other: `Use ${name}'s main product on ${chain} with USDC (2 tx, about ${usd(gas * 2)}), the action its docs say the programme counts.`,
  };
  steps.push({ text: action[fam], cost_usd: round(gas * 2, 2), minutes: fam === 'rwa' ? 1440 : 20 });
  const weeks = Math.round(days / 7);
  steps.push({
    text: `Hold for ${days} days and check in once a week (${weeks} visits, 5 minutes each): claim any points, keep the position in range. At this board's implied value every $1,000 held earns about ${usd(perK)} if ${Math.round(MODEL.airdrop_share * 100)}% of the launch goes to depositors pro rata.`,
    cost_usd: round(gas * weeks * 0.5, 2), minutes: weeks * 5,
  });
  const trend = change === null ? 'unreported' : `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`;
  steps.push({
    text: `Exit rule: withdraw (about ${usd(gas * 2)}, 10 minutes plus any queue) if TVL falls more than 30% in a week, if the protocol pauses withdrawals, or once a token is claimable. TVL moved ${trend} in the snapshot's last 7 days.`,
    cost_usd: round(gas * 2, 2), minutes: 10,
  });
  steps.push({
    text: `Size: start with $1,000 and keep it under 1% of your net worth; the airdrop is not promised and the deposit carries smart-contract risk. Opportunity cost of $1,000 for ${days} days at a 4% stablecoin rate is about ${usd((1000 * 0.04 * days) / 365)}.`,
    cost_usd: round((1000 * 0.04 * days) / 365, 2), minutes: 0,
  });
  return { chain, steps };
}

export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null;
  change_7d: number | null; symbol: string | null; status: Status; mcap_tvl: number | null; model_usd: number | null;
}

export interface Radar {
  as_of: string; source: string; floor_usd: number; model: typeof MODEL; generated_by: string;
  counts: { protocols: number; watchlist: number; board: number; early: number; live: number; excluded: number; parent: number };
  global_multiple: number;
  multiples: PeerMultiple[];
  rows: BoardRow[];
  live: LiveRow[];
  backtest: { n: number; median_ratio: number; within_3x: number };
}

/** Score every candidate, rank by implied value, and set the protocols whose token trades aside. */
export function buildRadar(snapshot: Snapshot): Radar {
  const { global, byCategory } = peerMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const candidates = snapshot.protocols.filter((p) => watch.has(p.slug) || (tokenStatus(p) === 'pre-token' && exclusion(p) === null));
  const scored = candidates.map((p) => {
    const peer = byCategory.get(p.category ?? 'Uncategorised')!;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const gm = growthMult(p.change_7d);
    const am = ageMult(age);
    const bm = breadthMult(p.chains.length);
    const implied = Math.max(1, Math.round(p.tvl_usd * peer.multiple * gm * am * bm));
    const pool = Math.round(implied * MODEL.airdrop_share);
    const perK = round((pool * 1000) / p.tvl_usd, 2);
    const plan = farmPlan(p, perK, p.change_7d);
    const confidence: BoardRow['confidence'] = peer.comps >= 5 && age !== null ? 'high' : peer.comps >= 2 ? 'medium' : 'low';
    return {
      slug: p.slug, name: p.name, rank: 0, implied_value_usd: implied,
      farm_steps: plan.steps.map((s) => s.text),
      category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, age_days: age, listed_at: p.listed_at,
      watchlist: watch.has(p.slug), peer_multiple: peer.multiple, peer_comps: peer.comps,
      growth_mult: gm, age_mult: am, breadth_mult: bm, airdrop_pool_usd: pool, per_1k_usd: perK, confidence,
      farm_chain: plan.chain, plan: plan.steps,
      plan_cost_usd: round(plan.steps.reduce((s, x) => s + x.cost_usd, 0), 2),
      plan_minutes: plan.steps.reduce((s, x) => s + x.minutes, 0),
    } satisfies BoardRow;
  });
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  scored.forEach((r, i) => (r.rank = i + 1));

  // The other side of the board: protocols whose token (or parent's token) already trades.
  const live: LiveRow[] = snapshot.protocols
    .filter((p) => tokenStatus(p) !== 'pre-token')
    .map((p) => {
      const peer = byCategory.get(p.category ?? 'Uncategorised')!;
      const model = Math.round(p.tvl_usd * peer.multiple * growthMult(p.change_7d) * ageMult(ageDays(snapshot.as_of, p.listed_at)) * breadthMult(p.chains.length));
      return {
        slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
        symbol: p.symbol, status: tokenStatus(p), mcap_tvl: p.mcap_usd && p.tvl_usd ? round(p.mcap_usd / p.tvl_usd, 3) : null, model_usd: model,
      };
    })
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);

  // Backtest: how far the model lands from the real market cap of tokens that trade.
  const ratios = live.filter((l) => l.status === 'trades' && (l.mcap_usd ?? 0) > 0 && (l.model_usd ?? 0) > 0).map((l) => l.mcap_usd! / l.model_usd!);
  const backtest = {
    n: ratios.length,
    median_ratio: round(median(ratios), 3),
    within_3x: round(ratios.filter((r) => r >= 1 / 3 && r <= 3).length / Math.max(1, ratios.length), 3),
  };
  const preToken = snapshot.protocols.filter((p) => tokenStatus(p) === 'pre-token');
  return {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, model: MODEL, generated_by: 'main.ts buildRadar',
    counts: {
      protocols: snapshot.protocols.length, watchlist: snapshot.watchlist.length, board: scored.length,
      early: scored.filter((r) => !r.watchlist).length, live: live.length,
      excluded: preToken.filter((p) => exclusion(p) !== null && !watch.has(p.slug)).length,
      parent: live.filter((l) => l.status === 'parent-token').length,
    },
    global_multiple: global,
    multiples: [...byCategory.values()].filter((m) => scored.some((r) => (r.category ?? 'Uncategorised') === m.category)).sort((a, b) => b.multiple - a.multiple),
    rows: scored, live, backtest,
  };
}

export function parseSnapshot(text: string): Snapshot {
  const s = JSON.parse(text) as Snapshot;
  if (typeof s.as_of !== 'string' || !Array.isArray(s.protocols) || !Array.isArray(s.watchlist)) throw new Error('snapshot: missing as_of, protocols or watchlist');
  for (const p of s.protocols) {
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Array.isArray(p.chains)) throw new Error(`snapshot: malformed protocol ${JSON.stringify(p).slice(0, 80)}`);
  }
  return s;
}

/** The gate's rules, checked before anything is written. */
export function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board has ${rows.length} rows, needs 100 to 4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (!known.has(r.slug)) return `unknown slug ${r.slug}`;
    if (seen.has(r.slug)) return `duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `rank ${r.rank} at position ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return `bad implied value for ${r.slug}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `implied value rises at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} farm step of ${s.trim().length} chars`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist slug ${w} missing`;
  return null;
}

export function dataScript(radar: Radar): string {
  return `// Written by main.ts from the sealed snapshot. Do not edit.\nwindow.RADAR = ${JSON.stringify(radar)};\n`;
}
