import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook } from '@testing-library/react-native';
import { BackHandler, Platform } from 'react-native';
import { quickExit, stopShield } from 'shield-module';
import { exitAfterQuickExit, NEUTRAL_SITE, resetQuickExitForTests, revealRecent, useRecentHidden } from '../lib/quickExit';

const setOS = (os: string) => Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });

jest.mock('shield-module', () => ({
  quickExit: jest.fn(async () => undefined),
  stopShield: jest.fn(async () => true),
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  resetQuickExitForTests();
  jest.restoreAllMocks();
  jest.mocked(quickExit).mockReset().mockResolvedValue(undefined);
  jest.mocked(stopShield).mockReset().mockResolvedValue(true);
});

afterAll(() => setOS('ios'));

describe('quick exit', () => {
  it('hides recent checks until revealed and keeps that across a restart', async () => {
    setOS('ios');
    const first = renderHook(() => useRecentHidden());
    expect(first.result.current[0]).toBe(false);
    await act(async () => {
      await exitAfterQuickExit();
    });
    expect(first.result.current[0]).toBe(true);
    first.unmount();

    resetQuickExitForTests();
    const restarted = renderHook(() => useRecentHidden());
    await act(async () => undefined);
    expect(restarted.result.current[0]).toBe(true);

    act(() => revealRecent());
    expect(restarted.result.current[0]).toBe(false);
    restarted.unmount();

    resetQuickExitForTests();
    const again = renderHook(() => useRecentHidden());
    await act(async () => undefined);
    expect(again.result.current[0]).toBe(false);
  });

  it('persists the flag before the native quick exit on Android', async () => {
    setOS('android');
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
    let flagAtExit: string | null = null;
    jest.mocked(quickExit).mockImplementation(async () => {
      flagAtExit = await AsyncStorage.getItem('kakwe.recentHidden.v1');
    });
    await exitAfterQuickExit();
    expect(flagAtExit).toBe('1');
    expect(quickExit).toHaveBeenCalledTimes(1);
    expect(stopShield).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('stops the shield then exits when the native quick exit fails', async () => {
    setOS('android');
    const order: string[] = [];
    jest.mocked(quickExit).mockRejectedValue(new Error('missing'));
    jest.mocked(stopShield).mockImplementation(async () => {
      order.push('stop');
      return true;
    });
    jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {
      order.push('exit');
    });
    await exitAfterQuickExit();
    expect(order).toEqual(['stop', 'exit']);
  });

  it('replaces the page with a neutral site on web', async () => {
    setOS('web');
    const replace = jest.fn();
    const original = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { location: { replace } };
    try {
      await exitAfterQuickExit();
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
    expect(replace).toHaveBeenCalledWith(NEUTRAL_SITE);
    expect(NEUTRAL_SITE).toBe('https://www.google.com');
    expect(quickExit).not.toHaveBeenCalled();
  });

  it('does not exit the app on iOS', async () => {
    setOS('ios');
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined);
    await exitAfterQuickExit();
    expect(exit).not.toHaveBeenCalled();
  });
});
