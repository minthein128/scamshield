import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import type { CheckClient, LanguageCode } from '../api/types';
import { playWavBase64, stopAudio } from './audio';
import { languageOption } from './languages';

export function findVoiceLocale(voiceLanguages: string[], code: LanguageCode): string | undefined {
  const wanted = languageOption(code).speechLocale;
  const aliases = code === 'tl' ? ['fil', 'tl'] : [wanted.split('-')[0].toLowerCase()];
  const norm = (v: string) => v.replace('_', '-');
  const exact = voiceLanguages.find(v => norm(v).toLowerCase() === wanted.toLowerCase());
  return exact ?? voiceLanguages.find(v => aliases.includes(norm(v).split('-')[0].toLowerCase()));
}

export function pickSpeechLocale(voiceLanguages: string[], code: LanguageCode): string {
  return findVoiceLocale(voiceLanguages, code) ?? languageOption('en').speechLocale;
}

let voiceCache: string[] | null = null;
let voiceLookup: Promise<string[]> | null = null;

async function availableVoiceLanguages(): Promise<string[]> {
  if (voiceCache) return voiceCache;
  voiceLookup ??= (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('voice list timeout')), 1500);
    });
    try {
      const voices = await Promise.race([Speech.getAvailableVoicesAsync(), timeout]);
      const languages = voices.map(v => v.language);
      // Android lists no voices while the TTS engine starts, so only a real list is kept.
      if (languages.length > 0) voiceCache = languages;
      return languages;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
      voiceLookup = null;
    }
  })();
  return voiceLookup;
}

/** Starts the voice lookup early so the first spoken word does not wait for it. */
export function warmVoices(): void {
  availableVoiceLanguages().catch(() => undefined);
}

export function resetVoiceCacheForTests(): void {
  voiceCache = null;
  voiceLookup = null;
}

function speakLocally(text: string, locale: string, onEnd?: () => void): void {
  haltOutput();
  Speech.speak(text, { language: locale, onDone: onEnd, onStopped: onEnd, onError: onEnd });
}

const audioCache = new Map<string, string>();
const AUDIO_CACHE_MAX = 8;

async function serverAudio(client: CheckClient, text: string, code: LanguageCode): Promise<string> {
  const key = `${code}:${text}`;
  const hit = audioCache.get(key);
  if (hit) return hit;
  const audio = await client.speak({ text, language: code });
  audioCache.set(key, audio.audioBase64);
  if (audioCache.size > AUDIO_CACHE_MAX) audioCache.delete(audioCache.keys().next().value as string);
  return audio.audioBase64;
}

let speechGen = 0;

/** onEnd fires when speech ends, fails, or is stopped, also by stopSpeaking before it starts. */
export async function speak(text: string, code: LanguageCode, onEndCallback?: () => void, client?: CheckClient): Promise<void> {
  let ended = false;
  const onEnd = () => {
    if (ended) return;
    ended = true;
    onEndCallback?.();
  };
  const gen = ++speechGen;
  const stale = () => gen !== speechGen;
  const voices = await availableVoiceLanguages();
  if (stale()) return onEnd();
  const local = findVoiceLocale(voices, code);
  if (code === 'en' || local) {
    speakLocally(text, local ?? languageOption('en').speechLocale, onEnd);
    return;
  }
  if (client && !client.isMock) {
    try {
      const audioBase64 = await serverAudio(client, text.slice(0, 600), code);
      if (stale()) return onEnd();
      haltOutput();
      await playWavBase64(audioBase64, onEnd, stale);
      return;
    } catch {
      onEnd();
      return;
    }
  }
  speakLocally(text, languageOption('en').speechLocale, onEnd);
}

function haltOutput(): void {
  stopAudio().catch(() => undefined);
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    return;
  }
  Promise.resolve(Speech.stop()).catch(() => undefined);
}

/** Stops speech that plays now and cancels any speak() still loading its voice or audio. */
export function stopSpeaking(): void {
  speechGen++;
  haltOutput();
}
