/** Roulette / ladder helpers — deterministic once result indices are chosen. */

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
  if (tops.length < 2) throw new Error('사다리 참가자는 2~10명이 필요해요.');
  let bottoms = (exits || [])
    .map((s) => String(s || '').trim().slice(0, 20))
    .filter(Boolean)
    .slice(0, tops.length);
  while (bottoms.length < tops.length) bottoms.push(`${bottoms.length + 1}`);
  bottoms = bottoms.slice(0, tops.length);

  const n = tops.length;
  const rows = Math.max(6, Math.min(14, n * 2 + 2));
  const bridges = [];
  for (let r = 0; r < rows; r += 1) {
    const row = [];
    let prev = false;
    for (let g = 0; g < n - 1; g += 1) {
      // Avoid adjacent bridges on same row.
      const place = !prev && cryptoRandomInt(2) === 1;
      row.push(place);
      prev = place;
    }
    bridges.push(row);
  }

  const mapping = [];
  for (let start = 0; start < n; start += 1) {
    let col = start;
    for (let r = 0; r < rows; r += 1) {
      if (col > 0 && bridges[r][col - 1]) col -= 1;
      else if (col < n - 1 && bridges[r][col]) col += 1;
    }
    mapping.push(col);
  }

  return {
    type: 'ladder',
    entries: tops,
    exits: bottoms,
    rows,
    bridges,
    mapping,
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
