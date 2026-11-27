const CONFIG = {
    DEFAULT_CENTER: [47, 10],
    DEFAULT_ZOOM: 4,
    NOMINATIM_URL: 'https://nominatim.openstreetmap.org/search',
    OSRM_URL: 'https://router.project-osrm.org/route/v1/driving',
    SECONDS_PER_POINT: 1200,
    MIN_POINTS: 8,
    MAX_POINTS: 48,
    BEARING_WINDOW_M: 150,
    MAX_MAP_MARKERS: 16,
    VERDICT_MARGIN: 0.1,
    SWAP_MIN_SHARE: 0.25,
    SOLAR_CONSTANT: 1361,
    EXAMPLE: { from: 'Budapest', to: 'Rome', time: '07:00', tz: 'Europe/Budapest' }
};

const SIDES = ['front', 'right', 'back', 'left'];
const OPPOSITE = { left: 'right', right: 'left', front: 'back', back: 'front' };

const AppState = {
    route: null,
    points: [],
    layers: [],
    markers: [],
    pointsOverride: null,
    timeZone: 'UTC',
    statusTimeout: null
};

const DOM = {};
let map;

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pct = value => `${Math.round(value * 100)}%`;
const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);
const track = (name, params = {}) => { if (typeof gtag === 'function') gtag('event', name, params); };

const logError = (error, context = '') => {
    console.error(`Error in ${context}:`, error);
    track('exception', { description: `${context}: ${error.message}`, fatal: false });
};

// ---------- Time zones ----------

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const isValidTimeZone = timeZone => {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
        return true;
    } catch {
        return false;
    }
};

const timeZoneOffsetMs = (date, timeZone) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric'
    }).formatToParts(date).map(({ type, value }) => [type, Number(value)]));
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
};

// Interprets a wall-clock date + time in the given IANA time zone; second pass handles DST edges
const zonedTimeToDate = (dateStr, timeStr, timeZone) => {
    const naiveUtc = new Date(`${dateStr}T${timeStr}:00Z`);
    const firstGuess = new Date(naiveUtc.getTime() - timeZoneOffsetMs(naiveUtc, timeZone));
    return new Date(naiveUtc.getTime() - timeZoneOffsetMs(firstGuess, timeZone));
};

const formatTime = (date, timeZone = AppState.timeZone) =>
    date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone });

const formatDay = (date, timeZone = AppState.timeZone) =>
    date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone });

const timeZoneLabel = (timeZone = AppState.timeZone) =>
    timeZone === 'UTC' ? 'UTC' : `${timeZone.split('/').pop().replace(/_/g, ' ')} time`;

const formatDuration = seconds => {
    const totalMinutes = Math.round(seconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
};

const populateTimeZones = () => {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    const all = [...new Set([browserTimeZone(), 'UTC', ...zones])].sort();
    DOM.tz.innerHTML = all.map(zone => `<option value="${zone}">${zone.replace(/_/g, ' ')}</option>`).join('');
    setTimeZone(browserTimeZone());
};

const setTimeZone = timeZone => {
    if (!isValidTimeZone(timeZone)) return;
    if (![...DOM.tz.options].some(option => option.value === timeZone)) {
        DOM.tz.add(new Option(timeZone.replace(/_/g, ' '), timeZone));
    }
    DOM.tz.value = timeZone;
    AppState.timeZone = timeZone;
};

// ---------- URL state ----------

const decodeLegacy = value => {
    try { return decodeURIComponent(value); } catch { return value; }
};

const readUrlParameters = () => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get('from');
    const to = params.get('to');

    if (from) DOM.from.value = decodeLegacy(from);
    if (to) DOM.to.value = decodeLegacy(to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '')) DOM.date.value = params.get('date');

    if (params.get('time')) {
        DOM.time.value = params.get('time');
        if (params.get('tz')) setTimeZone(params.get('tz'));
    } else if (params.get('utctime')) {
        DOM.time.value = params.get('utctime');
        setTimeZone('UTC');
    }

    const points = parseInt(params.get('points'), 10);
    if (points >= 2 && points <= 100) AppState.pointsOverride = points;

    return Boolean(from && to);
};

