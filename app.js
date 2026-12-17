/**
 * SwellPro · Marine Telemetry & Surf Forecasting Engine
 * Real-time GPS positioning, Open-Meteo Marine + Weather APIs,
 * Astronomical Harmonic Tide Engine & Offline-first PWA.
 */

const state = {
  lat: 43.3858,
  lon: -2.6989,
  spotName: 'Mundaka · Bizkaia',
  source: 'GPS',
  marineData: null,
  weatherData: null,
  selectedDayIndex: 0,
  units: {
    height: localStorage.getItem('sp_unit_height') || 'm',
    wind: localStorage.getItem('sp_unit_wind') || 'kt',
    temp: localStorage.getItem('sp_unit_temp') || 'c'
  },
  deferredPrompt: null
};

// DOM Elements
const $ = (id) => document.getElementById(id);

// Puente con la app Android (APK). No existe cuando se abre como web/PWA.
const native = window.SurfTideAndroid || null;

function syncNativeSpot() {
  if (!native) return;
  try { native.saveSpot(state.lat, state.lon, state.spotName || '', state.source !== 'MANUAL'); } catch {}
}

function syncNativeUnits() {
  if (!native) return;
  try { native.saveUnits(state.units.height, state.units.wind, state.units.temp); } catch {}
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// Compass helpers
function degToCompass(deg) {
  if (deg === null || deg === undefined || isNaN(deg)) return '--';
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(deg / 22.5) % 16];
}

// Unit converters
function fmtHeight(meters) {
  if (meters == null || isNaN(meters)) return '--';
  if (state.units.height === 'ft') return (meters * 3.28084).toFixed(1);
  return meters.toFixed(1);
}

function heightUnitLabel() {
  return state.units.height === 'ft' ? 'ft' : 'm';
}

function fmtWind(kmh) {
  if (kmh == null || isNaN(kmh)) return '--';
  if (state.units.wind === 'kt') return Math.round(kmh * 0.539957);
  return Math.round(kmh);
}

function windUnitLabel() {
  return state.units.wind === 'kt' ? 'kt' : 'km/h';
}

function fmtTemp(c) {
  if (c == null || isNaN(c)) return '--';
  if (state.units.temp === 'f') return Math.round((c * 9) / 5 + 32);
  return Math.round(c);
}

function tempUnitLabel() {
  return state.units.temp === 'f' ? '°F' : '°C';
}

// Surf quality algorithm (0 - 5 stars)
function evaluateSurfCondition(heightM, periodS, windKmh, windDir, swellDir) {
  if (heightM < 0.35) {
    return { stars: 1, label: 'PLATO / MUY PEQUEÑO', cls: 'flat' };
  }
  let score = 0;
  // Height score
  if (heightM >= 0.8 && heightM <= 2.8) score += 2.2;
  else if (heightM > 2.8) score += 1.8;
  else score += 1.1;

  // Period score
  if (periodS >= 14) score += 2.0;
  else if (periodS >= 11) score += 1.5;
  else if (periodS >= 8) score += 0.9;
  else score += 0.3;

  // Wind alignment vs swell direction (opposite wind = offshore)
  const angleDiff = Math.abs(((windDir - swellDir + 540) % 360) - 180);
  if (windKmh < 12) {
    score += 1.0; // Glassy
  } else if (angleDiff < 55) {
    score += windKmh < 28 ? 1.1 : 0.6; // Offshore
  } else if (angleDiff < 115) {
    score += 0.3; // Cross-shore
  } else {
    score -= 0.7; // Onshore
  }

  const stars = Math.max(1, Math.min(5, Math.round(score)));
  if (stars >= 5) return { stars: 5, label: 'ÉPICO · TUBOS / LIMPIO', cls: 'epic' };
  if (stars === 4) return { stars: 4, label: 'CONDICIONES ÓPTIMAS', cls: 'good' };
  if (stars === 3) return { stars: 3, label: 'SURFEABLE · DIVERTIDO', cls: 'fair' };
  if (stars === 2) return { stars: 2, label: 'MOVIDO / VIENTO', cls: 'fair' };
  return { stars: 1, label: 'CONDICIONES POBRES', cls: 'flat' };
}

function getWindRelation(windDir, swellDir, windKmh) {
  if (windKmh < 10) return { text: 'GLASSY', cls: 'offshore' };
  const angleDiff = Math.abs(((windDir - swellDir + 540) % 360) - 180);
  if (angleDiff < 55) return { text: 'OFFSHORE', cls: 'offshore' };
  if (angleDiff < 115) return { text: 'CROSS-SHORE', cls: 'cross' };
  return { text: 'ONSHORE', cls: 'onshore' };
}

function getWetsuitRecommendation(waterC) {
  if (waterC == null || isNaN(waterC)) return 'Neopreno: 3/2 mm recomendado';
  if (waterC < 12) return 'Neopreno: 5/4 mm + Escarpines y Capucha';
  if (waterC < 15) return 'Neopreno: 4/3 mm sellado';
  if (waterC < 19) return 'Neopreno: 3/2 mm completo';
  if (waterC < 23) return 'Neopreno: Shorty 2/2 mm o Licra';
  return 'Bañador / Boardshorts';
}

