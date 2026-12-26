import firebaseConfig from '../../firebase-applet-config.json';
import { Settings, Location, WeatherData } from '../types';
import { getWeatherInfo } from './weatherService';
import { getCachedWeatherData, getCityKey } from '../lib/storage';

declare global {
  interface Window {
    OneSignalDeferred?: any[];
    OneSignal?: any;
    gonative?: {
      onesignal?: {
        setTag?: (tag: { key: string; value: string }) => void;
      };
    };
  }
}

export const tagDeviceLocation = (cityName: string, lat: number, lon: number) => {
  if (typeof window !== 'undefined') {
    // 1. Tag via GoNative wrapper if active
    if (window.gonative?.onesignal?.setTag) {
      window.gonative.onesignal.setTag({ key: "city", value: cityName });
      window.gonative.onesignal.setTag({ key: "lat", value: lat.toString() });
      window.gonative.onesignal.setTag({ key: "lon", value: lon.toString() });
    }
    
    // 2. Tag via web standard OneSignal deferred setup
    safeOneSignal(async (OneSignal: any) => {
      try {
        if (OneSignal.User?.addTags) {
          await OneSignal.User.addTags({
            city: cityName,
            lat: lat.toString(),
            lon: lon.toString()
          });
          console.log("OneSignal web tags synced successfully:", cityName);
        } else if (OneSignal.sendTags) {
          await OneSignal.sendTags({
            city: cityName,
            lat: lat.toString(),
            lon: lon.toString()
          });
          console.log("OneSignal web tags synced via legacy sendTags:", cityName);
        }
      } catch (err) {
        console.warn("OneSignal web device location tagging failed:", err);
      }
    });
  }
};

// ============================================================================
// STEP 1 — ONESIGNAL INIT WITH SAFE WRAPPERS
// ============================================================================
const ONESIGNAL_APP_ID = "d78d4db3-2898-4f81-8bba-c8b5b719ee1b";

export const safeOneSignal = async (callback: (OneSignal: any) => Promise<void> | void) => {
  try {
    if (typeof window === "undefined") return;
    if (typeof (window as any).OneSignalDeferred === "undefined") {
      (window as any).OneSignalDeferred = [];
    }
    (window as any).OneSignalDeferred.push(async (OneSignal: any) => {
      try {
        await callback(OneSignal);
      } catch (e: any) {
        console.warn("OneSignal error within callback:", e?.message || e);
      }
    });
  } catch (e) {
    console.warn("OneSignal wrapper error:", e);
  }
};

export const SafeNotif = {
  async init(): Promise<boolean> {
    try {
      if (typeof window === "undefined") return false;
      if (!("Notification" in window)) {
        console.warn("Notifications not supported");
        return false;
      }
      const NativeNotif = (window as any).Notification;
      if (!NativeNotif) {
        return false;
      }
      if (NativeNotif.permission === "granted") {
        return true;
      }
      if (NativeNotif.permission !== "denied") {
        const perm = await NativeNotif.requestPermission();
        return perm === "granted";
      }
      return false;
    } catch (e: any) {
      console.warn("Notification init failed:", e?.message || e);
      return false;
    }
  },

  async send(title: string, body: string, icon: string = "/icon-192.png"): Promise<boolean> {
    try {
      if (typeof window === "undefined") return false;
      // Method 1 — Service Worker (works on HTTPS)
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready.catch(() => null);

        if (reg && 'showNotification' in reg) {
          await reg.showNotification(title, {
            body,
            icon,
            badge: icon,
            vibrate: [100, 50, 100],
            tag: "nimbus",
            renotify: true,
          });
          console.log("Notification sent via SW:", title);
          return true;
        }
      }

      // Method 2 — Direct (only works locally)
      if (typeof window !== "undefined" && "Notification" in window) {
        const NativeNotif = (window as any).Notification;
        if (NativeNotif && NativeNotif.permission === "granted") {
          new NativeNotif(title, { body, icon });
          return true;
        }
      }

      console.warn("No notification method available");
      return false;

    } catch (e: any) {
      // NEVER crash the app for notifications
      console.warn("Notification failed:", e?.message || e);
      return false;
    }
  },

  getPermission(): "granted" | "denied" | "default" {
    try {
      if (typeof window === "undefined") return "default";
      if (!("Notification" in window)) return "default";
      const NativeNotif = (window as any).Notification;
      return NativeNotif ? NativeNotif.permission : "default";
    } catch (e) {
      return "default";
    }
  }
};