const writeUrlParameters = () => {
    const params = new URLSearchParams({
        from: DOM.from.value.trim(),
        to: DOM.to.value.trim(),
        date: DOM.date.value,
        time: DOM.time.value,
        tz: AppState.timeZone
    });
    if (AppState.pointsOverride) params.set('points', AppState.pointsOverride);
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
};

// ---------- UI helpers ----------

const showStatus = (message, type = 'info') => {
    clearTimeout(AppState.statusTimeout);
    DOM.status.textContent = message;
    DOM.status.className = `status is-visible${type === 'error' ? ' status--error' : ''}`;
    if (type === 'success') {
        AppState.statusTimeout = setTimeout(() => DOM.status.classList.remove('is-visible'), 3500);
    }
};

const hideStatus = () => {
    clearTimeout(AppState.statusTimeout);
    DOM.status.classList.remove('is-visible');
};

const setFieldError = (input, message) => {
    const error = document.getElementById(`${input.id}-error`);
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    error.textContent = message ?? '';
    error.hidden = !message;
};

const clearFieldErrors = () => [DOM.from, DOM.to].forEach(input => setFieldError(input, null));

const setLoadingState = isLoading => {
    const button = DOM.visualizeBtn;
    button.disabled = isLoading;
    button.setAttribute('aria-busy', String(isLoading));
    button.innerHTML = isLoading
        ? '<span class="spinner" aria-hidden="true"></span><span>Finding the sun…</span>'
        : '<svg aria-hidden="true"><use href="#i-sun"/></svg><span>Find the shady side</span>';
};

// ---------- Data fetching ----------

class FieldError extends Error {
    constructor(input, message) {
        super(message);
        this.input = input;
    }
}

const apiRequest = async (url, errorContext) => {
    let response;
    try {
        response = await fetch(url, { headers: { Accept: 'application/json' } });
    } catch {
        throw new Error(`${errorContext} failed. Check your connection and try again.`);
    }
    if (!response.ok) throw new Error(`${errorContext} failed (${response.status}). Please try again in a moment.`);
    return response.json();
};

const geocodeLocation = async input => {
    const address = input.value.trim();
    const data = await apiRequest(`${CONFIG.NOMINATIM_URL}?format=json&q=${encodeURIComponent(address)}&limit=1`, 'Looking up the location');
    if (data.length === 0) throw new FieldError(input, `We couldn't find "${address}". Try a city or town name.`);
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon), name: data[0].display_name };
};

const calculateRoute = async (fromLocation, toLocation) => {
    const url = `${CONFIG.OSRM_URL}/${fromLocation.lng},${fromLocation.lat};${toLocation.lng},${toLocation.lat}?overview=full&geometries=geojson&annotations=duration`;
    const data = await apiRequest(url, 'Finding a route');
    const route = data.routes?.[0];
    if (data.code !== 'Ok' || !route?.geometry) throw new Error("We couldn't find a driving route between those places.");
    const path = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const segmentDurations = route.legs?.flatMap(leg => leg.annotation?.duration ?? []);
    return {
        path,
        distance: route.distance,
        duration: route.duration,
        segmentDurations: segmentDurations?.length === path.length - 1 ? segmentDurations : null
    };
};

// ---------- Geometry & sun ----------