function weatherCodeToEmoji(code) {
  if (code === 0) return '☀️';
  if (code <= 3) return '⛅';
  if (code <= 48) return '🌫️';
  if (code <= 67) return '🌧️';
  if (code <= 77) return '❄️';
  if (code <= 82) return '🌦️';
  return '⛈️';
}

// Iconos del tiempo animados (SVG) en lugar de emojis
let wxIconSeq = 0;
function weatherIconSVG(code) {
  const u = `wx${++wxIconSeq}`; // ids únicos: los degradados fallan si se repiten en pestañas ocultas
  const sun = `<g class="wx-sun"><circle cx="24" cy="24" r="9" fill="url(#${u}Sun)"/>
    <g class="wx-rays" stroke="#fbbf24" stroke-width="2.4" stroke-linecap="round">
      ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="24" y1="7" x2="24" y2="11" transform="rotate(${a} 24 24)"/>`).join('')}
    </g></g>`;
  const cloud = (x = 0, y = 0, fill = `url(#${u}Cloud)`) =>
    `<path class="wx-cloud" transform="translate(${x} ${y})" d="M14 36h22a8 8 0 0 0 0-16 11 11 0 0 0-21-2 7.5 7.5 0 0 0-1 18z" fill="${fill}"/>`;
  const drops = `<g class="wx-rain" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round">
      <line x1="18" y1="40" x2="16" y2="45"/><line x1="25" y1="40" x2="23" y2="45"/><line x1="32" y1="40" x2="30" y2="45"/></g>`;
  const flakes = `<g class="wx-rain" fill="#e0f2fe"><circle cx="17" cy="43" r="1.8"/><circle cx="25" cy="44" r="1.8"/><circle cx="33" cy="43" r="1.8"/></g>`;
  const bolt = `<path class="wx-bolt" d="M26 36l-5 8h4l-2 7 7-10h-4l2-5z" fill="#facc15"/>`;
  const fog = `<g stroke="#94a3b8" stroke-width="2.4" stroke-linecap="round" class="wx-fog"><line x1="10" y1="40" x2="38" y2="40"/><line x1="14" y1="45" x2="34" y2="45"/></g>`;
  let body;
  if (code === 0) body = sun;
  else if (code <= 3) body = `<g transform="translate(-6 -6) scale(0.85)">${sun}</g>${cloud(2, 0)}`;
  else if (code <= 48) body = `${cloud(0, -4)}${fog}`;
  else if (code <= 67) body = `${cloud(0, -4, `url(#${u}CloudDark)`)}${drops}`;
  else if (code <= 77) body = `${cloud(0, -4)}${flakes}`;
  else if (code <= 82) body = `<g transform="translate(-6 -6) scale(0.85)">${sun}</g>${cloud(2, -4)}${drops}`;
  else body = `${cloud(0, -6, `url(#${u}CloudDark)`)}${bolt}`;
  return `<svg class="wx-icon" viewBox="0 0 48 52" aria-hidden="true">
    <defs>
      <radialGradient id="${u}Sun" cx="0.4" cy="0.35"><stop offset="0" stop-color="#fff7cc"/><stop offset="1" stop-color="#f59e0b"/></radialGradient>
      <linearGradient id="${u}Cloud" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cbd5e1"/></linearGradient>
      <linearGradient id="${u}CloudDark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cbd5e1"/><stop offset="1" stop-color="#64748b"/></linearGradient>
    </defs>${body}</svg>`;
}

// Astronomical Harmonic Tide Model calibrated by coordinates & lunar phase
function computeTideSeries(lat, lon, targetDate = new Date()) {
  const dayStart = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 0, 0, 0);
  const synodicMonth = 29.53058867;
  const knownNewMoon = new Date('2026-01-18T19:52:00Z').getTime();
  const daysSinceNew = (dayStart.getTime() - knownNewMoon) / 86400000;
  const lunarCyclePos = ((daysSinceNew % synodicMonth) + synodicMonth) % synodicMonth;
  const lunarAngle = (lunarCyclePos / synodicMonth) * 2 * Math.PI;

  // Spring/Neap factor (coef 35 to 112)
  const springFactor = 0.5 + 0.5 * Math.cos(2 * lunarAngle);
  const coef = Math.round(38 + springFactor * 72);

  // Tidal range depends on latitude/basin (Mediterranean small, Atlantic meso/macro)
  const isMed = lat > 35 && lat < 45 && lon > -5.3 && lon < 36;
  const baseMean = isMed ? 0.45 : 2.35;
  const baseAmp = isMed ? 0.18 : (1.05 + springFactor * 0.95);

  // Phase shift from longitude + M2 lunar progression (50.47 min/day)
  const daysFromEpoch = dayStart.getTime() / 86400000;
  const m2PeriodHours = 12.4206012;
  const s2PeriodHours = 12.0;
  const lonPhase = (lon * Math.PI) / 180;
  const basePhase = ((daysFromEpoch * 24) % m2PeriodHours) * (2 * Math.PI / m2PeriodHours) + lonPhase;

  const points = [];
  for (let m = 0; m <= 1440; m += 15) {
    const h = m / 60;
    const m2 = Math.cos((2 * Math.PI * h) / m2PeriodHours - basePhase);
    const s2 = 0.34 * Math.cos((2 * Math.PI * h) / s2PeriodHours - basePhase * 1.03);
    const height = Math.max(0.08, baseMean + baseAmp * (0.76 * m2 + 0.24 * s2));
    points.push({ minutes: m, hour: h, height });
  }

  // Find extrema (High & Low tides)
  const extrema = [];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1].height;
    const curr = points[i].height;
    const next = points[i + 1].height;
    if (curr > prev && curr >= next) {
      extrema.push({ type: 'PLEAMAR', kind: 'high', minutes: points[i].minutes, height: curr });
    } else if (curr < prev && curr <= next) {
      extrema.push({ type: 'BAJAMAR', kind: 'low', minutes: points[i].minutes, height: curr });
    }
  }

  // Current interpolated height & trend
  const nowMinutes = targetDate.getHours() * 60 + targetDate.getMinutes();
  const idx = Math.min(points.length - 2, Math.floor(nowMinutes / 15));
  const currentHeight = points[idx].height;
  const rising = points[idx + 1].height >= currentHeight;

  // Moon metadata
  const illum = Math.round(((1 - Math.cos(lunarAngle)) / 2) * 100);
  let phaseName = 'Luna Nueva';
  let moonEmoji = '🌑';
  if (lunarCyclePos < 1.8) { phaseName = 'Luna Nueva'; moonEmoji = '🌑'; }
  else if (lunarCyclePos < 5.5) { phaseName = 'Luna Creciente'; moonEmoji = '🌒'; }
  else if (lunarCyclePos < 9.2) { phaseName = 'Cuarto Creciente'; moonEmoji = '🌓'; }
  else if (lunarCyclePos < 12.9) { phaseName = 'Gibosa Creciente'; moonEmoji = '🌔'; }
  else if (lunarCyclePos < 16.6) { phaseName = 'Luna Llena'; moonEmoji = '🌕'; }
  else if (lunarCyclePos < 20.3) { phaseName = 'Gibosa Menguante'; moonEmoji = '🌖'; }
  else if (lunarCyclePos < 24.0) { phaseName = 'Cuarto Menguante'; moonEmoji = '🌗'; }
  else if (lunarCyclePos < 27.7) { phaseName = 'Luna Menguante'; moonEmoji = '🌘'; }

  return { points, extrema, currentHeight, rising, coef, illum, phaseName, moonEmoji };
}