safeOneSignal(async (OneSignal: any) => {
  await OneSignal.init({
    appId: ONESIGNAL_APP_ID,
    serviceWorkerPath: "OneSignalSDKWorker.js",
    serviceWorkerParam: { scope: "/" },
    notifyButton: { enable: false },
    allowLocalhostAsSecureOrigin: true,
  });

  console.log("OneSignal initialized");

  const isSubscribed = await OneSignal.User?.PushSubscription?.optedIn ?? false;
  console.log("Push subscribed:", isSubscribed);

  // Sync tags with saved settings on initialization safely
  try {
    if (OneSignal.User?.addTag) {
      OneSignal.User.addTag("morning_summary", NotifSettings.morningEnabled ? "true" : "false");
      OneSignal.User.addTag("night_summary", NotifSettings.nightEnabled ? "true" : "false");
    }
  } catch (e) {
    console.warn("Could not set initial status tags:", e);
  }
});

// Helper safe storage getters/setters
const safeGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
};

const safeSet = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch (e) {}
};

// ============================================================================
// STEP 2 — NOTIFICATION SETTINGS STATE
// ============================================================================
export const NotifSettings = {
  get enabled() { return safeGet("notif_enabled") === "true"; },
  get morningEnabled() { return safeGet("notif_morning") === "true"; },
  get nightEnabled() { return safeGet("notif_night") === "true"; },
  get rainEnabled() { return safeGet("notif_rain") === "true"; },
  get snowEnabled() { return safeGet("notif_snow") === "true"; },
  get stormEnabled() { return safeGet("notif_storm") === "true"; },
  get severeEnabled() { return safeGet("notif_severe") === "true"; },

  set enabled(val: boolean) { safeSet("notif_enabled", val.toString()); },
  set morningEnabled(val: boolean) { safeSet("notif_morning", val.toString()); },
  set nightEnabled(val: boolean) { safeSet("notif_night", val.toString()); },
  set rainEnabled(val: boolean) { safeSet("notif_rain", val.toString()); },
  set snowEnabled(val: boolean) { safeSet("notif_snow", val.toString()); },
  set stormEnabled(val: boolean) { safeSet("notif_storm", val.toString()); },
  set severeEnabled(val: boolean) { safeSet("notif_severe", val.toString()); },

  save(key: string, value: boolean) {
    safeSet(`notif_${key}`, value.toString());
    // Also mirrors directly on setting properties
    if (key === 'enabled') this.enabled = value;
    else if (key === 'morning') this.morningEnabled = value;
    else if (key === 'night') this.nightEnabled = value;
    else if (key === 'rain') this.rainEnabled = value;
    else if (key === 'snow') this.snowEnabled = value;
    else if (key === 'storm') this.stormEnabled = value;
    else if (key === 'severe') this.severeEnabled = value;
  }
};

// Apply saved states to toggles on settings open
export const applyNotifToggleStates = () => {
  const toggles = {
    "toggle-push":    NotifSettings.enabled,
    "toggle-morning": NotifSettings.morningEnabled,
    "toggle-night":   NotifSettings.nightEnabled,
    "toggle-rain":    NotifSettings.rainEnabled,
    "toggle-snow":    NotifSettings.snowEnabled,
    "toggle-storm":   NotifSettings.stormEnabled,
    "toggle-severe":  NotifSettings.severeEnabled,
  };

  Object.entries(toggles).forEach(([id, state]) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) {
      el.checked = state;
      el.closest("[class*='toggle']")?.classList.toggle("active", state);
    }
  });
};

// ============================================================================
// STEP 3 - WIRE TOGGLES CALLS FROM REACT
// ============================================================================
export const wirePushToggle = async (enabled: boolean, showToast?: (msg: string) => void) => {
  NotifSettings.save("enabled", enabled);

  if (enabled) {
    await SafeNotif.init();
  }

  safeOneSignal(async (OneSignal: any) => {
    try {
      if (enabled) {
        if (OneSignal.Notifications?.requestPermission) {
          await OneSignal.Notifications.requestPermission();
        }
        if (OneSignal.User?.PushSubscription?.optIn) {
          await OneSignal.User.PushSubscription.optIn();
        } else if (OneSignal.registerForPushNotifications) {
          await OneSignal.registerForPushNotifications();
        }
      } else {
        if (OneSignal.User?.PushSubscription?.optOut) {
          await OneSignal.User.PushSubscription.optOut();
        }
      }
    } catch (err) {
      console.warn("OneSignal optIn/optOut failed:", err);
    }
  });
};

