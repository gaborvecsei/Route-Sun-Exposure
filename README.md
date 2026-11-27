# SunRoute

**Which side of the car will the sun be on?** Enter your route and departure time, and SunRoute follows the sun along the way to tell you which seat stays in the shade.

Try it at **[sun.gaborvecsei.com](https://sun.gaborvecsei.com)**.

![SunRoute home page](art/readme-home.jpg)

## Features

- **A plain verdict**: "Sit on the RIGHT side", or "Start on the RIGHT side, swap around 2:10 PM" when the sun crosses over during the trip
- **Sun along the way**: a timeline of every checkpoint showing which side the sun is on, linked to the map
- **Local departure time** with a time zone picker, no UTC conversion needed
- **Shareable links**: the whole trip is stored in the URL
- **Playground** to see how the sun's direction and height change the sunlight on each side

![Trip results](art/readme-results.jpg)

## Calculations

### Car Sun Exposure Model

For each point along the route, we calculate the relative angle between the sun and car orientation:

**Relative Sun Angle:**
$$\theta_{rel} = (A_{sun} - B_{car} + 360°) \bmod 360°$$

Where $A_{sun}$ is the sun's azimuth (from [SunCalc](https://github.com/mourner/suncalc)) and $B_{car}$ is the car's bearing (travel direction).

**Side Exposure Calculation:**
Each car side's exposure is calculated using angular difference with tolerance:

For each side with orientation $\theta_{side}$:
1. Calculate angular difference: $\alpha = |\theta_{rel} - \theta_{side}|$
2. Handle wraparound: $\alpha = \min(\alpha, 360° - \alpha)$
3. Apply exposure formula with 90° tolerance:

$$E_{side} = \begin{cases}
\cos(\alpha) & \text{if } \alpha \leq 90° \\
0 & \text{if } \alpha > 90°
\end{cases}$$

Where $\theta_{side}$ represents the side's orientation:
- Front: $0°$
- Right: $90°$
- Back: $180°$
- Left: $270°$

**Sun strength and height:**
The direction factor is weighted by how much direct sunlight actually lands on a vertical side:

$$I_{side} = DNI(h) \cdot \cos(h) \cdot E_{side}$$

- $h$ is the sun's elevation. $\cos(h)$ accounts for high sun mostly hitting the roof instead of the windows.
- $DNI(h)$ is the clear-sky direct beam: $1361 \cdot 0.7^{AM^{0.678}}$ (Meinel), with the Kasten–Young air mass $AM = 1 / (\cos z + 0.50572 (96.07995 - z)^{-1.6364})$ and zenith $z = 90° - h$.

Side windows get the most sunlight when the sun is about 30° high. Low sun near the horizon and high midday sun both count for less.

**Trip total:**
Checkpoints are evenly spaced in time, one per ~20 minutes of driving (8–48 in total). The car's position at each checkpoint comes from OSRM's per-segment travel times (`annotations=duration`), scaled to the route's total duration, so slow and fast stretches are timed correctly. The heading is taken over ±150 m of road around the checkpoint.

The irradiance of each side is summed over all checkpoints and normalized so the four sides add up to 100%. The verdict compares left and right; if the sunny side flips during the trip, it suggests when to swap.

## Playground

Set the car's heading and the sun's direction and height to see how much direct sunlight lands on each side.

![Sun-angle playground](art/readme-playground.jpg)

## Limitations

- **Perfect Weather**: Assumes clear skies with no atmospheric obstructions
- **Flat Terrain**: Ignores hills, mountains, trees, buildings, and other shadows
- **Simplified Car Model**: Sides are treated as vertical surfaces; the slant of the windshield and rear window is ignored
- **Estimated Travel Times**: Uses OSRM's road-segment travel times, without traffic or stops
- **Roads Only**: Routes follow roads, so results for buses and trains are an approximation

## Running Locally

It's a static site with no build step: plain HTML, CSS and JavaScript, with [Leaflet](https://leafletjs.com) for the map, [SunCalc](https://github.com/mourner/suncalc) for the sun's position, and OpenStreetMap's [Nominatim](https://nominatim.org) and [OSRM](https://project-osrm.org) for geocoding and routing.

```bash
python3 serve.py
```

Then open http://localhost:8000.
