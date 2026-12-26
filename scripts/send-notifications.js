const APP_ID     = process.env.ONESIGNAL_APP_ID;
const REST_KEY   = process.env.ONESIGNAL_REST_KEY;

// Handle GitHub Actions cron jitter: if the 15:30 UTC night summary triggers a few minutes late,
// the workflow falls through to "severe", so detect the night window directly here too.
const RAW_TYPE = process.argv[2] || "severe";
const nowUtc = new Date();
const utcHour = nowUtc.getUTCHours();
const utcMin = nowUtc.getUTCMinutes();
const isDelayedNightWindow =
  RAW_TYPE === "severe" &&
  ((utcHour === 15 && utcMin >= 20) || (utcHour === 16 && utcMin < 15));
const NOTIF_TYPE = isDelayedNightWindow ? "night" : RAW_TYPE;

const FIREBASE_PROJECT_ID = "nimbus-8e720";
const FIREBASE_API_KEY    = "AIzaSyDhGKcNiaBmNTO0U6JSBo5mu5n0_vSevPM";
const FIREBASE_DB_ID      = "ai-studio-42655dd6-4763-475c-a28c-d0f99b200092";

console.log("Script started, type:", NOTIF_TYPE);
console.log("APP_ID present:", !!APP_ID);
console.log("REST_KEY present:", !!REST_KEY);

const osHeaders = {
  "Content-Type": "application/json",
  "Authorization": `Key ${REST_KEY}`,
};

function parseUserDoc(doc) {
  const f = doc.fields || {};
  const playerId = f.playerId?.stringValue || doc.name?.split("/").pop();
  if (!playerId) return null;

  // Respect explicit opt-out
  if (f.pushEnabled?.booleanValue === false) return null;

  // Support BOTH `locations` array AND top-level `latitude`/`longitude`/`cityName`
  const locationValues = f.locations?.arrayValue?.values || [];
  const locations = locationValues
    .map(v => {
      const m = v.mapValue?.fields || {};
      return {
        name: m.name?.stringValue || "your area",
        lat: parseFloat(m.lat?.doubleValue ?? m.lat?.integerValue ?? 0),
        lon: parseFloat(m.lon?.doubleValue ?? m.lon?.integerValue ?? 0),
        isCurrent: m.isCurrent?.booleanValue || false,
      };
    })
    .filter(l => l.lat !== 0 || l.lon !== 0);

  let primary = locations.find(l => l.isCurrent) || locations[0];
  if (!primary) {
    const lat = parseFloat(f.latitude?.doubleValue ?? f.latitude?.integerValue ?? 0);
    const lon = parseFloat(f.longitude?.doubleValue ?? f.longitude?.integerValue ?? 0);
    if (lat !== 0 || lon !== 0) {
      primary = {
        name: f.cityName?.stringValue || "your area",
        lat,
        lon,
        isCurrent: true,
      };
    }
  }

  if (!primary) return null;

  return {
    playerId,
    cityName: primary.name,
    lat: primary.lat,
    lon: primary.lon,
    alertMorning: f.alertMorningSummaryEnabled?.booleanValue ?? true,
    alertNight: f.alertNightSummaryEnabled?.booleanValue ?? true,
    alertSevere: f.alertSevereEnabled?.booleanValue ?? true,
    alertRain: f.alertRainEnabled?.booleanValue ?? true,
    alertSnow: f.alertSnowEnabled?.booleanValue ?? false,
    alertStorm: f.alertThunderstormEnabled?.booleanValue ?? true,
    rainThreshold: parseInt(f.rainThreshold?.integerValue || "50", 10),
    snowThreshold: parseInt(f.snowThreshold?.integerValue || "30", 10),
  };
}

