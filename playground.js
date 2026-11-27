// Sun-angle playground: car heading + sun direction and height -> direct sunlight per side (uses helpers from script.js)

const PLAYGROUND_PRESETS = [
    { name: 'Sun ahead', carBearing: 0, sunAzimuth: 0 },
    { name: 'Sun behind', carBearing: 0, sunAzimuth: 180 },
    { name: 'Sun right', carBearing: 0, sunAzimuth: 90 },
    { name: 'Sun left', carBearing: 0, sunAzimuth: 270 },
    { name: 'Front-right', carBearing: 0, sunAzimuth: 45 },
    { name: 'Front-left', carBearing: 0, sunAzimuth: 315 }
];

const PLAYGROUND_SIDES = ['front', 'left', 'right', 'back'];

// Strongest possible sunlight on a vertical side, used as the full width of the bars
const PEAK_SIDE_IRRADIANCE = Math.max(...Array.from({ length: 90 }, (_, i) =>
    directNormalIrradiance(i + 1) * Math.cos((i + 1) * Math.PI / 180)));

// Sky-view placement: horizon at the outer ring, overhead next to the car
const SUN_RADIUS_HORIZON = 76;
const SUN_RADIUS_OVERHEAD = 30;

const compassSvg = (carBearing, sunAzimuth, sunElevation) => {
    const rad = sunAzimuth * Math.PI / 180;
    const radius = SUN_RADIUS_OVERHEAD + (SUN_RADIUS_HORIZON - SUN_RADIUS_OVERHEAD) * (1 - sunElevation / 90);
    const sunX = 100 + Math.sin(rad) * radius;
    const sunY = 100 - Math.cos(rad) * radius;
    const ticks = Array.from({ length: 24 }, (_, i) => {
        const a = i * 15 * Math.PI / 180;
        const inner = i % 6 === 0 ? 80 : 85;
        return `<line x1="${100 + Math.sin(a) * inner}" y1="${100 - Math.cos(a) * inner}" x2="${100 + Math.sin(a) * 90}" y2="${100 - Math.cos(a) * 90}"/>`;
    }).join('');

    return `
        <svg viewBox="0 0 200 200" role="img" aria-label="Car heading ${carBearing}°, sun at ${sunAzimuth}° and ${sunElevation}° high">
            <circle cx="100" cy="100" r="94" fill="#fff7e6" stroke="#e8dfc9" stroke-width="2"/>
            <circle cx="100" cy="100" r="${(SUN_RADIUS_HORIZON + SUN_RADIUS_OVERHEAD) / 2}" fill="none" stroke="#e8dfc9" stroke-width="1" stroke-dasharray="2 4"/>
            <g stroke="#c9bd9f" stroke-width="1.5" stroke-linecap="round">${ticks}</g>
            <g font-family="Outfit, system-ui, sans-serif" font-weight="600" font-size="12" fill="#3f718a" text-anchor="middle">
                <text x="100" y="30">N</text><text x="172" y="104">E</text><text x="100" y="178">S</text><text x="28" y="104">W</text>
            </g>
            <line x1="100" y1="100" x2="${sunX}" y2="${sunY}" stroke="#f98836" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round"/>
            <g transform="rotate(${carBearing} 100 100)">
                <rect x="86" y="74" width="28" height="52" rx="10" fill="#fff" stroke="#1a3650" stroke-width="2.5"/>
                <path d="M90 88q10-6 20 0l-2 8q-8-3-16 0z" fill="#e3f3f3" stroke="#1a3650" stroke-width="1.5"/>
                <path d="M91 114q9 3 18 0l1.5 6q-10.5 4-21 0z" fill="#e3f3f3" stroke="#1a3650" stroke-width="1.5"/>
                <circle cx="92" cy="78" r="2" fill="#ffc44a"/><circle cx="108" cy="78" r="2" fill="#ffc44a"/>
                <path d="M100 56l6 10h-12z" fill="#1a3650"/>
            </g>
            <circle cx="${sunX}" cy="${sunY}" r="13" fill="#ffc44a" stroke="#fff" stroke-width="3"/>
            <circle cx="${sunX}" cy="${sunY}" r="18" fill="none" stroke="#ffc44a" stroke-opacity=".45" stroke-width="3"/>
        </svg>`;
};