export const wireMorningToggle = async (enabled: boolean, showToast?: (msg: string) => void) => {
  NotifSettings.save("morning", enabled);

  safeOneSignal(async (OneSignal: any) => {
    try {
      if (OneSignal.User?.addTag) {
        OneSignal.User.addTag("morning_summary", enabled ? "true" : "false");
      }
    } catch (e) {
      console.warn("Failed to set morning tag:", e);
    }
  });

  if (enabled) {
    // Send test notification immediately matches spec
    scheduleMorningSummary();
  }
};

export const wireNightToggle = async (enabled: boolean, showToast?: (msg: string) => void) => {
  NotifSettings.save("night", enabled);

  safeOneSignal(async (OneSignal: any) => {
    try {
      if (OneSignal.User?.addTag) {
        OneSignal.User.addTag("night_summary", enabled ? "true" : "false");
      }
    } catch (e) {
      console.warn("Failed to set night tag:", e);
    }
  });

  if (enabled) {
    scheduleNightSummary();
  }
};

export const wireThresholdToggle = (type: 'rain' | 'snow' | 'storm' | 'severe', enabled: boolean, showToast?: (msg: string) => void) => {
  NotifSettings.save(type, enabled);
};

// ============================================================================
// STEP 4 — SEND NOTIFICATIONS
// ============================================================================
export const sendNotification = (title: string, body: string) => {
  if (!NotifSettings.enabled) return;
  if (typeof window === "undefined") return;

  // If permission is not explicitly granted, do not send notifications at all
  if (SafeNotif.getPermission() !== "granted") {
    console.log("Skipping push notification because permission is not granted.");
    return;
  }

  // Safe direct/SW notification helper (local notifications via service worker, no REST API needed)
  SafeNotif.send(title, body);
};

// Helper emoji picker for specified text summaries
export function getWeatherEmoji(code: number): string {
  if (code === 0) return "☀️";
  if (code === 1 || code === 2) return "⛅";
  if (code === 3) return "☁️";
  if (code >= 45 && code <= 48) return "🌫️";
  if (code >= 51 && code <= 57) return "🌧️";
  if (code >= 61 && code <= 67) return "🌧️";
  if (code >= 71 && code <= 77) return "❄️";
  if (code >= 80 && code <= 82) return "🌧️";
  if (code >= 85 && code <= 86) return "🌨️";
  if (code >= 95 && code <= 99) return "⛈️";
  return "☀️";
}

// ============================================================================
// STEP 5 — MORNING SUMMARY
// ============================================================================
export const buildMorningText = (weatherData: any, cityName: string) => {
  const temp = Math.round(weatherData.current?.temperature ?? 0);
  const feelsLike = Math.round(weatherData.current?.apparentTemperature ?? 0);
  const code = weatherData.current?.weatherCode ?? 0;
  const isDay = weatherData.current?.isDay ?? true;
  
  const icon = getWeatherEmoji(code);
  const condition = getWeatherInfo(code, isDay).label.toLowerCase();

  const title = `${temp}° now`;
  const body = `in ${cityName}\nfeels ${feelsLike}°\n${icon} ${condition} today`;

  return { title, body };
};

export const scheduleMorningSummary = () => {
  // Handled reliably by GitHub Actions server-side script instead
};

// ============================================================================
// STEP 6 — NIGHT SUMMARY
// ============================================================================
export const buildNightText = (weatherData: any, cityName: string) => {
  const tomorrowHigh = Math.round(weatherData.daily?.temperatureMax?.[1] ?? weatherData.current?.temperature ?? 0);
  const code = weatherData.daily?.weatherCode?.[1] ?? weatherData.current?.weatherCode ?? 0;
  
  const icon = getWeatherEmoji(code);
  const condition = getWeatherInfo(code, false).label.toLowerCase();
  const feelsLike = Math.round(weatherData.current?.apparentTemperature ?? 0);

  const title = `${tomorrowHigh}° high tomorrow`;
  const body = `in ${cityName}\nfeels ${feelsLike}°\n${icon} ${condition} overnight`;

  return { title, body };
};

