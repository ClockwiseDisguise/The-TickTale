// Geometric counterparts of the original ring assets, drawn at the dial's size.
// Keep the interlaced rim, curved inner bands and alternating radial ornaments.
const SECTORS = Array.from({ length: 8 }, (_, index) => index * 45);
const SPOKES = Array.from({ length: 24 }, (_, index) => index * 15);
const RADIAL_KNOTS = SPOKES.filter((_, index) => index % 2);
const polar = (radius: number, degrees: number) => {
  const angle = degrees * Math.PI / 180;
  return [Math.sin(angle) * radius, -Math.cos(angle) * radius] as const;
};
const coordinates = ([x, y]: readonly [number, number]) => `${x.toFixed(3)} ${y.toFixed(3)}`;
const point = (radius: number, degrees: number) => coordinates(polar(radius, degrees));
function foldedRing(radius: number, apexRadius: number, knots: readonly number[], halfSpan: number) {
  const start = point(radius, knots[0]! + halfSpan);
  // Each arc and fold shares its exact endpoint in one closed path.
  return `M ${start} ${knots.map((_, index) => {
    const next = (index + 1) % knots.length;
    const angle = knots[next]!;
    return `A ${radius} ${radius} 0 0 1 ${point(radius, angle - halfSpan)} L ${point(apexRadius, angle)} L ${next ? point(radius, angle + halfSpan) : start}`;
  }).join(' ')} Z`;
}
// Grow the stroke inward so the folds meet the bezel without moving the dial.
const RIM_EDGE = 1056;
const RIM_STROKE = 10;
const RIM_OFFSET = RIM_EDGE - 993 - RIM_STROKE / 2;
export const CLOCK_RIM_EXTENT = RIM_EDGE / 1000;
const RIM_PATHS = [foldedRing(993 + RIM_OFFSET, 961 + RIM_OFFSET, SECTORS, 2), foldedRing(977 + RIM_OFFSET, 945 + RIM_OFFSET, SECTORS, 2)];
const RADIAL_PATH = foldedRing(966, 986, RADIAL_KNOTS, 1.1);
const RADIAL_INNER_PATH = foldedRing(950, 946, RADIAL_KNOTS, 1.1);
// Tangents at both ends follow the adjoining circles, avoiding loose curved ends.
const textureEnd = polar(748, 45);
const TEXTURE_CURVE = `M 0 -996 C 280 -996 ${coordinates([textureEnd[0] - Math.cos(Math.PI / 4) * 280, textureEnd[1] - Math.sin(Math.PI / 4) * 280])} ${coordinates(textureEnd)}`;

export function ClockOuterRing() {
  return <svg className="clock-dial__outer" viewBox="-1000 -1000 2000 2000" fill="none" stroke="currentColor" strokeWidth={RIM_STROKE} strokeLinejoin="miter" strokeMiterlimit="6" focusable="false">
    {RIM_PATHS.map((d, index) => <path key={index} d={d} />)}
  </svg>;
}

export function ClockTextureRing() {
  return <div className="clock-dial__texture"><svg viewBox="-1000 -1000 2000 2000" fill="none" stroke="currentColor" strokeWidth="3.8" strokeLinejoin="miter" strokeMiterlimit="6" focusable="false">
    <circle r="996" /><circle r="837" /><circle r="748" />
    {SECTORS.map(angle => <g key={angle} transform={`rotate(${angle})`}>
      <path d={TEXTURE_CURVE} /><path d="M 0 -996 V -748" />
    </g>)}
  </svg></div>;
}

export function ClockRadialRing() {
  return <svg className="clock-dial__radial" viewBox="-1000 -1000 2000 2000" fill="none" stroke="currentColor" strokeLinejoin="miter" strokeMiterlimit="6" focusable="false">
    <path d={RADIAL_PATH} strokeWidth="4.2" /><path d={RADIAL_INNER_PATH} strokeWidth="2" />
    <circle r="882" strokeWidth="2.2" /><circle r="775" strokeWidth="2.2" />
    {SPOKES.map((angle, index) => <g key={angle} transform={`rotate(${angle})`}>
      <path d="M 0 -532 V -948" strokeWidth="2" strokeDasharray={index % 2 ? '1 7' : '24 8 3 8'} strokeOpacity=".65" />
      {index % 2 ? <path d={`M ${point(966, -1.1)} L 0 -946 L ${point(966, 1.1)} M 0 -976 L 8 -966 L 0 -956 L -8 -966 Z`} strokeWidth="4.2" />
        : <path d="M 0 -991 Q 2 -967 15 -966 Q 2 -965 0 -949 Q -2 -965 -15 -966 Q -2 -967 0 -991 Z" fill="currentColor" stroke="none" />}
    </g>)}
  </svg>;
}
