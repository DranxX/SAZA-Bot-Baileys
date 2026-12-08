// Flag `.set` boleh satu atau dua strip: bentuk double-dash yang biasa dipakai
// untuk singkatan. Test ini mengunci bentuk-bentuk yang harus diterima.
import { describe, expect, test } from 'bun:test';
import { parseSetArgs } from '../plugins/owner-set.js';

describe('parseSetArgs', () => {
  test('menerima --gc, -gc, dan gc', () => {
    for (const raw of ['self --gc', 'self -gc', 'self gc']) {
      expect(parseSetArgs(raw)).toEqual({ mode: 'self', group: true, on: null });
    }
  });

  test('nilai on/off', () => {
    expect(parseSetArgs('self --gc on')).toEqual({ mode: 'self', group: true, on: true });
    expect(parseSetArgs('self --gc off')).toEqual({ mode: 'self', group: true, on: false });
    expect(parseSetArgs('--gc off')).toEqual({ mode: '', group: true, on: false });
  });

  test('bentuk public untuk melepas grup', () => {
    expect(parseSetArgs('public --gc')).toEqual({ mode: 'public', group: true, on: null });
  });

  test('tanpa flag', () => {
    expect(parseSetArgs('public')).toEqual({ mode: 'public', group: false, on: null });
    expect(parseSetArgs('self')).toEqual({ mode: 'self', group: false, on: null });
  });

  test('menolak bentuk yang tidak dikenal', () => {
    expect(parseSetArgs('self foo')).toBeNull();
    expect(parseSetArgs('self --gc maybe')).toBeNull();
  });
});