async function getAllUsersFromFirestore() {
  const users = [];
  let pageToken = "";

  do {
    const url =
      `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}` +
      `/databases/${FIREBASE_DB_ID}/documents/users?pageSize=200&key=${FIREBASE_API_KEY}` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");

    const res = await fetch(url);
    if (!res.ok) {
      console.error("Firestore users list failed:", res.status, await res.text());
      break;
    }

    const data = await res.json();
    for (const doc of data.documents || []) {
      const parsed = parseUserDoc(doc);
      if (parsed) users.push(parsed);
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  console.log("Total eligible Firestore users:", users.length);
  return users;
}

async function getWeather(lat, lon) {
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&hourly=weather_code,precipitation_probability,snowfall` +
    `&daily=temperature_2m_max,temperature_2m_min,weather_code` +
    `&timezone=auto`;
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

function getCondition(code) {
  if (code === 0)  return "Clear sky";
  if (code <= 2)   return "Partly cloudy";
  if (code === 3)  return "Overcast";
  if (code <= 48)  return "Foggy";
  if (code <= 57)  return "Drizzle";
  if (code <= 67)  return "Rain";
  if (code <= 77)  return "Snow";
  if (code <= 82)  return "Rain showers";
  if (code <= 86)  return "Snow showers";
  if (code >= 95)  return "Thunderstorm";
  return "Cloudy";
}

async function sendToPlayer(playerId, title, body) {
  // OneSignal v16 modern push targeting with include_subscription_ids + target_channel
  const res = await fetch("https://api.onesignal.com/notifications", {
    method: "POST",
    headers: osHeaders,
    body: JSON.stringify({
      app_id: APP_ID,
      target_channel: "push",
      include_subscription_ids: [playerId],
      headings: { en: title },
      contents: { en: body },
    }),
  });
  if (!res.ok) {
    console.error("Send failed:", res.status, await res.text());
    return false;
  }
  const result = await res.json();
  console.log("Sent:", title, "→ id:", result.id);
  return true;
}

async function run() {
  if (!APP_ID || !REST_KEY) {
    console.error("Missing ONESIGNAL_APP_ID or ONESIGNAL_REST_KEY");
    process.exit(1);
  }

  const users = await getAllUsersFromFirestore();
  if (users.length === 0) {
    console.log("No eligible users. Exiting.");
    return;
  }

  let sent = 0;
  let skipped = 0;

  for (const user of users) {
    const { playerId, cityName, lat, lon } = user;
    console.log("Processing:", cityName, playerId);

    const weather = await getWeather(lat, lon);
    if (!weather?.current || !weather?.daily) {
      skipped++;
      continue;
    }

    const temp         = Math.round(weather.current.temperature_2m);
    const feels        = Math.round(weather.current.apparent_temperature);
    const code         = weather.current.weather_code;
    const windSpeed    = weather.current.wind_speed_10m || 0;
    const high         = Math.round(weather.daily.temperature_2m_max[0]);
    const low          = Math.round(weather.daily.temperature_2m_min[0]);
    const tomorrowHigh = Math.round(weather.daily.temperature_2m_max[1]);
    const tomorrowCode = weather.daily.weather_code[1];

    const next6Codes = (weather.hourly?.weather_code || []).slice(0, 6);
    const next6Prob  = (weather.hourly?.precipitation_probability || []).slice(0, 6);
    const next6Snow  = (weather.hourly?.snowfall || []).slice(0, 6);
    const maxRainProb = Math.max(...next6Prob, 0);
    const maxSnow = Math.max(...next6Snow, 0);
    const hasStormSoon = code >= 95 || next6Codes.some(c => c >= 95);

    if (NOTIF_TYPE === "morning" && user.alertMorning) {
      const ok = await sendToPlayer(
        playerId,
        `${temp}° · Good Morning ☀️`,
        `in ${cityName} · feels ${feels}° · H:${high}° L:${low}°`
      );
      if (ok) sent++;
    } else if (NOTIF_TYPE === "night" && user.alertNight) {
      const ok = await sendToPlayer(
        playerId,
        `${tomorrowHigh}° high tomorrow 🌙`,
        `in ${cityName} · ${getCondition(tomorrowCode)} overnight`
      );
      if (ok) sent++;
    } else if (NOTIF_TYPE === "severe") {
      if (user.alertStorm && hasStormSoon) {
        if (await sendToPlayer(playerId, `⛈ Storm Alert`, `in ${cityName} · Thunderstorm expected soon. Stay indoors.`)) sent++;
      } else if (user.alertSevere && (feels >= 42 || temp <= 2 || windSpeed >= 75)) {
        if (feels >= 42) {
          if (await sendToPlayer(playerId, `🔥 Extreme Heat Alert`, `in ${cityName} · Feels ${feels}°. Stay hydrated.`)) sent++;
        } else if (temp <= 2) {
          if (await sendToPlayer(playerId, `🥶 Extreme Cold Alert`, `in ${cityName} · ${temp}°. Bundle up.`)) sent++;
        } else {
          if (await sendToPlayer(playerId, `💨 High Wind Alert`, `in ${cityName} · Winds reaching ${Math.round(windSpeed)} km/h.`)) sent++;
        }
      } else if (user.alertSnow && maxSnow > 0 && maxRainProb >= user.snowThreshold) {
        if (await sendToPlayer(playerId, `❄️ Snow Alert`, `in ${cityName} · Snowfall expected (${maxRainProb}% chance).`)) sent++;
      } else if (user.alertRain && maxRainProb >= user.rainThreshold) {
        if (await sendToPlayer(playerId, `🌧 Rain Alert`, `in ${cityName} · ${maxRainProb}% chance of rain in the next few hours.`)) sent++;
      } else {
        skipped++;
      }
    } else {
      skipped++;
    }

    await new Promise(r => setTimeout(r, 150));
  }

  console.log(`Done. Sent: ${sent} Skipped: ${skipped}`);
}

run().catch(err => {
  console.error("Crashed:", err);
  process.exit(1);
});