function formatMinutesToHHMM(totalMin) {
  const h = Math.floor(totalMin / 60) % 24;
  const m = Math.floor(totalMin % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function renderTideSVG(tideObj) {
  const svg = $('tide-svg');
  // La gráfica se dibuja al tamaño real del hueco (sin deformar los textos)
  const box = svg.getBoundingClientRect();
  const w = Math.round(box.width) || 600;
  const h = Math.round(box.height) || 175;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  state.lastTide = tideObj;
  const padTop = 20;
  const padBottom = 18;

  const heights = tideObj.points.map((p) => p.height);
  const minH = Math.min(...heights) * 0.85;
  const maxH = Math.max(...heights) * 1.12;
  const range = Math.max(0.2, maxH - minH);

  const toX = (min) => (min / 1440) * w;
  const toY = (val) => h - padBottom - ((val - minH) / range) * (h - padTop - padBottom);

  let pathD = '';
  tideObj.points.forEach((p, idx) => {
    const x = toX(p.minutes).toFixed(1);
    const y = toY(p.height).toFixed(1);
    pathD += idx === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
  });

  const areaD = `${pathD} L ${w} ${h} L 0 ${h} Z`;

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowX = toX(nowMin).toFixed(1);
  const nowY = toY(tideObj.currentHeight).toFixed(1);

  const markers = tideObj.extrema
    .slice(0, 4)
    .map((ex) => {
      const cx = toX(ex.minutes).toFixed(1);
      const cy = toY(ex.height).toFixed(1);
      const labelY = ex.kind === 'high' ? Math.max(14, Number(cy) - 8) : Math.min(h - 20, Number(cy) + 15);
      return `
        <circle cx="${cx}" cy="${cy}" r="4" fill="#050f1a" stroke="#00e5ff" stroke-width="2" />
        <text x="${cx}" y="${labelY}" fill="#8fb3d4" font-size="11" font-weight="700" text-anchor="middle">
          ${formatMinutesToHHMM(ex.minutes)}
        </text>
      `;
    })
    .join('');

  svg.innerHTML = `
    <defs>
      <linearGradient id="tideGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#00e5ff" stop-opacity="0.42">
          <animate attributeName="stop-opacity" values="0.32;0.5;0.32" dur="4s" repeatCount="indefinite" />
        </stop>
        <stop offset="100%" stop-color="#0284c7" stop-opacity="0.03" />
      </linearGradient>
      <linearGradient id="tideLine" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#38bdf8" />
        <stop offset="50%" stop-color="#00e5ff" />
        <stop offset="100%" stop-color="#5eead4" />
      </linearGradient>
    </defs>
    <line x1="0" y1="${h - padBottom}" x2="${w}" y2="${h - padBottom}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
    <path d="${areaD}" fill="url(#tideGrad)" />
    <path d="${pathD}" fill="none" stroke="url(#tideLine)" stroke-width="3" stroke-linecap="round" />
    ${markers}
    <line x1="${nowX}" y1="8" x2="${nowX}" y2="${h - padBottom}" stroke="#34d399" stroke-width="1.5" stroke-dasharray="4 3" />
    <circle cx="${nowX}" cy="${nowY}" r="6" fill="none" stroke="#34d399" stroke-width="2">
      <animate attributeName="r" values="6;16" dur="1.8s" repeatCount="indefinite" />
      <animate attributeName="opacity" values="0.9;0" dur="1.8s" repeatCount="indefinite" />
    </circle>
    <circle cx="${nowX}" cy="${nowY}" r="6" fill="#34d399" stroke="#050f1a" stroke-width="2" />
    <text x="4" y="${h - 4}" fill="#5a7d9e" font-size="10" font-weight="700">00:00</text>
    <text x="${w * 0.25}" y="${h - 4}" fill="#5a7d9e" font-size="10" font-weight="700" text-anchor="middle">06:00</text>
    <text x="${w * 0.5}" y="${h - 4}" fill="#5a7d9e" font-size="10" font-weight="700" text-anchor="middle">12:00</text>
    <text x="${w * 0.75}" y="${h - 4}" fill="#5a7d9e" font-size="10" font-weight="700" text-anchor="middle">18:00</text>
    <text x="${w - 4}" y="${h - 4}" fill="#5a7d9e" font-size="10" font-weight="700" text-anchor="end">24:00</text>
  `;
}

// Fetch real Marine + Weather telemetry from Open-Meteo
async function fetchMarineAndWeather(lat, lon) {
  const marineUrl = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=wave_height,wave_direction,wave_period,wind_wave_height,wind_wave_direction,wind_wave_period,swell_wave_height,swell_wave_direction,swell_wave_period,sea_surface_temperature&hourly=wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_period,sea_level_height_msl&forecast_days=7&timezone=auto`;
  const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index&hourly=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation&daily=sunrise,sunset&forecast_days=7&timezone=auto`;

  const [mRes, wRes] = await Promise.all([fetch(marineUrl), fetch(weatherUrl)]);
  if (!mRes.ok || !wRes.ok) throw new Error('Error de red en API marina');

  const marineData = await mRes.json();
  const weatherData = await wRes.json();

  state.marineData = marineData;
  state.weatherData = weatherData;
  syncNativeSpot();

  localStorage.setItem(
    'sp_last_cache',
    JSON.stringify({ lat, lon, spotName: state.spotName, marineData, weatherData, ts: Date.now() })
  );

  renderAll();
}

// Reverse geocoding for GPS coordinates
async function resolveLocationName(lat, lon) {
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=es`
    );
    const data = await res.json();
    const city = data.locality || data.city || data.principalSubdivision || 'Costa Local';
    const region = data.principalSubdivision && data.principalSubdivision !== city ? ` · ${data.principalSubdivision}` : '';
    state.spotName = `${city}${region}`;
  } catch {
    state.spotName = `Spot GPS (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`;
  }
}

function renderAll() {
  const m = state.marineData?.current;
  const w = state.weatherData?.current;
  const daily = state.weatherData?.daily;

  $('spot-name').textContent = state.spotName;
  const latDir = state.lat >= 0 ? 'N' : 'S';
  const lonDir = state.lon >= 0 ? 'E' : 'W';
  $('spot-coords').textContent = `${Math.abs(state.lat).toFixed(4)}° ${latDir}, ${Math.abs(state.lon).toFixed(4)}° ${lonDir} · Actualizado ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;

  if (m && w) {
    const waveH = m.wave_height ?? 0;
    const waveP = m.wave_period ?? 8;
    const swellDir = m.swell_wave_direction ?? m.wave_direction ?? 290;
    const windSpd = w.wind_speed_10m ?? 0;
    const windDir = w.wind_direction_10m ?? 0;

    // Rating
    const rating = evaluateSurfCondition(waveH, waveP, windSpd, windDir, swellDir);
    $('surf-stars').textContent = '★'.repeat(rating.stars) + '☆'.repeat(5 - rating.stars);
    const badge = $('surf-label');
    badge.textContent = rating.label;
    badge.className = `rating-badge ${rating.cls}`;

    // Wave Energy approximation: E ≈ 0.49 * H^2 * T (kW/m -> kJ proxy)
    const energy = Math.round(0.49 * waveH * waveH * waveP * 10);
    $('wave-energy').textContent = `${energy} kJ`;

    // Primary Metrics
    $('wave-height').textContent = fmtHeight(waveH);
    document.querySelectorAll('.metric-unit')[0].textContent = heightUnitLabel();
    const setMin = fmtHeight(waveH * 0.85);
    const setMax = fmtHeight(waveH * 1.25);
    $('wave-range').textContent = `Series: ${setMin} - ${setMax} ${heightUnitLabel()}`;

    $('wave-period').textContent = Math.round(waveP);
    $('swell-quality').textContent = waveP >= 13 ? 'Groundswell de fondo' : waveP >= 9 ? 'Mar de fondo medio' : 'Mar de viento corto';

    $('swell-arrow').style.transform = `rotate(${(swellDir + 180) % 360}deg)`;
    $('swell-dir').textContent = `${Math.round(swellDir)}° (${degToCompass(swellDir)})`;

    // Swell components
    const sw1H = fmtHeight(m.swell_wave_height ?? waveH);
    const sw1P = Math.round(m.swell_wave_period ?? waveP);
    const sw1D = Math.round(m.swell_wave_direction ?? swellDir);
    $('primary-swell-txt').textContent = `${sw1H} ${heightUnitLabel()} @ ${sw1P} s · ${sw1D}° ${degToCompass(sw1D)}`;

    const wwH = fmtHeight(m.wind_wave_height ?? 0);
    const wwP = Math.round(m.wind_wave_period ?? 0);
    const wwD = Math.round(m.wind_wave_direction ?? windDir);
    $('wind-wave-txt').textContent = `${wwH} ${heightUnitLabel()} @ ${wwP} s · ${wwD}° ${degToCompass(wwD)}`;

    // Wind card
    const windRel = getWindRelation(windDir, swellDir, windSpd);
    const windBadge = $('wind-type-badge');
    windBadge.textContent = windRel.text;
    windBadge.className = `badge-mini ${windRel.cls}`;

    $('wind-speed').textContent = fmtWind(windSpd);
    document.querySelector('.wind-speed-box .unit-sm').textContent = windUnitLabel();
    $('wind-arrow').style.transform = `rotate(${(windDir + 90) % 360}deg)`;
    $('wind-dir-txt').textContent = `${Math.round(windDir)}° ${degToCompass(windDir)}`;
    $('wind-gusts').textContent = `Rachas: ${fmtWind(w.wind_gusts_10m ?? windSpd)} ${windUnitLabel()}`;

    // Weather & Water card
    $('weather-icon').innerHTML = weatherIconSVG(w.weather_code ?? 0);
    $('air-temp').textContent = fmtTemp(w.temperature_2m);
    const waterC = m.sea_surface_temperature ?? (w.temperature_2m - 2.5);
    $('water-temp').textContent = fmtTemp(waterC);
    document.querySelectorAll('.weather-main .unit-sm').forEach((el) => (el.textContent = tempUnitLabel()));
    $('wetsuit-rec').textContent = getWetsuitRecommendation(waterC);

    // Telemetry strip
    $('uv-index').textContent = (w.uv_index ?? 0).toFixed(1);
    $('pressure-val').textContent = `${Math.round(w.surface_pressure ?? 1013)} hPa`;
    if (daily?.sunrise?.[0]) {
      $('sunrise-val').textContent = daily.sunrise[0].split('T')[1];
      $('sunset-val').textContent = daily.sunset[0].split('T')[1];
    }
  }

  // Tides
  const tideToday = computeTideSeries(state.lat, state.lon, new Date());
  $('tide-height-now').textContent = `${fmtHeight(tideToday.currentHeight)} ${heightUnitLabel()}`;
  const trendEl = $('tide-trend');
  trendEl.textContent = tideToday.rising ? `▲ SUBIENDO · COEF ${tideToday.coef}` : `▼ BAJANDO · COEF ${tideToday.coef}`;
  trendEl.className = `tide-trend ${tideToday.rising ? 'rising' : 'falling'}`;

  renderTideSVG(tideToday);

  $('tide-events').innerHTML = tideToday.extrema
    .slice(0, 4)
    .map(
      (ex) => `
      <div class="tide-event-pill">
        <span class="tide-event-type ${ex.kind}">${ex.type}</span>
        <span class="tide-event-time">${formatMinutesToHHMM(ex.minutes)}</span>
        <span class="tide-event-h">${fmtHeight(ex.height)} ${heightUnitLabel()}</span>
      </div>
    `
    )
    .join('');

  // Moon & Multi-day Tides Tab
  $('moon-visual').textContent = tideToday.moonEmoji;
  $('moon-phase-name').textContent = tideToday.phaseName;
  $('moon-illum').textContent = `Iluminación: ${tideToday.illum}% · Coeficiente estimado: ${tideToday.coef}`;

  renderMultiDayTides();
  renderForecastTab();
}

// ---------- Panel de previsión 7 días (estilo tabla de surf/viento) ----------
// Escalas de color: [valor, color]. Se interpola entre puntos.
const SCALE_WAVE = [[0, '#13314f'], [0.5, '#1767a0'], [1, '#0ea5a4'], [1.5, '#22c55e'], [2.2, '#eab308'], [3, '#f97316'], [4.5, '#ef4444'], [6, '#a21caf']];
const SCALE_PERIOD = [[4, '#13314f'], [7, '#1767a0'], [10, '#0ea5a4'], [13, '#22c55e'], [16, '#a3e635'], [19, '#eab308']];
const SCALE_WIND = [[0, '#13314f'], [5, '#155e95'], [9, '#0ea5e9'], [13, '#22c55e'], [17, '#eab308'], [22, '#f97316'], [28, '#ef4444'], [36, '#a21caf']];
const SCALE_TEMP = [[0, '#1e40af'], [10, '#0ea5e9'], [17, '#14b8a6'], [23, '#eab308'], [30, '#f97316'], [38, '#ef4444']];

function scaleColor(scale, v) {
  if (v == null || isNaN(v)) return 'transparent';
  if (v <= scale[0][0]) return scale[0][1];
  for (let i = 1; i < scale.length; i++) {
    if (v <= scale[i][0]) {
      const [v0, c0] = scale[i - 1];
      const [v1, c1] = scale[i];
      const t = (v - v0) / (v1 - v0);
      const a = parseInt(c0.slice(1), 16), b = parseInt(c1.slice(1), 16);
      const mix = (sh) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
      return `rgb(${mix(16)},${mix(8)},${mix(0)})`;
    }
  }
  return scale[scale.length - 1][1];
}

function textOn(bg) {
  const m = bg.match(/\d+/g);
  if (!m && bg.startsWith('#')) {
    const n = parseInt(bg.slice(1), 16);
    return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 150 ? '#04121f' : '#fff';
  }
  if (!m) return '#fff';
  return m[0] * 0.299 + m[1] * 0.587 + m[2] * 0.114 > 150 ? '#04121f' : '#fff';
}

// Flecha que indica hacia dónde va (viento/olas vienen DE la dirección dada)
function dirArrow(deg, color = 'currentColor') {
  if (deg == null) return '';
  return `<svg class="fc-arrow" viewBox="0 0 24 24" style="transform:rotate(${(deg + 180) % 360}deg)"><path d="M12 3l6 16-6-4-6 4z" fill="${color}"/></svg>`;
}

function renderForecastTab() {
  const mH = state.marineData?.hourly;
  const wH = state.weatherData?.hourly;
  if (!mH || !wH) return;

  const times = wH.time;
  const mIndex = new Map(mH.time.map((t, i) => [t, i]));
  const sun = state.weatherData?.daily;
  const nowKey = new Date();
  const firstDay = times[0].slice(0, 10);

  // Columnas cada 3 h desde la franja actual hasta 7 días
  const nowSlot = Math.floor(nowKey.getHours() / 3) * 3;
  const cols = [];
  for (let i = 0; i < times.length; i++) {
    const [d, hm] = times[i].split('T');
    const h = Number(hm.slice(0, 2));
    if (h % 3 !== 0) continue;
    if (d === firstDay && h < nowSlot) continue;
    cols.push({ i, d, h, mi: mIndex.get(times[i]) });
  }
  if (!cols.length) return;
  state.selectedDayIndex = 0;

  // Marea: nivel del mar del modelo marino si existe; si no, el motor armónico local
  const tideCache = {};
  const tideAt = (c) => {
    const lvl = c.mi != null ? mH.sea_level_height_msl?.[c.mi] : null;
    if (lvl != null) {
      const prev = mH.sea_level_height_msl?.[c.mi - 1];
      const next = mH.sea_level_height_msl?.[c.mi + 1];
      return { h: lvl, rising: next != null ? next >= lvl : prev != null ? lvl >= prev : null };
    }
    if (!tideCache[c.d]) tideCache[c.d] = computeTideSeries(state.lat, state.lon, new Date(`${c.d}T12:00`));
    const pts = tideCache[c.d].points;
    const k = Math.min(pts.length - 2, (c.h * 60) / 15);
    return { h: pts[k].height, rising: pts[k + 1].height >= pts[k].height };
  };

  const isNight = (c) => {
    const di = sun?.time?.indexOf(c.d);
    if (di == null || di < 0) return c.h < 7 || c.h > 19;
    const sr = Number(sun.sunrise[di].slice(11, 13));
    const ss = Number(sun.sunset[di].slice(11, 13));
    return c.h + 1.5 < sr || c.h > ss;
  };

  // Cabecera por días
  const dayGroups = [];
  cols.forEach((c, idx) => {
    const last = dayGroups[dayGroups.length - 1];
    if (last && last.d === c.d) last.n++;
    else dayGroups.push({ d: c.d, n: 1, first: idx });
  });
  const dayLabel = (d, k) => {
    const dt = new Date(`${d}T12:00`);
    const wd = dt.toLocaleDateString('es-ES', { weekday: 'short' }).replace('.', '');
    return `${k === 0 ? 'Hoy' : wd.charAt(0).toUpperCase() + wd.slice(1)} ${dt.getDate()}`;
  };

  const cell = (c, html, extra = '', style = '') =>
    `<td class="${isNight(c) ? 'night ' : ''}${c.h === 0 ? 'day-start ' : ''}${extra}" style="${style}">${html}</td>`;
  const colored = (c, v, scale, txt) => {
    const bg = scaleColor(scale, v);
    return cell(c, txt, 'fc-color', `background:${bg};color:${textOn(bg)}`);
  };

  const hU = heightUnitLabel();
  const wU = windUnitLabel();
  const rows = [];
  const row = (label, unit, fn, cls = '') =>
    rows.push(`<tr class="${cls}"><th>${label}${unit ? `<small>${unit}</small>` : ''}</th>${cols.map(fn).join('')}</tr>`);

  row('Hora', '', (c) => cell(c, String(c.h).padStart(2, '0'), 'fc-hour'));
  row('Olas', hU, (c) => {
    const v = c.mi != null ? mH.wave_height[c.mi] : null;
    return colored(c, v, SCALE_WAVE, v == null ? '–' : fmtHeight(v));
  });
  row('Periodo', 's', (c) => {
    const v = c.mi != null ? mH.wave_period[c.mi] : null;
    return colored(c, v, SCALE_PERIOD, v == null ? '–' : Math.round(v));
  });
  row('Dir. olas', '', (c) => cell(c, dirArrow(c.mi != null ? mH.wave_direction[c.mi] : null, '#7dd3fc'), 'fc-dir'));
  row('Viento', wU, (c) => {
    const kmh = wH.wind_speed_10m[c.i];
    return colored(c, kmh / 1.852, SCALE_WIND, fmtWind(kmh));
  });
  row('Rachas', wU, (c) => {
    const kmh = wH.wind_gusts_10m?.[c.i];
    return colored(c, kmh != null ? kmh / 1.852 : null, SCALE_WIND, kmh == null ? '–' : fmtWind(kmh));
  });
  row('Dir. viento', '', (c) => {
    const wd = wH.wind_direction_10m[c.i];
    const swd = c.mi != null ? mH.wave_direction[c.mi] : null;
    const rel = getWindRelation(wd, swd ?? wd, wH.wind_speed_10m[c.i]);
    const col = rel.cls === 'offshore' ? '#34d399' : rel.cls === 'cross' ? '#fbbf24' : '#fb7185';
    return cell(c, dirArrow(wd, col), 'fc-dir');
  });
  row('Tiempo', '', (c) => cell(c, weatherIconSVG(wH.weather_code[c.i] ?? 0), 'fc-wx'));
  row('Lluvia', 'mm', (c) => {
    const p = wH.precipitation?.[c.i];
    return cell(c, p ? (p < 1 ? p.toFixed(1) : Math.round(p)) : '', p > 0 ? 'fc-rain' : '');
  });
  row('Temp.', tempUnitLabel(), (c) => {
    const t = wH.temperature_2m[c.i];
    return colored(c, t, SCALE_TEMP, fmtTemp(t));
  });
  row('Marea', 'm', (c) => {
    const t = tideAt(c);
    const arrow = t.rising == null ? '' : t.rising ? '<i class="up">▲</i>' : '<i class="down">▼</i>';
    return cell(c, `${t.h.toFixed(1)}${arrow}`, 'fc-tide');
  });
  row('Surf', '', (c) => {
    const v = c.mi != null ? mH.wave_height[c.mi] : null;
    if (v == null) return cell(c, '');
    const r = evaluateSurfCondition(v, mH.wave_period[c.mi] ?? 8, wH.wind_speed_10m[c.i], wH.wind_direction_10m[c.i], mH.wave_direction[c.mi] ?? 0);
    return cell(c, `<span class="fc-stars s${r.stars}">${'★'.repeat(r.stars)}</span>`, 'fc-rate');
  });

  const head = `<tr class="fc-days"><th></th>${dayGroups
    .map((g, k) => `<th colspan="${g.n}" class="day-start" data-first="${g.first}">${dayLabel(g.d, k)}</th>`)
    .join('')}</tr>`;

  $('hourly-list').innerHTML = `<div class="fc-scroll" id="fc-scroll"><table class="fc-table"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div>`;

  // Botones de día: saltan a ese día dentro de la tabla
  $('day-pills').innerHTML = dayGroups
    .map((g, k) => `<button class="day-pill ${k === state.selectedDayIndex ? 'active' : ''}" data-k="${k}">${dayLabel(g.d, k)}</button>`)
    .join('');
  const scroller = $('fc-scroll');
  const firstCellOf = (k) => scroller.querySelector(`tbody tr td:nth-of-type(${dayGroups[k].first + 1})`);
  document.querySelectorAll('.day-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = Number(btn.dataset.k);
      state.selectedDayIndex = k;
      document.querySelectorAll('.day-pill').forEach((b) => b.classList.toggle('active', b === btn));
      const td = firstCellOf(k);
      const labelW = scroller.querySelector('tbody th').offsetWidth;
      if (td) scroller.scrollTo({ left: td.offsetLeft - labelW, behavior: 'smooth' });
    });
  });
  // Al desplazar a mano, se marca el día visible
  scroller.addEventListener('scroll', () => {
    const labelW = scroller.querySelector('tbody th').offsetWidth;
    const x = scroller.scrollLeft + labelW + 4;
    let k = 0;
    dayGroups.forEach((g, idx) => { const td = firstCellOf(idx); if (td && td.offsetLeft <= x) k = idx; });
    if (k !== state.selectedDayIndex) {
      state.selectedDayIndex = k;
      document.querySelectorAll('.day-pill').forEach((b) => b.classList.toggle('active', Number(b.dataset.k) === k));
    }
  }, { passive: true });
}

