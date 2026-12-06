import { describe, expect, test } from 'bun:test';
import { CLIENT_WEB, CLIENT_ANDROID, CLIENT_SMB_ANDROID, getClientMode, rvoAvailable, setClientMode } from '../lib/clientmode.js';

describe('client mode gate', () => {
  test('normalizes config values', () => {
    for (const [input, want] of [
      ['web', CLIENT_WEB],
      ['android', CLIENT_ANDROID],
      ['smb_android', CLIENT_SMB_ANDROID],
      ['', CLIENT_WEB],
      ['nonsense', CLIENT_WEB],
    ]) {
      expect(setClientMode(input)).toBe(want);
      expect(getClientMode()).toBe(want);
    }
  });

  test('RVO is only available on phone-class sessions', () => {
    setClientMode('web');
    expect(rvoAvailable()).toBe(false);
    setClientMode('android');
    expect(rvoAvailable()).toBe(true);
    setClientMode('smb_android');
    expect(rvoAvailable()).toBe(true);
    setClientMode('web');
  });
});
