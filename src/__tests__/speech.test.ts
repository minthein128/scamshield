import * as Speech from 'expo-speech';
import type { CheckClient } from '../api/types';
import { playWavBase64 } from '../lib/audio';
import { resetVoiceCacheForTests, speak, stopSpeaking, warmVoices } from '../lib/speech';

jest.mock('expo-speech', () => ({
  getAvailableVoicesAsync: jest.fn(),
  speak: jest.fn(),
  stop: jest.fn(),
}));
jest.mock('../lib/audio', () => ({ playWavBase64: jest.fn(), stopAudio: jest.fn(async () => undefined) }));

const voices = Speech.getAvailableVoicesAsync as jest.Mock;

describe('speech voice lookup', () => {
  beforeEach(() => {
    resetVoiceCacheForTests();
    voices.mockReset();
  });

  it('looks the voices up once and reuses them', async () => {
    voices.mockResolvedValue([{ language: 'en-US' }]);
    await speak('one', 'en');
    await speak('two', 'en');
    expect(voices).toHaveBeenCalledTimes(1);
    expect(Speech.speak).toHaveBeenCalledTimes(2);
  });

  it('shares one lookup between warmVoices and the first speak', async () => {
    voices.mockResolvedValue([{ language: 'en-US' }]);
    warmVoices();
    await speak('one', 'en');
    expect(voices).toHaveBeenCalledTimes(1);
  });

  it('asks again after an empty list, which Android returns while the engine starts', async () => {
    voices.mockResolvedValueOnce([]).mockResolvedValue([{ language: 'my-MM' }]);
    await speak('one', 'en');
    await speak('two', 'my');
    await speak('three', 'my');
    expect(voices).toHaveBeenCalledTimes(2);
    expect(Speech.speak).toHaveBeenLastCalledWith('three', expect.objectContaining({ language: 'my-MM' }));
  });

  it('does not cache a failed lookup', async () => {
    voices.mockRejectedValueOnce(new Error('boom')).mockResolvedValue([{ language: 'en-US' }]);
    await speak('one', 'en');
    await speak('two', 'en');
    expect(voices).toHaveBeenCalledTimes(2);
  });
});

describe('stopSpeaking cancels a pending speak', () => {
  const play = playWavBase64 as jest.Mock;
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>(r => (resolve = r));
    return { promise, resolve };
  };
  const serverClient = (audio: Promise<{ audioBase64: string }>) =>
    ({ isMock: false, speak: jest.fn(() => audio) }) as unknown as CheckClient;

  beforeEach(() => {
    resetVoiceCacheForTests();
    voices.mockReset();
    play.mockReset();
    (Speech.speak as jest.Mock).mockReset();
  });

  it('drops a speak that is still looking up voices and still calls onEnd once', async () => {
    const list = deferred<{ language: string }[]>();
    voices.mockReturnValue(list.promise);
    const onEnd = jest.fn();
    const pending = speak('warning', 'en', onEnd);
    stopSpeaking();
    list.resolve([{ language: 'en-US' }]);
    await pending;
    expect(Speech.speak).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('drops server audio that arrives after the stop', async () => {
    voices.mockResolvedValue([{ language: 'en-US' }]);
    const audio = deferred<{ audioBase64: string }>();
    const onEnd = jest.fn();
    const pending = speak('warning', 'my', onEnd, serverClient(audio.promise));
    await new Promise(r => setImmediate(r));
    stopSpeaking();
    audio.resolve({ audioBase64: 'UklGRg==' });
    await pending;
    expect(play).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('lets playback see a stop that lands while it loads the sound', async () => {
    voices.mockResolvedValue([{ language: 'en-US' }]);
    await speak('warning', 'my', undefined, serverClient(Promise.resolve({ audioBase64: 'UklGRg==' })));
    const isCancelled = play.mock.calls[0][2] as () => boolean;
    expect(isCancelled()).toBe(false);
    stopSpeaking();
    expect(isCancelled()).toBe(true);
  });

  it('a newer speak cancels an older one that is still loading', async () => {
    const list = deferred<{ language: string }[]>();
    voices.mockReturnValueOnce(list.promise).mockResolvedValue([{ language: 'en-US' }]);
    const first = jest.fn();
    const older = speak('old', 'en', first);
    const newer = speak('new', 'en');
    list.resolve([{ language: 'en-US' }]);
    await Promise.all([older, newer]);
    expect(Speech.speak).toHaveBeenCalledTimes(1);
    expect(Speech.speak).toHaveBeenCalledWith('new', expect.anything());
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('calls onEnd once when playback fails after it already ended the sound', async () => {
    voices.mockResolvedValue([{ language: 'en-US' }]);
    play.mockImplementation(async (_b: string, end: () => void) => {
      end();
      throw new Error('no device');
    });
    const onEnd = jest.fn();
    await speak('warning', 'my', onEnd, serverClient(Promise.resolve({ audioBase64: 'UklGRg==' })));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
