import { Platform } from 'react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';

let webAudio: HTMLAudioElement | null = null;
let nativeSound: Audio.Sound | null = null;
let activeEnd: (() => void) | null = null;

function once(fn?: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn?.();
  };
}

/** Stops what is playing; its onEnd still fires, as expo-speech fires onStopped. */
export async function stopAudio(): Promise<void> {
  const end = activeEnd;
  activeEnd = null;
  if (webAudio) {
    webAudio.pause();
    webAudio = null;
  }
  if (nativeSound) {
    const sound = nativeSound;
    nativeSound = null;
    await sound.unloadAsync().catch(() => undefined);
  }
  end?.();
}

/** Plays a base64 WAV; onEnd fires once on finish, stop, failure or cancel before start. */
export async function playWavBase64(base64: string, onEnd?: () => void, isCancelled: () => boolean = () => false): Promise<void> {
  const end = once(onEnd);
  try {
    await stopAudio();
    if (isCancelled()) return end();
    if (Platform.OS === 'web') {
      const audio = new window.Audio(`data:audio/wav;base64,${base64}`);
      webAudio = audio;
      activeEnd = end;
      audio.onended = () => {
        if (activeEnd === end) activeEnd = null;
        end();
      };
      await audio.play();
      return;
    }
    const uri = `${FileSystem.cacheDirectory}spoken-warning.wav`;
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    if (isCancelled()) return end();
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
    if (isCancelled()) return end();
    const { sound } = await Audio.Sound.createAsync({ uri }, { shouldPlay: false });
    if (isCancelled()) {
      await sound.unloadAsync().catch(() => undefined);
      return end();
    }
    nativeSound = sound;
    activeEnd = end;
    sound.setOnPlaybackStatusUpdate(status => {
      if (status.isLoaded && status.didJustFinish) {
        if (nativeSound === sound) nativeSound = null;
        if (activeEnd === end) activeEnd = null;
        end();
        sound.unloadAsync().catch(() => undefined);
      }
    });
    await sound.playAsync();
  } catch (e) {
    end();
    throw e;
  }
}
