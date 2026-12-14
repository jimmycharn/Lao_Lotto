/**
 * Malaysia 4D LINE Bot helpers & bet-line parser.
 *
 * Parses Malay 4D lines (A1, B1, C1, ล/เล็ก, ญ/ใหญ่, ชล/ชุดเล็ก, ชญ/ชุดใหญ่, ชุด A1/B1/C1)
 * while passing any remaining Thai/Lao-style lines (3D/2D/1D) through to pasteParser.ts.
 */

export const MALAY_LOTTERY_TYPES = ['malay_magnum', 'malay_toto', 'malay_damacai'] as const;

export function isMalayLotteryType(lotteryType?: string | null): boolean {
  if (!lotteryType) return false;
  return (MALAY_LOTTERY_TYPES as readonly string[]).includes(lotteryType) || lotteryType === 'malay';
}

export function isFourOfAKind4D(numStr: string): boolean {
  const clean = numStr.trim();
  return /^\d{4}$/.test(clean) && clean[0] === clean[1] && clean[1] === clean[2] && clean[2] === clean[3];
}

export function generateUnique4DPermutations(numStr: string): string[] {
  const clean = numStr.trim();
  if (!/^\d{4}$/.test(clean)) return [];
  const chars = clean.split('');
  const result = new Set<string>();
  const permute = (arr: string[], start: number) => {
    if (start === arr.length - 1) {
      result.add(arr.join(''));
      return;
    }
    for (let i = start; i < arr.length; i++) {
      const tmp = arr[start];
      arr[start] = arr[i];
      arr[i] = tmp;
      permute(arr, start + 1);
      arr[i] = arr[start];
      arr[start] = tmp;
    }
  };
  permute(chars, 0);
  return Array.from(result).sort();
}

export interface MalayParsedBet {
  bet_type: '4_a1' | '4_b1' | '4_c1' | '4_small' | '4_big';
  numbers: string;
  amount: number;
  display_label?: string;
  formattedLine?: string;
  typeLabel?: string;
  groupKey?: string;
}

export interface MalayExtractResult {
  malayBets: MalayParsedBet[];
  remainingText: string;
  errors: string[];
}

function resolveMalayToken(rawToken: string): { betType: MalayParsedBet['bet_type']; isPermSet: boolean } | null {
  const t = rawToken.replace(/\s+/g, '').toLowerCase();
  if (t === 'ชญ' || t === 'ชุดใหญ่' || t === 'ชุดญ' || t === 'iboxญ' || t === 'pbig') {
    return { betType: '4_big', isPermSet: true };
  }
  if (t === 'ชล' || t === 'ชุดเล็ก' || t === 'ชุดล' || t === 'iboxล' || t === 'psmall') {
    return { betType: '4_small', isPermSet: true };
  }
  if (t === 'ชุดa1' || t === 'ชุดa') {
    return { betType: '4_a1', isPermSet: true };
  }
  if (t === 'ชุดb1' || t === 'ชุดb') {
    return { betType: '4_b1', isPermSet: true };
  }
  if (t === 'ชุดc1' || t === 'ชุดc') {
    return { betType: '4_c1', isPermSet: true };
  }
  if (t === 'a1' || t === 'a') {
    return { betType: '4_a1', isPermSet: false };
  }
  if (t === 'b1' || t === 'b') {
    return { betType: '4_b1', isPermSet: false };
  }
  if (t === 'c1' || t === 'c') {
    return { betType: '4_c1', isPermSet: false };
  }
  if (t === 'ญ' || t === 'ใหญ่' || t === 'big') {
    return { betType: '4_big', isPermSet: false };
  }
  if (t === 'ล' || t === 'เล็ก' || t === 'small') {
    return { betType: '4_small', isPermSet: false };
  }
  return null;
}

/**
 * Extract Malay 4D bet lines from a message while keeping non-4D lines intact
 * for the standard Thai/Lao parser (3D/2D/1D/notes).
 *
 * Supported formats per line (optional provider prefix Magnum/Toto/Da Ma Cai stripped):
 *   - `4589 ล = 20` / `4589 ล 20` / `4589 เล็ก = 20`
 *   - `4589 ญ = 10` / `4589 ใหญ่ 10` / `4589=10 ญ`
 *   - `4589 ชญ = 5` / `4589 ชล = 5` / `4589 ชุด A1 = 10` / `4589=5 ชญ`
 *   - `4589 A1 = 10` / `4589 B1 = 10` / `4589 C1 = 10`
 */
