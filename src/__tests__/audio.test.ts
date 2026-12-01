import { Audio } from 'expo-av';
import { playWavBase64, stopAudio } from '../lib/audio';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-file-system', () => ({
  cacheDirectory: 'file:///cache/',
  writeAsStringAsync: jest.fn(async () => undefined),
  EncodingType: { Base64: 'base64' },
}));
jest.mock('expo-av', () => ({
  Audio: { setAudioModeAsync: jest.fn(async () => undefined), Sound: { createAsync: jest.fn() } },
}));

type Status = { isLoaded: boolean; didJustFinish?: boolean };

function fakeSound() {
  let listener: ((s: Status) => void) | null = null;
  return {
    unloadAsync: jest.fn(async () => undefined),
    playAsync: jest.fn(async () => undefined),
    setOnPlaybackStatusUpdate: jest.fn((l: (s: Status) => void) => (listener = l)),
    finish: () => listener?.({ isLoaded: true, didJustFinish: true }),
  };
}

const createAsync = Audio.Sound.createAsync as jest.Mock;

describe('playWavBase64', () => {
  beforeEach(async () => {
    createAsync.mockReset();
    await stopAudio();
  });

  it('plays and calls onEnd once when the sound finishes', async () => {
    const sound = fakeSound();
    createAsync.mockResolvedValue({ sound });
    const onEnd = jest.fn();
    await playWavBase64('UklGRg==', onEnd);
    expect(sound.playAsync).toHaveBeenCalled();
    sound.finish();
    await stopAudio();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('calls onEnd when stopped mid-play, and not again on a late finish', async () => {
    const sound = fakeSound();
    createAsync.mockResolvedValue({ sound });
    const onEnd = jest.fn();
    await playWavBase64('UklGRg==', onEnd);
    await stopAudio();
    sound.finish();
    expect(sound.unloadAsync).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('unloads a sound created after a cancel without playing it', async () => {
    const sound = fakeSound();
    let cancelled = false;
    createAsync.mockImplementation(async () => {
      cancelled = true;
      return { sound };
    });
    const onEnd = jest.fn();
    await playWavBase64('UklGRg==', onEnd, () => cancelled);
    expect(sound.playAsync).not.toHaveBeenCalled();
    expect(sound.unloadAsync).toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('calls onEnd and rethrows when the sound cannot load', async () => {
    createAsync.mockRejectedValue(new Error('decode'));
    const onEnd = jest.fn();
    await expect(playWavBase64('UklGRg==', onEnd)).rejects.toThrow('decode');
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
