/** Roulette / ladder helpers — deterministic once result indices are chosen. */

const WHEEL_COLORS = [
  '#fff4c2',
  '#ffe8f0',
  '#e8f0ff',
  '#e8fff0',
  '#fff0e0',
  '#f3e8ff',
  '#e0f7fa',
  '#fce4ec',
  '#fff8e1',
  '#efebe9',
];

function cryptoRandomInt(maxExclusive) {
  const max = Math.floor(maxExclusive);
  if (!Number.isFinite(max) || max <= 0) return 0;
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0xffffffff / max) * max;
    let x = 0;
    do {
      crypto.getRandomValues(buf);
      x = buf[0];
    } while (x >= limit);
    return x % max;
  }
  return Math.floor(Math.random() * max);
}

export function pickWeightedIndex(weights) {
  const list = (weights || []).map((w) => {
    const n = Number(w);
    return Number.isFinite(n) && n > 0 ? n : 0;
  });
  const total = list.reduce((a, b) => a + b, 0);
  if (!list.length || total <= 0) return 0;
  let r = cryptoRandomInt(Math.floor(total * 1000)) / 1000;
  for (let i = 0; i < list.length; i += 1) {
    r -= list[i];
    if (r < 0) return i;
  }
  return list.length - 1;
}

export function wheelColors(count) {
  const n = Math.max(0, Number(count) || 0);
  return Array.from({ length: n }, (_, i) => WHEEL_COLORS[i % WHEEL_COLORS.length]);
}

/** Cumulative degree ranges for weighted slices (0° = pointer/top going clockwise). */
export function wheelSegments(items) {
  const list = items || [];
  const total = list.reduce((s, it) => s + Math.max(1, Number(it.weight) || 1), 0) || 1;
  let cursor = 0;
  return list.map((it) => {
    const weight = Math.max(1, Number(it.weight) || 1);
    const sweep = (weight / total) * 360;
    const start = cursor;
    const end = cursor + sweep;
    const mid = start + sweep / 2;
    cursor = end;
    return { start, mid, end, sweep, label: it.label, weight };
  });
}

/** CSS degrees to rotate the wheel so segment mid lands under top pointer. */
export function spinDegreesForWinner(items, winnerIndex, turns = 5) {
  const segs = wheelSegments(items);
  const seg = segs[winnerIndex] || segs[0];
  if (!seg) return turns * 360;
  // Pointer is at top. Slice 0 starts at top and goes clockwise in our draw.
  // Rotating wheel CW by (360 - mid) brings mid to top.
  const align = (360 - seg.mid + 360) % 360;
  return turns * 360 + align;
}

export function buildRouletteResult(items) {
  const cleaned = (items || [])
    .slice(0, 10)
    .map((it) => ({
      label: String(it?.label || '').trim().slice(0, 40),
      weight: Math.max(1, Math.min(100, Math.round(Number(it?.weight) || 1))),
    }))
    .filter((it) => it.label);
  if (cleaned.length < 2) {
    throw new Error('룰렛 항목은 2~10개가 필요해요.');
  }
  const winnerIndex = pickWeightedIndex(cleaned.map((it) => it.weight));
  return {
    type: 'roulette',
    items: cleaned,
    winnerIndex,
  };
}

/**
 * Classic ladder: N tops, N bottoms, random horizontal bridges.
 * bridges[row][gap] = true means a bridge between column gap and gap+1 at that row.
 */
export function buildLadderResult(entries, exits) {
  const tops = (entries || [])
    .map((s) => String(s || '').trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, 10);
  if (tops.length < 2) throw new Error('사다리 참가자는 2명 이상이어야 해요.');
  let bottoms = (exits || [])
    .map((s) => String(s || '').trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, tops.length);
  if (bottoms.length !== tops.length) {
    throw new Error(`항목을 참가자 수(${tops.length}개)만큼 입력해 주세요.`);
  }

  const n = tops.length;
  const rows = Math.max(8, Math.min(16, n * 3 + 2));
  const bridges = [];
  for (let r = 0; r < rows; r += 1) {
    const row = [];
    let prev = false;
    for (let g = 0; g < n - 1; g += 1) {
      const place = !prev && cryptoRandomInt(2) === 1;
      row.push(place);
      prev = place;
    }
    // Ensure at least one bridge every few rows for visual interest
    if (!row.some(Boolean) && n > 1) {
      row[cryptoRandomInt(n - 1)] = true;
    }
    bridges.push(row);
  }

  const mapping = [];
  const paths = [];
  for (let start = 0; start < n; start += 1) {
    let col = start;
    const path = [{ row: -1, col }];
    for (let r = 0; r < rows; r += 1) {
      if (col > 0 && bridges[r][col - 1]) col -= 1;
      else if (col < n - 1 && bridges[r][col]) col += 1;
      path.push({ row: r, col });
    }
    mapping.push(col);
    paths.push(path);
  }

  return {
    type: 'ladder',
    entries: tops,
    exits: bottoms,
    rows,
    bridges,
    mapping,
    paths,
  };
}

export function parseGamePayload(body) {
  if (!body) return null;
  try {
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    if (!data || typeof data !== 'object') return null;
    if (data.type === 'roulette' || data.type === 'ladder' || data.type === 'poll') return data;
    return null;
  } catch {
    return null;
  }
}

export function buildPollPayload(question, options) {
  const q = String(question || '').trim().slice(0, 80);
  const opts = (options || [])
    .map((o) => String(o || '').trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 5);
  if (!q) throw new Error('투표 질문을 입력해 주세요.');
  if (opts.length < 2) throw new Error('투표 선택지는 2~5개가 필요해요.');
  return {
    type: 'poll',
    question: q,
    options: opts,
  };
}