export function extractMalay4DLines(text: string): MalayExtractResult {
  const malayBets: MalayParsedBet[] = [];
  const remainingLines: string[] = [];
  const errors: string[] = [];

  const TYPE_PATTERN = '(?:ชุด\\s*(?:ใหญ่|เล็ก|[aAbBcC]1?)|ชญ|ชล|ใหญ่|เล็ก|ญ|ล|[aAbBcC]1?|big|small)';
  // Pattern A: `1234 <type> [=x* ] <amount>`
  const reNumTypeAmt = new RegExp(`^(\\d{4})\\s*(${TYPE_PATTERN})\\s*(?:[=xX*:\\-]|\\s+)\\s*(\\d+(?:\\.\\d+)?)$`, 'i');
  // Pattern B: `1234 [=x* ] <amount> <type>` (supports both `8547=20 ชญ` and `8547 20 ชญ`)
  const reNumAmtType = new RegExp(`^(\\d{4})\\s*(?:[=xX*:\\-]|\\s+)\\s*(\\d+(?:\\.\\d+)?)\\s*(${TYPE_PATTERN})$`, 'i');
  // Pattern C: `<type> 1234 [=x* ] <amount>` (e.g. `ชญ 8547 20` or `ชญ 8547=20`)
  const reTypeNumAmt = new RegExp(`^(${TYPE_PATTERN})\\s+(\\d{4})\\s*(?:[=xX*:\\-]|\\s+)\\s*(\\d+(?:\\.\\d+)?)$`, 'i');

  const lines = String(text || '').split(/\r?\n/);

  const DIRECT_TYPE_LABELS: Record<MalayParsedBet['bet_type'], string> = {
    '4_big': 'ใหญ่ (ญ)',
    '4_small': 'เล็ก (ล)',
    '4_a1': 'A1',
    '4_b1': 'B1',
    '4_c1': 'C1'
  };
  const SET_TYPE_LABELS: Record<MalayParsedBet['bet_type'], string> = {
    '4_big': 'ชญ',
    '4_small': 'ชล',
    '4_a1': 'ชุดA1',
    '4_b1': 'ชุดB1',
    '4_c1': 'ชุดC1'
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    // Strip optional leading provider label (Magnum / Toto / Da Ma Cai / แม็กนั่ม / โตโต้ / ดามาชัย)
    const stripped = rawLine
      .trim()
      .replace(/^(?:magnum\s*4d|magnum|sports?\s*toto|toto|da\s*ma\s*cai(?:\s*1\+3d)?|แม็กนั่ม|โตโต้|ดามาชัย)\s+/i, '')
      .trim();

    if (!stripped) {
      remainingLines.push(rawLine);
      continue;
    }

    let num = '';
    let typeToken = '';
    let amount = 0;

    const mA = stripped.match(reNumTypeAmt);
    const mB = !mA ? stripped.match(reNumAmtType) : null;
    const mC = !mA && !mB ? stripped.match(reTypeNumAmt) : null;

    if (mA) {
      num = mA[1];
      typeToken = mA[2];
      amount = Number(mA[3]);
    } else if (mB) {
      num = mB[1];
      amount = Number(mB[2]);
      typeToken = mB[3];
    } else if (mC) {
      typeToken = mC[1];
      num = mC[2];
      amount = Number(mC[3]);
    }

    if (num && typeToken && Number.isFinite(amount) && amount > 0) {
      const resolved = resolveMalayToken(typeToken);
      if (resolved) {
        if (resolved.isPermSet) {
          if (isFourOfAKind4D(num)) {
            errors.push(`เลขโฟร์ ${num} ไม่สามารถแทงแบบชุด (${typeToken}) ได้ กรุณาแทงแบบตรง (ญ / ล / A1) แทนค่ะ`);
            continue;
          }
          const gates = generateUnique4DPermutations(num);
          const typeLabel = SET_TYPE_LABELS[resolved.betType];
          const formattedLine = `${num}=${amount} ${typeLabel}`;
          const groupKey = `malay_set_${lineIdx}_${num}_${resolved.betType}`;
          for (const g of gates) {
            malayBets.push({
              bet_type: resolved.betType,
              numbers: g,
              amount,
              typeLabel,
              formattedLine,
              groupKey
            });
          }
        } else {
          const typeLabel = DIRECT_TYPE_LABELS[resolved.betType];
          malayBets.push({
            bet_type: resolved.betType,
            numbers: num,
            amount,
            typeLabel,
            formattedLine: `${num}=${amount} ${typeLabel}`
          });
        }
        continue;
      }
    }

    remainingLines.push(rawLine);
  }

  return {
    malayBets,
    remainingText: remainingLines.join('\n').trim(),
    errors
  };
}

export interface MalayWinHit {
  tier: string;
  tierLabel: string;
  amount: number;
}