const getDistance = ([lat1, lng1], [lat2, lng2]) => {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const calculateBearing = (point1, point2) => {
    const lat1 = point1[0] * Math.PI / 180;
    const lat2 = point2[0] * Math.PI / 180;
    const deltaLng = (point2[1] - point1[1]) * Math.PI / 180;
    const y = Math.sin(deltaLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
};

const calculateSunPosition = (latitude, longitude, date) => {
    const sunPosition = SunCalc.getPosition(date, latitude, longitude);
    return {
        elevation: sunPosition.altitude * 180 / Math.PI,
        azimuth: (sunPosition.azimuth * 180 / Math.PI + 180) % 360
    };
};

const getCompassDirection = azimuth => {
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return directions[Math.round(azimuth / 22.5) % 16];
};

const SIDE_ANGLES = { front: 0, right: 90, back: 180, left: 270 };
const NO_SUN = { front: 0, right: 0, back: 0, left: 0 };

// cos of the angle between the sun's compass direction and each side's outward normal, 0 if facing away
const sideCosines = (sunAzimuth, carBearing) => {
    const relativeSunAngle = (sunAzimuth - carBearing + 360) % 360;
    return Object.fromEntries(SIDES.map(side => {
        let angle = Math.abs(relativeSunAngle - SIDE_ANGLES[side]);
        angle = Math.min(angle, 360 - angle);
        return [side, angle <= 90 ? Math.cos(angle * Math.PI / 180) : 0];
    }));
};

const normalize = values => {
    const total = Object.values(values).reduce((sum, val) => sum + val, 0);
    return total > 0
        ? Object.fromEntries(Object.entries(values).map(([key, val]) => [key, val / total]))
        : { ...NO_SUN };
};

// Direction-only split of sunlight between the four sides at one moment (sun height cancels out)
const calculateCarSideExposures = (sunPosition, carBearing) =>
    sunPosition.elevation > 0 ? normalize(sideCosines(sunPosition.azimuth, carBearing)) : { ...NO_SUN };

// Clear-sky direct beam (W/m²): Kasten–Young air mass with Meinel's attenuation model
const directNormalIrradiance = elevation => {
    if (elevation <= 0) return 0;
    const zenith = 90 - elevation;
    const airMass = 1 / (Math.cos(zenith * Math.PI / 180) + 0.50572 * (96.07995 - zenith) ** -1.6364);
    return CONFIG.SOLAR_CONSTANT * 0.7 ** (airMass ** 0.678);
};

// Direct sunlight landing on each vertical side (W/m²): beam × cos(elevation) × cos(horizontal angle)
const calculateSideIrradiance = (sunPosition, carBearing) => {
    if (sunPosition.elevation <= 0) return { ...NO_SUN };
    const onVertical = directNormalIrradiance(sunPosition.elevation) * Math.cos(sunPosition.elevation * Math.PI / 180);
    const cosines = sideCosines(sunPosition.azimuth, carBearing);
    return Object.fromEntries(SIDES.map(side => [side, onVertical * cosines[side]]));
};

const dominantSide = exposures => {
    const side = SIDES.reduce((best, current) => exposures[current] > exposures[best] ? current : best);
    return side === 'left' || side === 'right' ? side : 'axis';
};

const cumulativeDistances = path => {
    const distances = [0];
    for (let i = 1; i < path.length; i++) distances.push(distances[i - 1] + getDistance(path[i - 1], path[i]));
    return distances;
};

// Seconds from departure at each vertex: OSRM's per-segment travel times, scaled so the total
// matches route.duration; falls back to constant speed when annotations are missing
const cumulativeTimes = (route, distances) => {
    const totalLength = distances[distances.length - 1];
    if (!route.segmentDurations) return distances.map(d => totalLength > 0 ? d / totalLength * route.duration : 0);
    const times = [0];
    route.segmentDurations.forEach((seconds, i) => times.push(times[i] + seconds));
    const scale = times[times.length - 1] > 0 ? route.duration / times[times.length - 1] : 0;
    return times.map(t => t * scale);
};

// First index whose value is >= target in an ascending array
const indexAtValue = (values, target) => {
    let low = 0;
    let high = values.length - 1;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (values[mid] < target) low = mid + 1;
        else high = mid;
    }
    return low;
};

const pointCountFor = duration => AppState.pointsOverride
    ?? clamp(Math.round(duration / CONFIG.SECONDS_PER_POINT) + 1, CONFIG.MIN_POINTS, CONFIG.MAX_POINTS);

// Checkpoints are evenly spaced in time; each one sits where the car is at that moment
const calculateAnalysisPoints = (route, startDateTime) => {
    const distances = cumulativeDistances(route.path);
    const times = cumulativeTimes(route, distances);
    const totalLength = distances[distances.length - 1];
    const count = pointCountFor(route.duration);

    return Array.from({ length: count }, (_, i) => {
        const elapsed = i / (count - 1) * route.duration;
        const index = indexAtValue(times, elapsed);
        const along = distances[index];
        const location = route.path[index];
        const behind = route.path[indexAtValue(distances, Math.max(0, along - CONFIG.BEARING_WINDOW_M))];
        const ahead = route.path[indexAtValue(distances, Math.min(totalLength, along + CONFIG.BEARING_WINDOW_M))];
        const carBearing = calculateBearing(behind, ahead);
        const time = new Date(startDateTime.getTime() + elapsed * 1000);
        const sun = calculateSunPosition(location[0], location[1], time);
        const isDaylight = sun.elevation > 0;

        return {
            location,
            time,
            distanceKm: along / 1000,
            sunAzimuth: sun.azimuth,
            sunElevation: sun.elevation,
            carBearing,
            isDaylight,
            exposures: calculateCarSideExposures(sun, carBearing),
            irradiance: calculateSideIrradiance(sun, carBearing),
            dominant: isDaylight ? dominantSide(sideCosines(sun.azimuth, carBearing)) : 'night'
        };
    });
};

// ---------- Verdict ----------

// Best single split where the sun is clearly on one side before and on the other side after
const findSideSwap = daylight => {
    const diffs = daylight.map(point => point.irradiance.right - point.irradiance.left);
    const totalAbs = diffs.reduce((sum, d) => sum + Math.abs(d), 0);
    const total = diffs.reduce((sum, d) => sum + d, 0);
    if (totalAbs === 0) return null;

    let best = null;
    let before = 0;
    for (let k = 1; k < diffs.length; k++) {
        before += diffs[k - 1];
        const after = total - before;
        if (Math.sign(before) === Math.sign(after)) continue;
        if (Math.min(Math.abs(before), Math.abs(after)) < CONFIG.SWAP_MIN_SHARE * totalAbs) continue;
        const score = Math.abs(before) + Math.abs(after);
        if (!best || score > best.score) best = { score, index: k, firstSunny: before > 0 ? 'right' : 'left' };
    }
    return best && { firstSunny: best.firstSunny, swapAt: daylight[best.index].time };
};

const summarizeTrip = points => {
    const daylight = points.filter(point => point.isDaylight);
    const darkCount = points.length - daylight.length;
    if (daylight.length === 0) return { kind: 'night', darkCount };

    // Checkpoints are evenly spaced in time, so summing irradiance is proportional to the sunlight energy per side
    const share = normalize(Object.fromEntries(SIDES.map(side =>
        [side, daylight.reduce((sum, point) => sum + point.irradiance[side], 0)])));

    const swap = findSideSwap(daylight);
    if (swap) return { kind: 'swap', share, darkCount, ...swap };

    const sideTotal = share.left + share.right;
    if (sideTotal === 0 || Math.abs(share.left - share.right) / sideTotal < CONFIG.VERDICT_MARGIN) {
        return { kind: 'either', share, darkCount };
    }
    const sunny = share.left > share.right ? 'left' : 'right';
    return { kind: 'side', share, darkCount, sunny, shady: OPPOSITE[sunny] };
};

const tag = side => `<span class="tag">${side.toUpperCase()}</span>`;

const verdictCopy = summary => {
    const { share } = summary;
    switch (summary.kind) {
        case 'night':
            return { title: 'No sun on this trip.', text: "You'll be driving in the dark, so sit wherever you like." };
        case 'swap': {
            const firstShady = OPPOSITE[summary.firstSunny];
            return {
                title: `Start on the ${tag(firstShady)} side, swap around ${formatTime(summary.swapAt)}.`,
                text: `The sun is on your ${summary.firstSunny} early on and moves to your ${firstShady} later in the trip.`
            };
        }
        case 'either':
            return {
                title: 'Either side works.',
                text: `The sun is mostly ahead of or behind you. Left ${pct(share.left)} · Right ${pct(share.right)}.`
            };
        default:
            return {
                title: `Sit on the ${tag(summary.shady)} side.`,
                text: `The ${summary.sunny} side catches ${pct(share[summary.sunny])} of the sunlight, the ${summary.shady} side only ${pct(share[summary.shady])}.`
            };
    }
};

const renderVerdict = (summary, points) => {
    const copy = verdictCopy(summary);
    DOM.verdictTitle.innerHTML = copy.title;
    DOM.verdictText.textContent = copy.text;

    const note = summary.darkCount > 0 && summary.kind !== 'night'
        ? `${summary.darkCount} of ${points.length} checkpoints are before sunrise or after sunset.`
        : '';
    DOM.verdictNote.textContent = note;
    DOM.verdictNote.hidden = !note;

    const share = summary.share ?? NO_SUN;
    const max = Math.max(...Object.values(share)) || 1;
    const shady = summary.kind === 'side' ? summary.shady : null;

    SIDES.forEach(side => {
        const heat = (0.9 * share[side] / max).toFixed(2);
        const chip = DOM.verdict.querySelector(`.chip-side[data-side="${side}"]`);
        chip.style.setProperty('--heat', heat);
        chip.classList.toggle('chip-side--shade', side === shady);
        chip.querySelector('strong').textContent = summary.share ? pct(share[side]) : '–';
        DOM.verdict.querySelector(`.panel[data-side="${side}"]`).style.setProperty('--heat', heat);
    });
};

// ---------- Timeline, stats, checkpoints ----------

const SIDE_PHRASES = {
    left: 'Sun on your left',
    right: 'Sun on your right',
    axis: 'Sun ahead or behind you',
    night: 'Dark, sun below the horizon'
};

const describePoint = point => {
    const time = formatTime(point.time);
    if (!point.isDaylight) return `${time} · ${SIDE_PHRASES.night}`;
    const height = `${Math.round(point.sunElevation)}° high`;
    return `${time} · ${SIDE_PHRASES[point.dominant]}, ${height} · ${point.distanceKm.toFixed(0)} km in`;
};

const renderTimeline = points => {
    DOM.timelineBar.innerHTML = points.map((point, i) => `
        <li style="--i:${i}">
            <button type="button" class="timeline__seg seg--${point.dominant}" data-index="${i}"
                tabindex="${i === 0 ? 0 : -1}" aria-label="${describePoint(point)}">
                <span class="seg__half seg__half--left"></span><span class="seg__half seg__half--right"></span>
            </button>
        </li>`).join('');
    const first = points[0].time;
    const last = points[points.length - 1].time;
    DOM.timelineStart.textContent = `Depart ${formatTime(first)}`;
    DOM.timelineEnd.textContent = `Arrive ${formatTime(last)}`;
    DOM.timelineReadout.textContent = 'Hover or tap a checkpoint to see where the sun is. Orange marks the side the sun is on.';
};

const renderStats = (route, points) => {
    const start = points[0].time;
    const end = points[points.length - 1].time;
    const stats = [
        ['Distance', `${(route.distance / 1000).toFixed(0)} <small>km</small>`],
        ['Drive time', formatDuration(route.duration)],
        ['Departure', `${formatTime(start)} <small>${timeZoneLabel()}</small>`],
        ['Arrival', `${formatTime(end)} <small>${timeZoneLabel()}${formatDay(end) !== formatDay(start) ? ` · ${formatDay(end)}` : ''}</small>`]
    ];
    DOM.stats.innerHTML = stats.map(([label, value]) => `<div class="stat"><dt>${label}</dt><dd>${value}</dd></div>`).join('');
};

const renderCheckpoints = points => {
    DOM.checkpointRows.innerHTML = points.map((point, i) => `
        <tr>
            <td>${i + 1}</td>
            <td>${formatTime(point.time)}</td>
            <td>${point.distanceKm.toFixed(0)} km</td>
            <td>${point.isDaylight ? `${getCompassDirection(point.sunAzimuth)}, ${Math.round(point.sunElevation)}°` : 'Below horizon'}</td>
            <td>${{ left: 'Left', right: 'Right', axis: 'Front/back', night: '–' }[point.dominant]}</td>
        </tr>`).join('');
};

const setActivePoint = index => {
    const point = AppState.points[index];
    if (!point) return;
    DOM.timelineReadout.textContent = describePoint(point);
    DOM.timelineBar.querySelectorAll('.timeline__seg').forEach(seg => {
        const isActive = Number(seg.dataset.index) === index;
        seg.classList.toggle('is-active', isActive);
        seg.tabIndex = isActive ? 0 : -1;
    });
    AppState.markers.forEach((marker, i) =>
        marker?.getElement()?.querySelector('.checkpoint')?.classList.toggle('is-active', i === index));
};

// ---------- Map ----------

const ARROW_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 17-7-4.5L5 20z" fill="currentColor"/></svg>';

const sunRayColor = elevation => {
    if (elevation >= 55) return '#e8590c';
    if (elevation >= 35) return '#f98836';
    if (elevation >= 15) return '#ffa23a';
    return '#ffc44a';
};

const offsetPoint = ([lat, lng], bearingDeg, meters) => {
    const rad = bearingDeg * Math.PI / 180;
    const dLat = Math.cos(rad) * meters / 111320;
    const dLng = Math.sin(rad) * meters / (111320 * Math.cos(lat * Math.PI / 180));
    return [lat + dLat, lng + dLng];
};

const createPopupContent = (point, index) => {
    const lines = point.isDaylight
        ? `<p>${SIDE_PHRASES[point.dominant]}, ${Math.round(point.sunElevation)}° above the horizon</p>
           <p class="muted">Direct sun on the sides: left ${Math.round(point.irradiance.left)} · right ${Math.round(point.irradiance.right)} W/m²</p>`
        : '<p>Dark, the sun is below the horizon</p>';
    return `
        <div class="sr-popup">
            <strong>${formatTime(point.time)} · Checkpoint ${index + 1}</strong>
            ${lines}
            <p class="muted">Heading ${getCompassDirection(point.carBearing)} · ${point.distanceKm.toFixed(0)} km in</p>
        </div>`;
};

const openPointPopup = index => {
    const point = AppState.points[index];
    const marker = AppState.markers[index];
    map.panTo(point.location);
    if (marker) marker.openPopup();
    else L.popup().setLatLng(point.location).setContent(createPopupContent(point, index)).openOn(map);
    setActivePoint(index);
};

const clearMap = () => {
    AppState.layers.forEach(layer => layer.remove());
    AppState.layers = [];
    AppState.markers = [];
};

const drawRoute = (route, points) => {
    clearMap();
    const casing = L.polyline(route.path, { color: '#ffffff', weight: 9, opacity: 0.95 }).addTo(map);
    const line = L.polyline(route.path, { color: '#1a3650', weight: 5, opacity: 0.9 }).addTo(map);
    AppState.layers.push(casing, line);

    const bounds = line.getBounds();
    const diagonal = getDistance([bounds.getSouth(), bounds.getWest()], [bounds.getNorth(), bounds.getEast()]);
    const baseRay = clamp(diagonal * 0.1, 400, 90000);

    const step = Math.ceil(points.length / CONFIG.MAX_MAP_MARKERS);
    points.forEach((point, index) => {
        if (index % step !== 0 && index !== points.length - 1) return;
        if (point.isDaylight) {
            const length = baseRay * Math.max(0.25, 1 - (point.sunElevation / 90) ** 1.5);
            const sunAt = offsetPoint(point.location, point.sunAzimuth, length);
            const ray = L.polyline([point.location, sunAt], { color: sunRayColor(point.sunElevation), weight: 4, opacity: 0.95, lineCap: 'round' }).addTo(map);
            const sun = L.marker(sunAt, {
                icon: L.divIcon({ html: '<span class="sun-dot"></span>', className: '', iconSize: [14, 14], iconAnchor: [7, 7] }),
                keyboard: false,
                interactive: false
            }).addTo(map);
            AppState.layers.push(ray, sun);
        }

        const marker = L.marker(point.location, {
            icon: L.divIcon({
                html: `<div class="checkpoint checkpoint--${point.dominant}" style="--bearing:${point.carBearing.toFixed(0)}deg">${ARROW_SVG}</div>`,
                className: '',
                iconSize: [22, 22],
                iconAnchor: [11, 11]
            }),
            title: describePoint(point),
            keyboard: false,
            zIndexOffset: 1000
        }).addTo(map);
        marker.bindPopup(createPopupContent(point, index));
        marker.on('mouseover popupopen', () => setActivePoint(index));
        AppState.layers.push(marker);
        AppState.markers[index] = marker;
    });

    const padding = [40, 40];
    if (prefersReducedMotion()) map.fitBounds(bounds, { padding });
    else map.flyToBounds(bounds, { padding, duration: 0.8 });
};

const initMap = () => {
    const isTouch = L.Browser.mobile;
    map = L.map('map', {
        scrollWheelZoom: false,
        dragging: !isTouch,
        tap: false
    }).setView(CONFIG.DEFAULT_CENTER, CONFIG.DEFAULT_ZOOM);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 18
    }).addTo(map);

    map.once('focus click', () => map.scrollWheelZoom.enable());

    if (isTouch) {
        DOM.mapUnlock.hidden = false;
        DOM.mapUnlock.addEventListener('click', () => {
            map.dragging.enable();
            DOM.mapUnlock.hidden = true;
        });
    }
};

