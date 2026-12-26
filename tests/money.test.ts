import { describe, expect, it } from 'vitest';
import {
  centsToChineseUppercase,
  centsToYuan,
  formatCNY,
  parseMoneyLoose,
  sumCents,
  yuanToCents,
} from '../src/engine/money.js';

describe('money integer-cent arithmetic (zero float drift)', () => {
  it('avoids IEEE-754 0.1 + 0.2 drift completely', () => {
    const a = yuanToCents('0.1');
    const b = yuanToCents('0.2');
    expect(a + b).toBe(30);
    expect(centsToYuan(a + b)).toBe('0.30');
    expect(yuanToCents(19.99)).toBe(1999);
    expect(yuanToCents(186.4)).toBe(18640);
  });

  it('parses currency symbols, commas, CNY prefixes, and negative red-ink values', () => {
    expect(yuanToCents('¥1,234.56')).toBe(123456);
    expect(yuanToCents('￥ 88.5')).toBe(8850);
    expect(yuanToCents('CNY 1500')).toBe(150000);
    expect(yuanToCents('-50.25元')).toBe(-5025);
    expect(yuanToCents('0')).toBe(0);
    expect(yuanToCents('-0.00')).toBe(0);
  });

  it('rounds half-up cleanly on 3rd decimal place (厘)', () => {
    expect(yuanToCents('10.005')).toBe(1001);
    expect(yuanToCents('10.004')).toBe(1000);
    expect(yuanToCents('99.995')).toBe(10000);
  });

  it('throws on invalid strict money strings and returns null on parseMoneyLoose', () => {
    expect(() => yuanToCents('abc')).toThrow();
    expect(parseMoneyLoose('abc')).toBeNull();
    expect(parseMoneyLoose('')).toBeNull();
    expect(parseMoneyLoose('¥ 271.60')).toBe(27160);
  });

  it('sums integer cents accurately across many items', () => {
    const cents = [11850, 18640, 55300, 48900, 27160, 14280];
    expect(sumCents(cents)).toBe(176130);
    expect(formatCNY(176130)).toBe('¥1,761.30');
  });

  it('formats CNY with thousands separators, negative signs, and showPlus', () => {
    expect(formatCNY(150000)).toBe('¥1,500.00');
    expect(formatCNY(-32800)).toBe('-¥328.00');
    expect(formatCNY(150, { showPlus: true })).toBe('+¥1.50');
    expect(formatCNY(0)).toBe('¥0.00');
  });

  it('converts cents to standard PBOC Chinese uppercase financial words (人民币大写)', () => {
    expect(centsToChineseUppercase(0)).toBe('零元整');
    expect(centsToChineseUppercase(10000)).toBe('壹佰元整');
    expect(centsToChineseUppercase(149850)).toBe('壹仟肆佰玖拾捌元伍角整');
    expect(centsToChineseUppercase(150000)).toBe('壹仟伍佰元整');
    expect(centsToChineseUppercase(10005)).toBe('壹佰元零伍分');
    expect(centsToChineseUppercase(1005000)).toBe('壹万零伍拾元整');
    expect(centsToChineseUppercase(18640)).toBe('壹佰捌拾陆元肆角整');
    expect(centsToChineseUppercase(55)).toBe('伍角伍分');
    expect(centsToChineseUppercase(-32800)).toBe('负叁佰贰拾捌元整');
  });
});
