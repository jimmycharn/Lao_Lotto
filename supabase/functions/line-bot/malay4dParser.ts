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

  const TYPE_PATTERN = '(?:ชุด\\s*(?:ใหญ่|เล็ก|[aAbBcC]1?)|ชญ|ชล|ใหญ่|เล็ก|ญ|ล|[aAbBcC]1|big|small)';
  // Pattern A: `1234 <type> [=x* ] <amount>`
  const reNumTypeAmt = new RegExp(`^(\\d{4})\\s*(${TYPE_PATTERN})\\s*(?:[=xX*:\\-]|\\s+)\\s*(\\d+(?:\\.\\d+)?)$`, 'i');
  // Pattern B: `1234 = <amount> <type>`
  const reNumAmtType = new RegExp(`^(\\d{4})\\s*[=xX*:\\-]\\s*(\\d+(?:\\.\\d+)?)\\s*(${TYPE_PATTERN})$`, 'i');

  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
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

    if (mA) {
      num = mA[1];
      typeToken = mA[2];
      amount = Number(mA[3]);
    } else if (mB) {
      num = mB[1];
      amount = Number(mB[2]);
      typeToken = mB[3];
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
          for (const g of gates) {
            malayBets.push({ bet_type: resolved.betType, numbers: g, amount });
          }
        } else {
          malayBets.push({ bet_type: resolved.betType, numbers: num, amount });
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