const MALAY_TIER_LABELS: Record<string, string> = {
  prize_1: 'รางวัลที่ 1 (A)',
  prize_2: 'รางวัลที่ 2 (B)',
  prize_3: 'รางวัลที่ 3 (C)',
  '4_a1': 'รางวัลที่ 1 (A)',
  '4_b1': 'รางวัลที่ 2 (B)',
  '4_c1': 'รางวัลที่ 3 (C)',
  special: 'พิเศษ (Special)',
  consolation: 'ปลอบใจ (Consolation)'
};

function clean4DVal(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length === 4 ? d : '';
}

/**
 * Compute per-tier hit breakdown for a Malaysia 4D submission (`4_a1`, `4_b1`, `4_c1`, `4_small`, `4_big`).
 */
export function getMalayHitBreakdown(
  sub: { bet_type: string; numbers: string; amount: number; actual_payout_percent?: number | null },
  winningNumbers: Record<string, any> | null | undefined,
  malaySettings: Record<string, any> = {}
): MalayWinHit[] {
  if (!sub || !winningNumbers) return [];
  const bt = sub.bet_type;
  if (!['4_a1', '4_b1', '4_c1', '4_small', '4_big'].includes(bt)) return [];

  const num = String(sub.numbers || '').trim();
  const amt = Number(sub.amount || 0);
  if (num.length !== 4 || amt <= 0) return [];

  const p1 = clean4DVal(winningNumbers.prize_1);
  const p2 = clean4DVal(winningNumbers.prize_2);
  const p3 = clean4DVal(winningNumbers.prize_3);
  const specialList: string[] = Array.isArray(winningNumbers.special)
    ? winningNumbers.special.map(clean4DVal).filter(Boolean)
    : [];
  const consolationList: string[] = Array.isArray(winningNumbers.consolation)
    ? winningNumbers.consolation.map(clean4DVal).filter(Boolean)
    : [];

  const pct = sub.actual_payout_percent != null && Number.isFinite(Number(sub.actual_payout_percent))
    ? Number(sub.actual_payout_percent) / 100
    : 1;

  const cfg = malaySettings?.[bt] || {};
  const hits: MalayWinHit[] = [];

  if (bt === '4_a1' && p1 && num === p1) {
    const rate = Number(cfg.payout || 4500);
    hits.push({ tier: '4_a1', tierLabel: MALAY_TIER_LABELS['4_a1'], amount: Math.round(amt * rate * pct) });
  } else if (bt === '4_b1' && p2 && num === p2) {
    const rate = Number(cfg.payout || 4500);
    hits.push({ tier: '4_b1', tierLabel: MALAY_TIER_LABELS['4_b1'], amount: Math.round(amt * rate * pct) });
  } else if (bt === '4_c1' && p3 && num === p3) {
    const rate = Number(cfg.payout || 4500);
    hits.push({ tier: '4_c1', tierLabel: MALAY_TIER_LABELS['4_c1'], amount: Math.round(amt * rate * pct) });
  } else if (bt === '4_small') {
    const rA = Number(cfg.payout_a ?? cfg.payout ?? 3000);
    const rB = Number(cfg.payout_b ?? 2000);
    const rC = Number(cfg.payout_c ?? 1000);
    if (p1 && num === p1) hits.push({ tier: 'prize_1', tierLabel: MALAY_TIER_LABELS.prize_1, amount: Math.round(amt * rA * pct) });
    if (p2 && num === p2) hits.push({ tier: 'prize_2', tierLabel: MALAY_TIER_LABELS.prize_2, amount: Math.round(amt * rB * pct) });
    if (p3 && num === p3) hits.push({ tier: 'prize_3', tierLabel: MALAY_TIER_LABELS.prize_3, amount: Math.round(amt * rC * pct) });
  } else if (bt === '4_big') {
    const rA = Number(cfg.payout_a ?? cfg.payout ?? 2000);
    const rB = Number(cfg.payout_b ?? 1000);
    const rC = Number(cfg.payout_c ?? 500);
    const rSp = Number(cfg.payout_special ?? 250);
    const rCon = Number(cfg.payout_consolation ?? 75);
    if (p1 && num === p1) hits.push({ tier: 'prize_1', tierLabel: MALAY_TIER_LABELS.prize_1, amount: Math.round(amt * rA * pct) });
    if (p2 && num === p2) hits.push({ tier: 'prize_2', tierLabel: MALAY_TIER_LABELS.prize_2, amount: Math.round(amt * rB * pct) });
    if (p3 && num === p3) hits.push({ tier: 'prize_3', tierLabel: MALAY_TIER_LABELS.prize_3, amount: Math.round(amt * rC * pct) });
    for (const sp of specialList) {
      if (num === sp) hits.push({ tier: 'special', tierLabel: MALAY_TIER_LABELS.special, amount: Math.round(amt * rSp * pct) });
    }
    for (const cs of consolationList) {
      if (num === cs) hits.push({ tier: 'consolation', tierLabel: MALAY_TIER_LABELS.consolation, amount: Math.round(amt * rCon * pct) });
    }
  }

  return hits;
}

