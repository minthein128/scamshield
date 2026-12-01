import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';

export type ShieldVerdict = 'safe' | 'careful' | 'danger';

export interface ShieldFlag {
  family: string;
  label: string;
  evidence?: string;
  severity: 'low' | 'medium' | 'high';
}

/** Response of POST /v1/check (docs/api-contract.md). */
export interface ShieldCheckResult {
  id: string;
  createdAt: string;
  kind: string;
  verdict: ShieldVerdict;
  score: number;
  title: string;
  summary: string;
  spokenWarning?: string;
  scamType?: string;
  flags: ShieldFlag[];
  linkChecks?: unknown[];
  actions?: unknown[];
  model?: string;
}

/** Labels the overlay shows: verdict and error chips, card buttons and the voice companion. Missing keys fall back to English. */
export const COMPANION_STRING_KEYS = [
  'name',
  'appName',
  'verdictSafe',
  'verdictCareful',
  'verdictDanger',
  'chipOffline',
  'chipRateLimited',
  'chipBusy',
  'chipNotChecked',
  'tapToRetry',
  'a11yShield',
  'a11yCheckScreen',
  'a11yChecking',
  'a11yShowDetails',
  'a11yExpanded',
  'errNoConnection',
  'errTooMany',
  'errBusy',
  'errTooLarge',
  'errCapture',
  'errCaptureDenied',
  'errFailed',
  'captureCancelled',
  'sharingNotice',
  'dismiss',
  'fullReport',
  'showDetails',
  'closeShield',
  'ask',
  'whatWeChecked',
  'previewClose',
  'askA11y',
  'talkA11y',
  'listening',
  'muted',
  'paused',
  'thinking',
  'speaking',
  'checking',
  'warning',
  'rechecking',
  'connecting',
  'endA11y',
  'voiceChip',
  'micDenied',
  'needsForeground',
  'unavailable',
  'rateLimited',
  'busy',
  'notFound',
  'endedCap',
  'muteA11y',
  'unmuteA11y',
] as const;

export type CompanionStringKey = (typeof COMPANION_STRING_KEYS)[number];

export interface ShieldStartOptions {
  /** Defaults to EXPO_PUBLIC_API_URL. */
  apiUrl?: string;
  /** Tried when apiUrl is unreachable. Defaults to the other built-in host. */
  fallbackApiUrl?: string;
  language?: 'en' | 'id' | 'tl' | 'my' | 'th';
  /** Firebase ID token sent as a Bearer header. Optional; without it the server limits by IP. */
  authToken?: string;
  /** ISO country codes from the profile; the voice companion uses them to pick verified hotlines. */
  home?: string;
  destination?: string;
  /** The user's opt-in to share scam patterns from screen checks. Native treats a missing value as false. */
  shareSignals?: boolean;
  /** Voice companion labels in the user's language. */
  strings?: Partial<Record<CompanionStringKey, string>>;
}

/** 'request': Android 13+ can show the system "Add tile" prompt. 'manual': the user edits quick settings. 'none': no tile. */
export type QuickSettingsTileSupport = 'request' | 'manual' | 'none';

export type AddTileResult = 'added' | 'already' | 'declined' | 'error' | 'unsupported';

export interface ShieldSubscription {
  remove(): void;
}

interface ShieldModuleType {
  hasOverlayPermission(): Promise<boolean>;
  requestOverlayPermission(): Promise<boolean>;
  startShield(options?: ShieldStartOptions): Promise<boolean>;
  setAuthToken(token: string | null): Promise<boolean>;
  setShareSignals(enabled: boolean): Promise<boolean>;
  updateShieldLanguage(language: string, strings: ShieldStartOptions['strings'] | null): Promise<boolean>;
  stopShield(): Promise<boolean>;
  quickExit(): Promise<boolean>;
  isShieldRunning(): Promise<boolean>;
  checkScreenNow(): Promise<void>;
  getShieldResult(id: string): Promise<string | null>;
  takeUnsyncedResults(): Promise<string[]>;
  quickSettingsTileSupport(): Promise<QuickSettingsTileSupport>;
  requestAddTile(label: string | null): Promise<AddTileResult>;
  addListener(
    event: 'onShieldResult',
    listener: (e: { id: string; json: string }) => void
  ): ShieldSubscription;
  addListener(event: 'onShieldState', listener: (e: { running: boolean }) => void): ShieldSubscription;
}