// ---------- Main flow ----------

const showResults = () => {
    DOM.resultsPlaceholder.hidden = true;
    DOM.mapOverlay.hidden = true;
    DOM.mapLegend.hidden = false;
    [DOM.verdict, DOM.timelineCard, DOM.stats, DOM.checkpoints].forEach(el => { el.hidden = false; });
};

const validateInputs = () => {
    clearFieldErrors();
    let valid = true;
    [[DOM.from, 'Where are you starting from?'], [DOM.to, 'Where are you going?']].forEach(([input, message]) => {
        if (!input.value.trim()) {
            setFieldError(input, message);
            valid = false;
        }
    });
    if (!DOM.date.value || !DOM.time.value) {
        showStatus('Pick a departure date and time.', 'error');
        valid = false;
    }
    if (!valid) (DOM.from.value.trim() ? DOM.to.value.trim() ? DOM.date : DOM.to : DOM.from).focus();
    return valid;
};

const analyze = async () => {
    if (!validateInputs()) return;

    setLoadingState(true);
    showStatus('Looking up your places…');

    try {
        const fromLocation = await geocodeLocation(DOM.from);
        const toLocation = await geocodeLocation(DOM.to);

        showStatus('Finding the route…');
        const route = await calculateRoute(fromLocation, toLocation);
        const startDateTime = zonedTimeToDate(DOM.date.value, DOM.time.value, AppState.timeZone);
        const points = calculateAnalysisPoints(route, startDateTime);
        const summary = summarizeTrip(points);

        AppState.route = route;
        AppState.points = points;

        showResults();
        renderVerdict(summary, points);
        renderTimeline(points);
        renderStats(route, points);
        renderCheckpoints(points);
        drawRoute(route, points);
        writeUrlParameters();

        showStatus(`${(route.distance / 1000).toFixed(0)} km · ${formatDuration(route.duration)} · ${points.length} checkpoints`, 'success');
        track('analyze', { verdict: summary.kind, distance_km: Math.round(route.distance / 1000) });

        if (window.matchMedia('(max-width: 1023px)').matches) {
            DOM.verdict.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
        }
    } catch (error) {
        if (error instanceof FieldError) {
            setFieldError(error.input, error.message);
            error.input.focus();
            hideStatus();
        } else {
            logError(error, 'analyze');
            showStatus(error.message, 'error');
        }
    } finally {
        setLoadingState(false);
    }
};

