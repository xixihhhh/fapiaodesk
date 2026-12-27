/**
 * Exact integer-cent (分) financial arithmetic — ZERO IEEE-754 floating-point drift.
 */

const DIGITS_CN = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'] as const;
const SMALL_UNITS = ['', '拾', '佰', '仟'] as const;
const BIG_UNITS = ['', '万', '亿', '兆'] as const;

/**
 * Convert a yuan value (string like "1234.56", "¥1,234.50", "-50.2", or number)
 * strictly into integer cents without binary floating-point rounding drift.
 */
export function yuanToCents(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error(`Invalid numeric money value: ${String(input)}`);
    }
    // Format with fixed high precision string to avoid 19.99 * 100 = 1998.9999999999998
    return yuanToCents(input.toFixed(4));
  }

  const cleaned = input
    .trim()
    .replace(/[¥￥,，\s]/g, '')
    .replace(/^CNY/i, '')
    .replace(/^RMB/i, '')
    .replace(/元$/g, '');

  if (!cleaned) return 0;

  const match = /^([+-])?(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) {
    throw new Error(`Cannot parse money string: "${input}"`);
  }

  const sign = match[1] === '-' ? -1 : 1;
  const intPart = Number.parseInt(match[2] ?? '0', 10);
  const rawFrac = match[3] ?? '';
  const padded = (rawFrac + '000').slice(0, 3);
  const twoDigits = Number.parseInt(padded.slice(0, 2), 10);
  const thirdDigit = Number.parseInt(padded.slice(2, 3), 10);
  // Half-up rounding on 3rd decimal place (厘)
  const roundedFrac = thirdDigit >= 5 ? twoDigits + 1 : twoDigits;
  const total = intPart * 100 + roundedFrac;
  const signed = sign * total;
  return signed === 0 ? 0 : signed;
}

/**
 * Tolerant parser returning null instead of throwing on noisy OCR/PDF strings.
 */
export function parseMoneyLoose(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const normalized = raw
    .trim()
    .replace(/[¥￥,，\s]/g, '')
    .replace(/^(?:CNY|RMB)/i, '')
    .replace(/元$/g, '');
  if (!normalized || !/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  try {
    return yuanToCents(normalized);
  } catch {
    return null;
  }
}

/**
 * Exact integer sum of cents.
 */
export function sumCents(values: readonly number[]): number {
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc += Math.trunc(values[i] ?? 0);
  }
  return acc;
}

/**
 * Format integer cents to plain decimal yuan string, e.g. 149850 -> "1498.50".
 */
export function centsToYuan(cents: number): string {
  const safe = Math.trunc(cents);
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  return `${neg ? '-' : ''}${yuan}.${fen.toString().padStart(2, '0')}`;
}

/**
 * Format integer cents to CNY display with thousands separators, e.g. "¥1,498.50".
 */
export function formatCNY(
  cents: number,
  options?: { symbol?: string; showPlus?: boolean },
): string {
  const symbol = options?.symbol ?? '¥';
  const safe = Math.trunc(cents);
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const yuanStr = yuan.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const prefix = neg ? `-${symbol}` : options?.showPlus && safe > 0 ? `+${symbol}` : symbol;
  return `${prefix}${yuanStr}.${fen.toString().padStart(2, '0')}`;
}

/**
 * Convert integer cents to standard Chinese financial uppercase words (人民币大写金额).
 * Follows PBOC accounting standard: e.g. 149850 -> "壹仟肆佰玖拾捌元伍角整".
 */
export function toChineseUppercaseRmb(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError('Expected a safe integer amount in cents.');
  const safe = cents;
  if (safe === 0) return '零元整';

  const negative = safe < 0;
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const jiao = Math.floor((abs % 100) / 10);
  const fen = abs % 10;

  let result = '';

  if (yuan > 0) {
    const yuanStr = yuan.toString();
    const groups: string[] = [];
    for (let end = yuanStr.length; end > 0; end -= 4) {
      groups.unshift(yuanStr.slice(Math.max(0, end - 4), end));
    }

    let needZeroAcrossGroup = false;

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const group = groups[gIdx] ?? '';
      const bigUnit = BIG_UNITS[groups.length - 1 - gIdx] ?? '';
      let groupStr = '';
      let zeroPending = false;
      let hasNonZero = false;

      for (let i = 0; i < group.length; i++) {
        const digit = Number.parseInt(group[i] ?? '0', 10);
        const posFromRight = group.length - 1 - i;
        if (digit === 0) {
          if (hasNonZero || result.length > 0) zeroPending = true;
        } else {
          if (zeroPending || (needZeroAcrossGroup && !hasNonZero)) {
            groupStr += '零';
            zeroPending = false;
            needZeroAcrossGroup = false;
          }
          groupStr += (DIGITS_CN[digit] ?? '') + (SMALL_UNITS[posFromRight] ?? '');
          hasNonZero = true;
        }
      }

      if (hasNonZero) {
        result += groupStr + bigUnit;
        // A full lower group starts at its thousands place, even after an upper trailing zero.
        needZeroAcrossGroup = false;
      } else if (result.length > 0) {
        needZeroAcrossGroup = true;
      }
    }

    result += '元';
  }

  if (jiao === 0 && fen === 0) {
    result += '整';
  } else if (jiao > 0 && fen === 0) {
    result += `${DIGITS_CN[jiao]}角整`;
  } else if (jiao === 0 && fen > 0) {
    result += yuan > 0 ? `零${DIGITS_CN[fen]}分` : `${DIGITS_CN[fen]}分`;
  } else {
    result += `${DIGITS_CN[jiao]}角${DIGITS_CN[fen]}分`;
  }

  return negative ? `负${result}` : result;
}

/** Original public name retained for existing integrations. */
export const centsToChineseUppercase = toChineseUppercaseRmb;