function renderMultiDayTides() {
  let html = '';
  for (let d = 0; d < 5; d++) {
    const dt = new Date();
    dt.setDate(dt.getDate() + d);
    const tide = computeTideSeries(state.lat, state.lon, dt);
    const title =
      d === 0
        ? 'Hoy'
        : d === 1
        ? 'Mañana'
        : dt.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });

    const pills = tide.extrema
      .slice(0, 4)
      .map(
        (ex) => `
        <div class="tide-event-pill">
          <span class="tide-event-type ${ex.kind}">${ex.type}</span>
          <span class="tide-event-time">${formatMinutesToHHMM(ex.minutes)}</span>
          <span class="tide-event-h">${fmtHeight(ex.height)} ${heightUnitLabel()}</span>
        </div>
      `
      )
      .join('');

    html += `
      <article class="card">
        <div class="card-header-mini">
          <strong style="text-transform:capitalize;font-size:0.9rem">${title}</strong>
          <span class="badge-mini offshore">COEF ${tide.coef}</span>
        </div>
        <div class="tide-events-grid">${pills}</div>
      </article>
    `;
  }
  $('multi-day-tides').innerHTML = html;
}

// GPS Geolocation flow
function locateUserGPS(silent = false) {
  if (!('geolocation' in navigator)) {
    if (!silent) showToast('GPS no disponible. Selecciona un spot.');
    fetchMarineAndWeather(state.lat, state.lon);
    return;
  }

  $('location-source').textContent = 'BUSCANDO SATÉLITES GPS...';
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      state.lat = pos.coords.latitude;
      state.lon = pos.coords.longitude;
      state.source = 'GPS';
      $('location-source').textContent = `GPS PRECISO (±${Math.round(pos.coords.accuracy)}m)`;
      $('spot-select').value = 'gps';
      await resolveLocationName(state.lat, state.lon);
      await fetchMarineAndWeather(state.lat, state.lon);
      if (!silent) showToast(`Ubicación actualizada: ${state.spotName}`);
    },
    async () => {
      $('location-source').textContent = 'SPOT PREDEFINIDO (SIN PERMISO GPS)';
      $('spot-select').value = '43.3858,-2.6989,Mundaka (Bizkaia)';
      await fetchMarineAndWeather(state.lat, state.lon);
      if (!silent) showToast('Activa el GPS para detectar tu playa automáticamente');
    },
    { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
  );
}