let nativeShieldModule: ShieldModuleType | null = null;

if (Platform.OS === 'android') {
  try {
    nativeShieldModule = requireNativeModule('ShieldModule');
  } catch (e) {
    console.warn('[ShieldModule] Native module not loaded, using fallback mock:', e);
  }
}

const MOCK_RESULT: ShieldCheckResult = {
  id: 'chk_mock_0001',
  createdAt: '2026-01-01T00:00:00.000Z',
  kind: 'screen',
  verdict: 'danger',
  score: 88,
  title: 'This looks like a job scam',
  summary: 'The chat asks you to pay a fee before you start work and to move to a private app.',
  spokenWarning: 'Stop. This looks like a job scam. Do not pay anything.',
  scamType: 'job_trafficking',
  flags: [
    { family: 'payment_route', label: 'Fee before work', evidence: 'Send 5,000 baht for your visa first', severity: 'high' },
    { family: 'pressure', label: 'Rush', evidence: 'Reply in 10 minutes or lose the job', severity: 'medium' },
    { family: 'too_good', label: 'Pay too high', evidence: '$3,000 a month, no experience', severity: 'medium' },
  ],
  model: 'mock',
};

let mockRunning = false;
let mockOverlayGranted = false;
const mockListeners = new Set<(r: ShieldCheckResult) => void>();

export async function hasOverlayPermission(): Promise<boolean> {
  if (nativeShieldModule) {
    try {
      return await nativeShieldModule.hasOverlayPermission();
    } catch {
      return false;
    }
  }
  return mockOverlayGranted;
}

/** Resolves true when the permission is granted or the system settings screen opened for it. */
export async function requestOverlayPermission(): Promise<boolean> {
  if (nativeShieldModule) {
    try {
      return await nativeShieldModule.requestOverlayPermission();
    } catch {
      return false;
    }
  }
  mockOverlayGranted = true;
  return true;
}

const PRIMARY_API_URL = (process.env.EXPO_PUBLIC_STABLE_API_URL?.trim() || 'https://saferoute-api.akkhayar.com').replace(/\/+$/, '');
const FALLBACK_API_URL = (process.env.EXPO_PUBLIC_FALLBACK_API_URL?.trim() || 'https://sg-dev-808112092414.asia-southeast1.run.app').replace(/\/+$/, '');

/** The built-in host that is not `apiUrl`. */
export function defaultFallbackUrl(apiUrl: string): string {
  const current = apiUrl.trim().replace(/\/+$/, '');
  return [PRIMARY_API_URL, FALLBACK_API_URL].find(u => u !== current) ?? '';
}

export async function startShield(options?: ShieldStartOptions): Promise<boolean> {
  if (nativeShieldModule) {
    try {
      const apiUrl = options?.apiUrl || process.env.EXPO_PUBLIC_API_URL || '';
      const fallbackApiUrl = options?.fallbackApiUrl ?? defaultFallbackUrl(apiUrl);
      return await nativeShieldModule.startShield({ ...options, apiUrl, fallbackApiUrl });
    } catch (e) {
      console.warn('Native startShield error:', e);
      return false;
    }
  }
  setMockRunning(true);
  return true;
}

/** Updates the running shield's scam-pattern sharing choice. Off unless the user opted in. */
export async function setShieldShareSignals(enabled: boolean): Promise<boolean> {
  if (!nativeShieldModule) return true;
  try {
    return await nativeShieldModule.setShareSignals(enabled);
  } catch {
    return false;
  }
}

/** Moves the shield to a new language without a restart or a new capture consent; the tile keeps it. */
export async function updateShieldLanguage(
  language: NonNullable<ShieldStartOptions['language']>,
  strings?: ShieldStartOptions['strings']
): Promise<boolean> {
  if (!nativeShieldModule) return true;
  try {
    return await nativeShieldModule.updateShieldLanguage(language, strings ?? null);
  } catch {
    return false;
  }
}

/** Replaces the token used by the running shield. Call it when the ID token refreshes. */
export async function setShieldAuthToken(token: string | null): Promise<boolean> {
  if (!nativeShieldModule) return true;
  try {
    return await nativeShieldModule.setAuthToken(token);
  } catch {
    return false;
  }
}