const runExample = () => {
    const { from, to, time, tz } = CONFIG.EXAMPLE;
    DOM.from.value = from;
    DOM.to.value = to;
    DOM.time.value = time;
    setTimeZone(tz);
    track('example');
    document.getElementById('planner').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    analyze();
};

const swapPlaces = () => {
    [DOM.from.value, DOM.to.value] = [DOM.to.value, DOM.from.value];
    clearFieldErrors();
};

const copyLink = async () => {
    try {
        await navigator.clipboard.writeText(window.location.href);
        showStatus('Link copied. Share it with your co-pilot.', 'success');
        track('copy_link');
    } catch {
        showStatus('Copy failed. Copy the address from your browser bar instead.', 'error');
    }
};

const cacheDom = () => {
    const byId = id => document.getElementById(id);
    Object.assign(DOM, {
        form: byId('trip-form'),
        visualizeBtn: byId('visualize-btn'),
        from: byId('route-from'),
        to: byId('route-to'),
        date: byId('trip-date'),
        time: byId('trip-time'),
        tz: byId('trip-tz'),
        status: byId('status'),
        mapOverlay: byId('map-overlay'),
        mapLegend: byId('map-legend'),
        mapUnlock: byId('map-unlock'),
        resultsPlaceholder: byId('results-placeholder'),
        verdict: byId('verdict'),
        verdictTitle: byId('verdict-title'),
        verdictText: byId('verdict-text'),
        verdictNote: byId('verdict-note'),
        timelineCard: byId('timeline-card'),
        timelineBar: byId('timeline-bar'),
        timelineStart: byId('timeline-start'),
        timelineEnd: byId('timeline-end'),
        timelineReadout: byId('timeline-readout'),
        stats: byId('stats'),
        checkpoints: byId('checkpoints'),
        checkpointRows: byId('checkpoint-rows')
    });
};