// Event Listeners & Navigation
function initEvents() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.tab).classList.add('active');
    });
  });

  $('btn-gps').addEventListener('click', () => locateUserGPS(false));

  $('spot-select').addEventListener('change', async (e) => {
    const val = e.target.value;
    if (val === 'gps') {
      locateUserGPS(false);
      return;
    }
    const [latStr, lonStr, name] = val.split(',');
    state.lat = parseFloat(latStr);
    state.lon = parseFloat(lonStr);
    state.spotName = name;
    state.source = 'MANUAL';
    $('location-source').textContent = 'SPOT SELECCIONADO';
    await fetchMarineAndWeather(state.lat, state.lon);
    showToast(`Cargando telemetría de ${name}`);
  });

  // Unit preferences
  $('unit-height').value = state.units.height;
  $('unit-wind').value = state.units.wind;
  $('unit-temp').value = state.units.temp;

  $('unit-height').addEventListener('change', (e) => {
    state.units.height = e.target.value;
    localStorage.setItem('sp_unit_height', e.target.value);
    syncNativeUnits();
    renderAll();
  });

  $('unit-wind').addEventListener('change', (e) => {
    state.units.wind = e.target.value;
    localStorage.setItem('sp_unit_wind', e.target.value);
    syncNativeUnits();
    renderAll();
  });

  $('unit-temp').addEventListener('change', (e) => {
    state.units.temp = e.target.value;
    localStorage.setItem('sp_unit_temp', e.target.value);
    syncNativeUnits();
    renderAll();
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    $('btn-install').classList.remove('hidden');
  });

  const triggerInstall = async () => {
    if (state.deferredPrompt) {
      state.deferredPrompt.prompt();
      const { outcome } = await state.deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        $('btn-install').classList.add('hidden');
        showToast('¡SwellPro instalada en tu móvil!');
      }
      state.deferredPrompt = null;
    } else {
      showToast('Usa "Añadir a pantalla de inicio" en el menú de tu navegador');
    }
  };

  $('btn-install').addEventListener('click', triggerInstall);
  $('btn-install-panel').addEventListener('click', triggerInstall);
}