function getMalayDisplayTypeName(sub: { bet_type: string; display_bet_type?: string | null }, fallbackLabel: string): { label: string; isPermSet: boolean } {
  const dbt = String(sub.display_bet_type || '').trim().toLowerCase();
  if (dbt === 'ชญ' || dbt.includes('ชุดใหญ่')) return { label: 'ชุดใหญ่ ชญ', isPermSet: true };
  if (dbt === 'ชล' || dbt.includes('ชุดเล็ก')) return { label: 'ชุดเล็ก ชล', isPermSet: true };
  if (dbt === 'ชุดa1' || dbt === 'ชุด a1') return { label: 'ชุด A1', isPermSet: true };
  if (dbt === 'ชุดb1' || dbt === 'ชุด b1') return { label: 'ชุด B1', isPermSet: true };
  if (dbt === 'ชุดc1' || dbt === 'ชุด c1') return { label: 'ชุด C1', isPermSet: true };
  return { label: fallbackLabel, isPermSet: false };
}

/**
 * Format winning lines for a single bill in LINE Bot `/โพยถูก`, grouping Malay 4D permutation sets
 * by `entry_id` and showing hit counts (เด้ง) + per-tier breakdown.
 */
export function formatMalayWinningBillLines(
  entries: Array<{ sub: any; payout: number }>,
  winningNumbers: Record<string, any> | null | undefined,
  malaySettings: Record<string, any>,
  labels: Record<string, string>,
  bulletPrefix: string = '  • '
): string[] {
  const indent = bulletPrefix.startsWith('  ') ? '    ' : '  ';
  const lines: string[] = [];

  // Group permutation-set winners by entry_id; keep non-set items standalone
  const groupOrder: string[] = [];
  const groupMap = new Map<string, Array<{ sub: any; payout: number; hits: MalayWinHit[]; typeInfo: { label: string; isPermSet: boolean } }>>();

  entries.forEach(({ sub, payout }, idx) => {
    const fallbackLabel = labels[sub.bet_type] || sub.bet_type;
    const typeInfo = getMalayDisplayTypeName(sub, fallbackLabel);
    const hits = getMalayHitBreakdown(sub, winningNumbers, malaySettings);
    const key = typeInfo.isPermSet && sub.entry_id ? `set:${sub.entry_id}` : `single:${sub.id || idx}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, []);
      groupOrder.push(key);
    }
    groupMap.get(key)!.push({ sub, payout, hits, typeInfo });
  });

  for (const key of groupOrder) {
    const items = groupMap.get(key)!;
    const first = items[0];
    const totalPayout = items.reduce((sum, it) => sum + it.payout, 0);
    const totalHits = items.reduce((sum, it) => sum + it.hits.length, 0);

    // Non-4D bet (e.g. 3_top, 2_bottom) -> standard single line
    if (totalHits === 0) {
      for (const it of items) {
        lines.push(`${bulletPrefix}${it.sub.numbers}=${it.sub.amount} (${it.typeInfo.label}) [฿${it.payout.toLocaleString('th-TH')}]`);
      }
      continue;
    }

    // Multiple winning doors in the same permutation set
    if (items.length > 1) {
      const baseNum = first.sub.display_numbers || first.sub.numbers;
      lines.push(
        `${bulletPrefix}${first.typeInfo.label} เลข ${baseNum}=${first.sub.amount} (ถูก ${items.length} ประตู / ${totalHits} เด้ง) [฿${totalPayout.toLocaleString('th-TH')}]`
      );
      for (const it of items) {
        for (const h of it.hits) {
          lines.push(`${indent}↳ ${it.sub.numbers} — ${h.tierLabel}: ฿${h.amount.toLocaleString('th-TH')}`);
        }
      }
      continue;
    }

    // Single winning door with 2+ hits (multi-hit / เด้งซ้ำ)
    if (totalHits >= 2) {
      lines.push(
        `${bulletPrefix}${first.sub.numbers}=${first.sub.amount} (${first.typeInfo.label} • ถูก ${totalHits} เด้ง) [฿${totalPayout.toLocaleString('th-TH')}]`
      );
      for (const h of first.hits) {
        lines.push(`${indent}↳ ${h.tierLabel}: ฿${h.amount.toLocaleString('th-TH')}`);
      }
      continue;
    }

    // Single winning door with 1 hit
    const onlyHit = first.hits[0];
    lines.push(
      `${bulletPrefix}${first.sub.numbers}=${first.sub.amount} (${first.typeInfo.label} • 1 เด้ง: ${onlyHit.tierLabel}) [฿${totalPayout.toLocaleString('th-TH')}]`
    );
  }

  return lines;
}