export const scheduleNightSummary = () => {
  // Handled reliably by GitHub Actions server-side script instead
};

// ============================================================================
// STEP 7 — THRESHOLD ALERTS
// ============================================================================
export const getFirstRainHour = (weatherData: any): number => {
  const hourly = weatherData.hourly?.precipitationProbability || [];
  const rainHour = hourly.findIndex(
    (p: number) => p >= 70
  );
  return rainHour > 0 ? rainHour : 2;
};

const ALERT_COOLDOWN_MS = 3 * 60 * 60 * 1000; // 3 hours deduplication per alert type/city

const shouldSendAlert = (alertKey: string): boolean => {
  try {
    const lastSent = Number(localStorage.getItem(`alert_sent_${alertKey}`) || '0');
    if (Date.now() - lastSent < ALERT_COOLDOWN_MS) return false;
    localStorage.setItem(`alert_sent_${alertKey}`, String(Date.now()));
    return true;
  } catch {
    return true;
  }
};

export const checkWeatherAlerts = (weatherData: any, cityName: string, rainThreshold = 70) => {
  if (!NotifSettings.enabled) return;

  const precipArray = weatherData.hourly?.precipitationProbability || [];
  const precip = precipArray.length > 0 ? Math.max(...precipArray.slice(0, 12)) : (weatherData.current?.precipitation > 0 ? 80 : 0);

  const code = weatherData.current?.weatherCode ?? 0;
  const condition = getWeatherInfo(code).label.toLowerCase();
  const safeCity = (cityName || 'local').toLowerCase().replace(/\s+/g, '_');

  // Rain alert — respects user's configured threshold
  if (NotifSettings.rainEnabled && precip >= rainThreshold && shouldSendAlert(`rain_${safeCity}`)) {
    const hours = getFirstRainHour(weatherData);
    sendNotification(
      `🌧 rain coming`,
      `in ${cityName}\n${precip}% chance\nnext ${hours} hrs`
    );
  }

  // Snow alert
  if (NotifSettings.snowEnabled && (
    (code >= 71 && code <= 77) ||
    (code >= 85 && code <= 86)
  ) && shouldSendAlert(`snow_${safeCity}`)) {
    sendNotification(
      `❄️ snow in ${cityName}`,
      `${condition}\nbundle up`
    );
  }

  // Thunderstorm alert
  if (NotifSettings.stormEnabled && (
    code === 95 || code === 96 || code === 99
  ) && shouldSendAlert(`storm_${safeCity}`)) {
    sendNotification(
      `⛈ storm alert`,
      `in ${cityName}\nthunderstorm likely\nstay indoors`
    );
  }

  // Severe weather alert
  if (NotifSettings.severeEnabled && (
    code >= 95 && precip >= 80
  ) && shouldSendAlert(`severe_${safeCity}`)) {
    sendNotification(
      `⚠ severe weather`,
      `in ${cityName}\n${condition}\ntake precautions`
    );
  }
};

// ============================================================================
// COMPATIBILITY MODULE WRAPPERS
// ============================================================================
export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    if (window.self !== window.top) {
      return false;
    }
  } catch (e) {
    return false;
  }
  return true;
}

export function getOneSignal(): any {
  return window.OneSignal || null;
}

export async function initializeOneSignal(onSubscriptionChange?: (playerId: string | null) => void): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      safeOneSignal(async (OneSignal: any) => {
        let playerId = OneSignal.User?.PushSubscription?.id || null;
        if (onSubscriptionChange) {
          onSubscriptionChange(playerId);
          // Listen for asynchronous subscription ID minting/changes after opt-in
          try {
            OneSignal.User?.PushSubscription?.addEventListener?.("change", (event: any) => {
              const newId = event?.current?.id || OneSignal.User?.PushSubscription?.id || null;
              const optedIn = event?.current?.optedIn ?? !!newId;
              onSubscriptionChange(optedIn ? newId : null);
            });
          } catch {
            // ignore if SDK version does not support listener
          }
        }
        resolve(playerId);
      });
    } catch (e) {
      console.warn("Failed retrieving playerId asynchronously:", e);
      resolve(null);
    }
  });
}

