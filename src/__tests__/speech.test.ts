import * as Speech from 'expo-speech';
import { resetVoiceCacheForTests, speak, warmVoices } from '../lib/speech';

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