/** Removes the bubble and sends the stopped state before it resolves; the service finishes after. */
export async function stopShield(): Promise<boolean> {
  if (nativeShieldModule) {
    try {
      return await nativeShieldModule.stopShield();
    } catch (e) {
      console.warn('Native stopShield error:', e);
      return false;
    }
  }
  setMockRunning(false);
  return true;
}

/** Stops the shield, closes the app and its recents card, then ends the process. Throws without the native module. */
export async function quickExit(): Promise<void> {
  if (!nativeShieldModule) throw new Error('ShieldModule is not available');
  await nativeShieldModule.quickExit();
}

export async function isShieldRunning(): Promise<boolean> {
  if (nativeShieldModule) {
    try {
      return await nativeShieldModule.isShieldRunning();
    } catch {
      return false;
    }
  }
  return mockRunning;
}

/** Same as tapping the bubble. The result arrives through addShieldResultListener. */
export async function checkScreenNow(): Promise<void> {
  if (nativeShieldModule) {
    await nativeShieldModule.checkScreenNow();
    return;
  }
  if (!mockRunning) throw new Error('Shield is not running');
  setTimeout(() => {
    const result = { ...MOCK_RESULT, createdAt: new Date().toISOString() };
    mockListeners.forEach((cb) => cb(result));
  }, 800);
}

export function addShieldResultListener(
  callback: (result: ShieldCheckResult) => void
): ShieldSubscription {
  if (nativeShieldModule) {
    return nativeShieldModule.addListener('onShieldResult', (e) => {
      try {
        callback(JSON.parse(e.json) as ShieldCheckResult);
      } catch (err) {
        console.warn('[ShieldModule] Bad result payload:', err);
      }
    });
  }
  mockListeners.add(callback);
  return { remove: () => mockListeners.delete(callback) };
}

const mockStateListeners = new Set<(running: boolean) => void>();

function setMockRunning(running: boolean) {
  mockRunning = running;
  mockStateListeners.forEach((cb) => cb(running));
}

/**
 * Called when the shield service has actually started or stopped, including a stop from the
 * bubble's close target. startShield resolves before the service has started.
 */
export function addShieldStateListener(callback: (running: boolean) => void): ShieldSubscription {
  if (nativeShieldModule) {
    return nativeShieldModule.addListener('onShieldState', (e) => callback(e.running === true));
  }
  mockStateListeners.add(callback);
  return { remove: () => mockStateListeners.delete(callback) };
}

/** Result of a recent check by id, for the saferoute://report/<id> deep link. */
export async function getShieldResult(id: string): Promise<ShieldCheckResult | null> {
  if (nativeShieldModule) {
    try {
      const json = await nativeShieldModule.getShieldResult(id);
      return json ? (JSON.parse(json) as ShieldCheckResult) : null;
    } catch {
      return null;
    }
  }
  return id === MOCK_RESULT.id ? MOCK_RESULT : null;
}

/** Results produced while no JS listener was attached. Call on app start, then save them. */
export async function takeUnsyncedResults(): Promise<ShieldCheckResult[]> {
  if (!nativeShieldModule) return [];
  try {
    const list = await nativeShieldModule.takeUnsyncedResults();
    return list.map((json) => JSON.parse(json) as ShieldCheckResult);
  } catch {
    return [];
  }
}

/** Whether the "Kakwe shield" Quick Settings tile can be offered, and how. */
export async function quickSettingsTileSupport(): Promise<QuickSettingsTileSupport> {
  if (!nativeShieldModule) return 'none';
  try {
    return await nativeShieldModule.quickSettingsTileSupport();
  } catch {
    return 'none';
  }
}

/** Shows the Android 13+ system prompt that adds the shield tile to quick settings. Call it while the app is in front. */
export async function requestAddQuickSettingsTile(label?: string): Promise<AddTileResult> {
  if (!nativeShieldModule) return 'unsupported';
  try {
    return await nativeShieldModule.requestAddTile(label ?? null);
  } catch {
    return 'error';
  }
}

export default {
  hasOverlayPermission,
  requestOverlayPermission,
  startShield,
  setShieldAuthToken,
  setShieldShareSignals,
  updateShieldLanguage,
  stopShield,
  quickExit,
  isShieldRunning,
  checkScreenNow,
  addShieldResultListener,
  addShieldStateListener,
  getShieldResult,
  takeUnsyncedResults,
  quickSettingsTileSupport,
  requestAddQuickSettingsTile,
};