export async function requestNotificationPermission(): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      safeOneSignal(async (OneSignal: any) => {
        try {
          if (OneSignal.Notifications?.requestPermission) {
            await OneSignal.Notifications.requestPermission();
          } else if (OneSignal.showNativePrompt) {
            await OneSignal.showNativePrompt();
          }
          let playerId = OneSignal.User?.PushSubscription?.id || null;
          resolve(playerId);
        } catch (err) {
          resolve(null);
        }
      });
    } catch (e) {
      resolve(null);
    }
  });
}

export async function syncUserSettingsToFirebase(
  playerId: string,
  settings: Settings,
  location: Location | null
): Promise<boolean> {
  const projectId = firebaseConfig.projectId;
  const apiKey = firebaseConfig.apiKey;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const fields = [
    'playerId',
    'pushEnabled',
    'timezone',
    'rainThreshold',
    'snowThreshold',
    'alertRainEnabled',
    'alertSnowEnabled',
    'alertThunderstormEnabled',
    'alertSevereEnabled',
    'alertMorningSummaryEnabled',
    'alertNightSummaryEnabled',
    'latitude',
    'longitude',
    'cityName',
    'countryCode',
    'updatedAt'
  ];

  const bodyFields: Record<string, any> = {
    playerId: { stringValue: playerId },
    pushEnabled: { booleanValue: settings.pushEnabled ?? true },
    timezone: { stringValue: timezone },
    rainThreshold: { integerValue: String(settings.rainThreshold ?? 30) },
    snowThreshold: { integerValue: String(settings.snowThreshold ?? 30) },
    alertRainEnabled: { booleanValue: settings.alertRain ?? true },
    alertSnowEnabled: { booleanValue: settings.alertDaily ?? false },
    alertThunderstormEnabled: { booleanValue: settings.stormThreshold ?? true },
    alertSevereEnabled: { booleanValue: settings.alertSevere ?? true },
    alertMorningSummaryEnabled: { booleanValue: settings.alertMorningSummary ?? false },
    alertNightSummaryEnabled: { booleanValue: settings.alertNightSummary ?? false },
    latitude: { doubleValue: location ? location.latitude : 0 },
    longitude: { doubleValue: location ? location.longitude : 0 },
    cityName: { stringValue: location ? location.name : 'Unknown' },
    countryCode: { stringValue: location ? (location.country || '') : '' },
    updatedAt: { integerValue: String(Date.now()) }
  };

  if (location) {
    fields.push('locations');
    bodyFields.locations = {
      arrayValue: {
        values: [
          {
            mapValue: {
              fields: {
                name: { stringValue: location.name || 'Unknown' },
                lat: { doubleValue: location.latitude },
                lon: { doubleValue: location.longitude },
                country: { stringValue: location.country || '' },
                isCurrent: { booleanValue: !!location.isCurrentLocation }
              }
            }
          }
        ]
      }
    };
  }

  const updateMaskQuery = fields.map(f => `updateMask.fieldPaths=${f}`).join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/users/${playerId}?${updateMaskQuery}&key=${apiKey}`;

  try {
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ fields: bodyFields })
    });

    return response.ok;
  } catch {
    return false;
  }
}

export async function fetchUserSettingsFromFirebase(
  playerId: string
): Promise<Partial<Settings> | null> {
  const projectId = firebaseConfig.projectId;
  const apiKey = firebaseConfig.apiKey;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/users/${playerId}?key=${apiKey}`;

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/json'
      }
    });

    if (!response.ok) return null;

    const data = await response.json();
    if (!data.fields) return null;

    const f = data.fields;
    
    const getBool = (field: any) => field?.booleanValue ?? null;
    const getInt = (field: any) => field?.integerValue ? parseInt(field.integerValue, 10) : null;

    const fetchedSettings: Partial<Settings> = {};

    if (getBool(f.alertRainEnabled) !== null) fetchedSettings.alertRain = getBool(f.alertRainEnabled);
    if (getBool(f.alertSnowEnabled) !== null) fetchedSettings.alertDaily = getBool(f.alertSnowEnabled);
    if (getBool(f.alertThunderstormEnabled) !== null) fetchedSettings.stormThreshold = getBool(f.alertThunderstormEnabled);
    if (getBool(f.alertSevereEnabled) !== null) fetchedSettings.alertSevere = getBool(f.alertSevereEnabled);
    if (getBool(f.alertMorningSummaryEnabled) !== null) fetchedSettings.alertMorningSummary = getBool(f.alertMorningSummaryEnabled);
    if (getBool(f.alertNightSummaryEnabled) !== null) fetchedSettings.alertNightSummary = getBool(f.alertNightSummaryEnabled);
    if (getInt(f.rainThreshold) !== null) fetchedSettings.rainThreshold = getInt(f.rainThreshold);
    if (getInt(f.snowThreshold) !== null) fetchedSettings.snowThreshold = getInt(f.snowThreshold);

    return fetchedSettings;
  } catch (error) {
    return null;
  }
}