const bindEvents = () => {
    DOM.form.addEventListener('submit', event => {
        event.preventDefault();
        analyze();
    });
    DOM.tz.addEventListener('change', () => setTimeZone(DOM.tz.value));
    [DOM.from, DOM.to].forEach(input => input.addEventListener('input', () => setFieldError(input, null)));
    document.getElementById('swap-btn').addEventListener('click', swapPlaces);
    document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', runExample));
    document.getElementById('copy-link-btn').addEventListener('click', copyLink);
    document.getElementById('return-trip-btn').addEventListener('click', () => {
        swapPlaces();
        track('return_trip');
        analyze();
    });

    const segmentIndex = event => {
        const seg = event.target.closest('.timeline__seg');
        return seg ? Number(seg.dataset.index) : null;
    };
    ['mouseover', 'focusin'].forEach(type => DOM.timelineBar.addEventListener(type, event => {
        const index = segmentIndex(event);
        if (index !== null) setActivePoint(index);
    }));
    DOM.timelineBar.addEventListener('click', event => {
        const index = segmentIndex(event);
        if (index !== null) openPointPopup(index);
    });
    DOM.timelineBar.addEventListener('keydown', event => {
        const index = segmentIndex(event);
        if (index === null) return;
        const last = AppState.points.length - 1;
        const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        const next = clamp(target, 0, last);
        setActivePoint(next);
        DOM.timelineBar.querySelector(`.timeline__seg[data-index="${next}"]`).focus();
    });
};

const init = () => {
    cacheDom();
    DOM.date.value = new Date().toLocaleDateString('en-CA');
    DOM.time.value = '08:00';
    populateTimeZones();
    initMap();
    bindEvents();
    if (readUrlParameters()) analyze();
};

document.addEventListener('DOMContentLoaded', init);
