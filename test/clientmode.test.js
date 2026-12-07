import { describe, expect, test } from 'bun:test';
import { CLIENT_WEB, CLIENT_ANDROID, CLIENT_SMB_ANDROID, getClientMode, rvoAvailable, setClientMode, setRvoEnabled } from '../lib/clientmode.js';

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

  // A config/session mismatch — or simply not wanting the command — must be
  // fixable without re-pairing.
  test('config rvoEnabled overrides the session class', () => {
    setClientMode('smb_android');
    setRvoEnabled(false);
    expect(rvoAvailable()).toBe(false);

    setClientMode('web');
    setRvoEnabled(true);
    expect(rvoAvailable()).toBe(true);

    // Anything that is not a boolean restores session-class behaviour.
    setRvoEnabled(undefined);
    expect(rvoAvailable()).toBe(false);
    setClientMode('web');
  });
});