export async function syncAllLocationsToFirebase(
  playerId: string,
  locations: Location[],
  settings: Settings
): Promise<boolean> {
  console.log("syncAllLocationsToFirebase called:", 
    playerId, locations?.length, "locations");
  if (!playerId || !locations || locations.length === 0) {
    return false;
  }

  const projectId = firebaseConfig.projectId;
  const apiKey = firebaseConfig.apiKey;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  // Build array of location map values for Firestore REST API
  const locationValues = locations.map(loc => ({
    mapValue: {
      fields: {
        name: { stringValue: loc.name || 'Unknown' },
        lat: { doubleValue: loc.latitude },
        lon: { doubleValue: loc.longitude },
        country: { stringValue: loc.country || '' },
        isCurrent: { booleanValue: !!loc.isCurrentLocation },
      }
    }
  }));

  const primaryLoc = locations.find(l => l.isCurrentLocation) || locations[0];

  const fields = [
    'playerId',
    'pushEnabled',
    'timezone',
    'locations',
    'latitude',
    'longitude',
    'cityName',
    'countryCode',
    'rainThreshold',
    'snowThreshold',
    'alertMorningSummaryEnabled',
    'alertNightSummaryEnabled',
    'alertSevereEnabled',
    'alertRainEnabled',
    'alertSnowEnabled',
    'alertThunderstormEnabled',
    'updatedAt'
  ];

  const updateMaskQuery = fields.map(f => `updateMask.fieldPaths=${f}`).join('&');
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/users/${playerId}?${updateMaskQuery}&key=${apiKey}`;

  const body = {
    fields: {
      playerId: { stringValue: playerId },
      pushEnabled: { booleanValue: settings.pushEnabled ?? true },
      timezone: { stringValue: timezone },
      locations: { arrayValue: { values: locationValues } },
      latitude: { doubleValue: primaryLoc.latitude },
      longitude: { doubleValue: primaryLoc.longitude },
      cityName: { stringValue: primaryLoc.name || 'Unknown' },
      countryCode: { stringValue: primaryLoc.country || '' },
      rainThreshold: { integerValue: String(settings.rainThreshold ?? 30) },
      snowThreshold: { integerValue: String(settings.snowThreshold ?? 30) },
      alertMorningSummaryEnabled: { booleanValue: settings.alertMorningSummary ?? false },
      alertNightSummaryEnabled: { booleanValue: settings.alertNightSummary ?? false },
      alertSevereEnabled: { booleanValue: settings.alertSevere ?? true },
      alertRainEnabled: { booleanValue: settings.alertRain ?? true },
      alertSnowEnabled: { booleanValue: settings.alertDaily ?? false },
      alertThunderstormEnabled: { booleanValue: settings.stormThreshold ?? true },
      updatedAt: { integerValue: String(Date.now()) }
    }
  };

  console.log("Firestore URL:", url);
  console.log("Firestore body:", JSON.stringify(body));

  try {
    const response = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(body)
    });

    console.log("Firestore response status:", response.status);
    const responseText = await response.text();
    console.log("Firestore response body:", responseText);

    if (!response.ok) {
      console.warn('Firestore sync failed:', response.status, responseText);
      return false;
    }

    console.log('Synced', locations.length, 'locations to Firebase for', playerId);
    return true;
  } catch (error) {
    console.warn('Firestore sync error:', error);
    return false;
  }
}