// Register Service Worker for Offline Mobile Installation
if ('serviceWorker' in navigator && !native) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Dentro del APK: la tarjeta de "Instalar" pasa a ser "Añadir widget"
function setupNativeWidgetCard() {
  if (!native) return;
  const card = document.querySelector('.install-guide');
  if (!card) return;
  card.innerHTML = `
    <h3 class="guide-title">📲 Widget en tu pantalla de inicio</h3>
    <div class="guide-step">
      <span class="step-badge">Widget</span>
      <p>Muestra mareas, oleaje, viento y tiempo de donde estés. Se actualiza solo cada 30 minutos; pulsa <strong>↻</strong> en el widget para refrescarlo al momento.</p>
    </div>
    <div class="guide-step">
      <span class="step-badge">Manual</span>
      <p>Mantén pulsado un hueco de la pantalla de inicio → <strong>Widgets</strong> → <strong>SurfTide</strong>.</p>
    </div>
    <button id="btn-add-widget" class="btn-primary full-width">Añadir widget a la pantalla</button>`;
  $('btn-add-widget').addEventListener('click', () => native.pinWidget());
  const navLabel = document.querySelector('[data-tab="tab-settings"] span');
  if (navLabel) navLabel.textContent = 'Widget / Ajustes';
}

window.addEventListener('resize', () => { if (state.lastTide) renderTideSVG(state.lastTide); });

// Boot
initEvents();
setupNativeWidgetCard();
syncNativeUnits();
const cached = localStorage.getItem('sp_last_cache');
if (cached) {
  try {
    const parsed = JSON.parse(cached);
    state.lat = parsed.lat;
    state.lon = parsed.lon;
    state.spotName = parsed.spotName;
    state.marineData = parsed.marineData;
    state.weatherData = parsed.weatherData;
    renderAll();
  } catch {}
}
locateUserGPS(true);