const playgroundVerdict = (irradiance, sunElevation) => {
    const { left, right } = irradiance;
    const total = Object.values(irradiance).reduce((sum, value) => sum + value, 0);
    if (total < 1) return 'The sun is straight overhead, so it hits the roof, not the sides.';
    if (left + right === 0 || Math.abs(left - right) / (left + right) < CONFIG.VERDICT_MARGIN) {
        return 'The sun is ahead of or behind you. Either side is fine.';
    }
    const strength = sunElevation >= 60 ? ' It is high, so most of it hits the roof.' : '';
    return (left > right ? 'Sun on the left, so sit on the right.' : 'Sun on the right, so sit on the left.') + strength;
};

const updatePlayground = () => {
    const carBearing = parseInt(document.getElementById('car-bearing-slider').value, 10);
    const sunAzimuth = parseInt(document.getElementById('sun-azimuth-slider').value, 10);
    const sunElevation = parseInt(document.getElementById('sun-elevation-slider').value, 10);
    const irradiance = calculateSideIrradiance({ azimuth: sunAzimuth, elevation: sunElevation }, carBearing);
    const share = normalize(irradiance);
    const beam = directNormalIrradiance(sunElevation);

    document.getElementById('car-bearing-value').textContent = `${carBearing}° ${getCompassDirection(carBearing)}`;
    document.getElementById('sun-azimuth-value').textContent = `${sunAzimuth}° ${getCompassDirection(sunAzimuth)}`;
    document.getElementById('sun-elevation-value').textContent = `${sunElevation}°`;
    document.getElementById('playground-compass').innerHTML = compassSvg(carBearing, sunAzimuth, sunElevation);
    document.getElementById('playground-beam').textContent =
        `Clear-sky sunbeam at ${sunElevation}°: ${Math.round(beam)} W/m². A window facing the sun gets ${Math.round(beam * Math.cos(sunElevation * Math.PI / 180))} W/m², the roof ${Math.round(beam * Math.sin(sunElevation * Math.PI / 180))} W/m².`;
    document.getElementById('playground-verdict').textContent = playgroundVerdict(irradiance, sunElevation);

    PLAYGROUND_SIDES.forEach(side => {
        const row = document.querySelector(`.bar[data-side="${side}"]`);
        row.querySelector('.bar__fill').style.width = `${irradiance[side] / PEAK_SIDE_IRRADIANCE * 100}%`;
        row.querySelector('.bar__value').textContent = `${Math.round(irradiance[side])} W/m² · ${Math.round(share[side] * 100)}%`;
    });

    document.querySelectorAll('.preset').forEach(button => {
        const preset = PLAYGROUND_PRESETS[button.dataset.index];
        button.setAttribute('aria-pressed', String(preset.carBearing === carBearing && preset.sunAzimuth === sunAzimuth));
    });
};

const initPlayground = () => {
    document.getElementById('playground-bars').innerHTML = PLAYGROUND_SIDES.map(side => `
        <div class="bar" data-side="${side}">
            <span class="bar__label">${side.charAt(0).toUpperCase() + side.slice(1)}</span>
            <span class="bar__track"><span class="bar__fill" style="display:block"></span></span>
            <span class="bar__value"></span>
        </div>`).join('');

    const presets = document.getElementById('playground-presets');
    presets.innerHTML = PLAYGROUND_PRESETS.map((preset, i) =>
        `<button type="button" class="preset" data-index="${i}" aria-pressed="false">${preset.name}</button>`).join('');
    presets.addEventListener('click', event => {
        const button = event.target.closest('.preset');
        if (!button) return;
        const preset = PLAYGROUND_PRESETS[button.dataset.index];
        document.getElementById('car-bearing-slider').value = preset.carBearing;
        document.getElementById('sun-azimuth-slider').value = preset.sunAzimuth;
        updatePlayground();
        track('playground_preset', { preset: preset.name });
    });

    ['car-bearing-slider', 'sun-azimuth-slider', 'sun-elevation-slider'].forEach(id =>
        document.getElementById(id).addEventListener('input', updatePlayground));

    updatePlayground();

    // Old links used #test for the test mode
    if (window.location.hash === '#test') document.getElementById('playground').scrollIntoView();
};

document.addEventListener('DOMContentLoaded', initPlayground);
