const mirror = (s: string) => s + '<g transform="scale(-1 1)">' + s + '</g>';
const series = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('');
const around = (n: number, s: string) => series(n, i => '<g transform="rotate(' + i * 360 / n + ')">' + s + '</g>');
const star = '<path class="lit sparkle" d="M0-6Q.7-.7 4 0Q.7.7 0 6Q-.7.7-4 0Q-.7-.7 0-6"/>';
const place = (x: number, y: number, s: string, k = 1) => '<g transform="translate(' + x + ' ' + y + ') scale(' + k + ')">' + s + '</g>';
const sides = (detail: string) => '<g class="ornament">' + mirror(detail + place(129, 0, star, .85)) + '</g>';
const pageLines = sides(
  '<path d="M56 3C75 6 78-12 94-10C106-8 103 4 96 1Q92-2 97-5M57 7Q69 9 81 0C93-9 102 5 123 0M70 6C84 3 88 16 78 13Q75 11 78 9M72-3Q80-13 90-14M92 6Q101 10 112 5"/>' +
  '<path class="foil" d="M54 0Q67 0 74-6Q68 2 54 0M104-4L112-8 119-6 111-5Z"/><circle cx="96" cy="-14" r="1"/>'
);
const eyeLines = sides(
  '<path d="M49 2C66 17 79-15 96-9C106-5 100 5 94 1Q91-2 95-4M49-3C63-13 76 11 93 8Q102 7 109 2L123 0M59 9Q73 12 82 5M69-6Q81-15 94-13"/>' +
  '<path d="M55 13Q71 18 90 0M100 11Q108 10 118 5" stroke-dasharray=".65 3.6"/>' +
  '<path class="foil" d="M53-7Q60-15 70-8Q61-11 53-7M103-4Q112-5 120-2Q111-8 103-4"/>' + place(84, -1, star, .6)
);
const chain = sides(
  '<path d="M43-7Q64 11 83-2Q103 9 123-3M79-3Q83-7 87-3M83 4V9"/>' +
  series(10, i => {
    const t = (i % 5 + .5) / 5;
    const depth = i < 5 ? 12 : 8;
    const y = -2 + 4 * depth * t * (1 - t);
    const angle = Math.atan(depth * (1 - 2 * t) / 10) * 180 / Math.PI;
    return place(47 + 8 * i, y, '<ellipse rx="5.3" ry="2.3" transform="rotate(' + angle + ')"/>');
  }) +
  '<circle class="page" cx="83" cy="0" r="3.6"/><circle class="foil" cx="83" r="1.4"/>' +
  '<path d="M83 7L86 12 83 18 80 12Z"/>' + place(83, 12, star, .5)
);
const pocketWatches = sides(
  '<path d="M50 0H74M98 0H123M52-4Q66-5 77-13M52 4Q66 5 77 13M95-13Q105-5 121-4M95 13Q105 5 121 4"/>' +
  '<path class="foil" d="M55 0L62-2.5 69 0 62 2.5ZM103 0L110-2.5 117 0 110 2.5Z"/>' +
  place(86, 0,
    '<circle class="page" cy="-18" r="4"/><path class="foil" d="M-2.5-15H2.5V-11H-2.5Z"/>' +
    '<circle class="page" r="12.5"/><circle r="10"/>' +
    around(12, '<path d="M0-10V-8.5"/>') +
    '<path stroke-width="1.5" d="M-4-3L0 0 5-5"/><circle class="lit" r="1.5"/>'
  )
);
const branch = `
  <path class="foil" d="M142 5Q134 6 127 10L116 11Q103 9 96 13L86 20L97 15Q104 12 116 14L128 13Z
    M129 11L132 1L131-8L134 0L133 6L141-1L136 6L134 9Z
    M103 13Q97 10 95 4Q95 11 100 14ZM115 13L108 20L98 24L109 21L119 13Z
    M132-4Q124-7 124-14Q131-11 132-4M133-2Q133-11 139-15Q139-8 133-2
    M96 9Q90 9 88 4Q94 4 96 9M108 20Q109 26 102 29Q103 23 108 20"/>
`;
const perchedBird = `
  <path d="M110 6L108 11L106 12M114 7L113 12L111 13"/>
  <path class="foil" d="M98-14L102-16C104-22 113-22 115-13
    Q123-7 124 4C126 12 132 19 140 23Q132 22 126 17L135 26
    Q123 19 116 9C108 6 102 0 104-9Q104-12 98-14Z"/>
  <circle class="page" stroke="none" cx="106" cy="-15" r="1.15"/>
  <path class="cut" d="M108-10Q116-8 120 3M109-4Q112 2 119 6"/>
`;
const flight = '<g class="ornament">' + mirror(branch + perchedBird + place(94, -8, star, .6)) + '</g>';
const orbitLines = mirror(
  '<path d="M43 0H58M73 0H83M98 0H120M46-5Q60-17 84-9M46 5Q60 17 84 9" opacity=".65"/><circle cx="65" r="6"/>' +
  '<path class="foil" d="M65-6a6 6 0 0 1 0 12Q71 0 65-6M92-6a6 6 0 1 0 0 12Q85 0 92-6"/>' + place(124, 0, star)
);
const roseVines = mirror(`
  <g transform="translate(24 0) scale(.8 .9)" opacity=".85">
    <path d="M30 10C52 22 64-22 87-10C102-2 87 12 82 4C79-1 87-4 87 1
      M41 11C64 8 60 25 50 20C46 18 49 13 52 16M56 1Q74-11 75 2C76 11 65 9 68 3
      M89-9Q105 4 124 0M43 6Q39-15 52-15C62-15 57-4 52-8"/>
    <path class="foil" d="M54 3Q55-10 73-20Q71-10 54 3M59 12Q70 11 81 18Q65 20 59 12
      M97-5Q104-12 117-10Q108-4 97-5M99 0Q106 2 112 8Q101 8 99 0M39-4Q32-11 39-21Q43-14 39-4"/>
    <path d="M67-13Q84-25 98-14M77 12Q86 16 96 8" opacity=".55"/>
    <circle cx="101" cy="-13" r="1"/>
    <path class="foil" d="M123 0Q128-.6 129-4Q130-.6 135 0Q130.6 1 129 4Q128.4 1 123 0"/>
  </g>
`);
const spine = mirror('<path d="M0 25Q13 19 42 23V-17L38-18M0 22Q15 15 39 20V-20M0 19V-19Q11-27 36-22V17Q12 13 0 19Z" class="page"/><path d="M6-13Q15-18 30-15M6-8Q15-13 30-10M6-3Q15-8 30-5M6 2Q15-3 30 0M6 7Q15 2 23 4" class="fine"/><path d="M26 20V32L29 29L32 32V20" class="foil"/>');
const book = '<g transform="scale(1.14)">' + spine + '<path d="M-4 24Q0 29 4 24"/><path class="foil shadow"/><path class="page leaf"/><path class="fine words"/>' + place(-20, -35, star, .7) + place(24, -32, star, .45) + '</g>';
const wing = '<g class="wing"><path class="foil feathers"/><g class="cut"><path d="M7-3Q20-18 36-16Q42-15 48-18M12 2Q19-6 24-4Q32-4 39-11Q39-4 31 0Q36 1 45-4Q42 2 33 4Q37 6 42 6Q31 10 21 6Q22 10 28 13Q18 12 12 6M28-12Q32-8 45-14M18-9Q21-6 29-9"/></g></g>';
const raven = '<circle r="31" class="fine"/><circle r="35" stroke-dasharray="1 4"/>' + '<g class="bird">' + mirror(wing) + '<path class="foil" d="M-6 12L-15 37L-7 34L0 43L7 34L15 37L6 12Z"/><path class="cut" d="M-5 16L-7 34M5 16L7 34"/><path class="foil" style="stroke:var(--surface)" d="M-3 24Q-19 8-9-9Q-10-25 4-21L11-17Q20-16 22-10L9-11Q5-7 12 2Q12 15 2 24Z"/><path class="cut" d="M-6-6L-2-1L0-4L4 1L7-3M-5 4L0 11L4 7M9-14L18-12"/><circle class="page" cx="4" cy="-16" r="2"/></g>' + place(0, -45, star);
const moon = '<circle r="37"/><circle r="32" stroke-dasharray=".5 2.85"/>' + around(8, '<path d="M-3-37L0-42 3-37 0-32Z"/>') + '<g class="orbit"><path d="M-27 0A27 27 0 0 1 0-27" opacity=".65"/>' + place(0, -27, star) + '</g><circle r="19" class="fine" opacity=".4"/><path class="foil phase"/>';
const glass = '<g class="glass">' + around(2, '<path d="M-20-28H20V-32H-20ZM-16-35H16M-13-28C-13-8-2-10-1 0M13-28C13-8 2-10 1 0M-17-28V28M-20-24V24"/><path d="M-23 0L-18-7L-15 0L-18 7Z" class="page"/><circle cy="-38" r="1.7"/>' + place(0, -45, star, .6)) + '<path class="foil upper"/><path class="foil lower"/>' +
  series(8, () => '<circle class="foil grain" r=".85"/>') + '</g>';
const rose = around(5, '<path d="M0-23Q-11-33 0-44Q12-34 0-23M0-26V-39"/>') + [1, .69, .43].map((scale, i) => '<g class="petals" transform="rotate(' + i * 36 + ') scale(' + scale + ')">' + around(5, '<path class="page" d="M-13-9C-24-26-12-36-4-32Q0-30 5-33C16-36 22-18 8-9Q0-2-13-9Z"/><path class="fine" d="M-13-23Q-9-32 1-27Q10-24 13-29M-8-19Q-2-23 6-18"/>') + '</g>').join('') + '<path d="M0 0Q6-3 3 3C-4 11-12-5-1-7Q8-9 9 2"/>';
const eye = around(2, '<path d="M-29-10Q0-38 29-10"/>' + series(13, i => '<path transform="rotate(' + (i - 6) * 10 + ')" d="M0-26V-' + (i % 2 ? 32 : 39) + '"/>') + place(0, -44, star, .85)) + '<defs><clipPath id="aperture"><path class="lid"/></clipPath></defs><path class="page lid"/><g clip-path="url(#aperture)"><g class="iris"><circle r="13"/>' + around(20, '<path d="M0-11V-9"/>') + '<circle r="7" class="foil"/><circle cx="2" cy="-3" r="2" class="page"/></g></g>';
const watch = '<circle r="29"/>' + around(8, '<path d="M-11-27Q-4-26 0-34Q4-26 11-27M-6-26L0-29 6-26"/>') + around(2, '<path d="M0-34Q-14-32-11-39Q-8-43-5-37M0-34Q14-32 11-39Q8-43 5-37M0-34L-3-41 0-49 3-41Z"/>') + '<circle r="25"/><circle r="22" stroke-dasharray=".6 2.28" opacity=".62"/>' + around(12, '<path d="M0-23V-19"/>') + '<path class="foil hour" d="M0-13L2-7 0 2-2-7Z"/><path class="minute" stroke-width="1.8" d="M0 2V-17"/><g class="hand"><path d="M0 7V-19"/><path class="lit" d="M0-20L1.7-13 0-15-1.7-13Z"/><circle cy="6" r="1.4"/></g><circle r="2" class="lit"/>';
const ease = (x: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, x)))) / 2;

export const bookDesign = ['book', '翻页之书', book, 1.85, pageLines] as const;
export const designs = [
  bookDesign,
  ['raven', '金色乌鸦', raven, 1.65, flight],
  ['moon', '星月仪', moon, 3.6, orbitLines],
  ['glass', '命运沙漏', glass, 3.8, pocketWatches],
  ['rose', '永恒玫瑰', rose, 3.2, roseVines],
  ['eye', '全知之眼', eye, 3.4, eyeLines],
  ['watch', '蔷薇怀表', watch, 3.6, chain],
] as const;

export type LoadingDesign = typeof designs[number];

// Sample the bulb's Bézier walls once. Both chambers use the same profile.
type Point = [number, number];
const wall: Point[] = Array.from({ length: 21 }, (_, i) => {
  const t = i / 20, r = 1 - t;
  return [r ** 3 + 6 * r * r * t + 39 * r * t * t + 13 * t ** 3,
    30 * r * r * t + 24 * r * t * t + 28 * t ** 3];
});
const bulb: Point[] = [...wall, [0, 28], ...wall.slice().reverse().map(([x, y]): Point => [-x, y]), [0, 0]];

// Clip against the sand surface, solving for its height to conserve filled area.
function sand(amount: number, angle: number, slope: number) {
  if (amount <= 0) return '';
  const dx = Math.sin(angle), dy = Math.cos(angle);
  const heights = bulb.map(([x, y]) => x * dx + y * dy - slope * Math.abs(x));
  let low = -40, high = 40;
  let points: Point[] = [];
  for (let step = 0; step < 15; step++) {
    const level = (low + high) / 2;
    points = [];
    for (let i = 0; i < bulb.length; i++) {
      const j = (i + 1) % bulb.length;
      const [x, y] = bulb[i]!, [ex, ey] = bulb[j]!;
      const from = heights[i]! - level, to = heights[j]! - level;
      if (from >= 0) points.push([x, y]);
      if ((from >= 0) !== (to >= 0)) {
        const k = from / (from - to);
        points.push([x + k * (ex - x), y + k * (ey - y)]);
      }
    }
    const area = points.reduce((sum, [x, y], i) => {
      const [ex, ey] = points[(i + 1) % points.length]!;
      return sum + (x * ey - y * ex) / 2;
    }, 0);
    if (area > amount) low = level;
    else high = level;
  }
  return points.length ? 'M' + points.join('L') + 'Z' : '';
}

export function animate(el: SVGSVGElement, id: LoadingDesign[0], cycles: number) {
  const u = cycles % 1, a = u * Math.PI * 2;
  const set = (s: string, v: string | number, attr = 'transform') => el.querySelectorAll('.' + s).forEach(n => n.setAttribute(attr, String(v)));
  el.querySelectorAll('.sparkle').forEach((g, i) => {
    // The two ends of the hourglass exchange places every cycle.
    const phase = id === 'glass' && i >= 2 ? 2 : i;
    const glow = .5 + .5 * Math.cos(a * 2 - phase * 1.7);
    g.setAttribute('opacity', String(.52 + .48 * glow));
    g.setAttribute('transform', 'scale(' + (.78 + .38 * glow) + ')');
  });

  if (id === 'book') {
    const b = Math.PI * ease((u - .04) / .88);
    const x = 36 * Math.cos(b), lift = Math.sin(b);
    // Keep both corners on the same side of the spine until the sheet turns edge-on.
    const bend = Math.sin(2 * b);
    const page = 'M0-19Q' + (11 * Math.cos(b) + 9 * bend) + ' ' + (-27 - 20 * lift) +
      ' ' + (x - 4 * bend) + ' ' + (-22 - 17 * lift) + 'L' + x + ' ' + (17 - 23 * lift) +
      'Q' + (12 * Math.cos(b) + 8 * bend) + ' ' + (13 - 16 * lift) + ' 0 19Z';
    set('shadow', page, 'd');
    set('shadow', 'translate(' + (-4 * lift) + ' ' + (5 * lift) + ')');
    set('shadow', .18 * lift, 'opacity');
    set('leaf', page, 'd');
    set('leaf', ease(lift * 8), 'opacity');
    set('words', series(5, j => {
      const y = -13 + j * 5;
      return 'M' + x / 6 + ' ' + (y - 5 * lift) + 'Q' + (15 * Math.cos(b) + 6 * bend) +
        ' ' + (y - 5 - 16 * lift) + ' ' + (j === 4 ? 23 : 30) * Math.cos(b) +
        ' ' + (y + (j === 4 ? -3 : -2) - 17 * lift);
    }), 'd');
    set('words', .8 * ease(lift * 8) * ease((Math.abs(x) - 10) / 20), 'opacity');
  } else if (id === 'raven') {
    const beat = Math.cos(a);
    set('wing', 'rotate(' + (11 + 14 * beat) + ' 5 0) scale(' + (.92 - .08 * beat) + ' 1)');
    const tip = (x: number, y: number, i: number) => x + ' ' + (y + (9 - i * 1.3) * Math.cos(a - .65 - i * .12));
    set('feathers', 'M2-7Q15-23 34-20Q54-20 ' + tip(84, -47, 0) +
      'Q' + tip(79, -30, 0) + ' 54-19Q74-25 ' + tip(87, -35, 1) +
      'Q' + tip(81, -20, 1) + ' 53-12Q71-15 ' + tip(83, -22, 2) +
      'Q' + tip(77, -10, 2) + ' 49-5Q65-6 ' + tip(76, -10, 3) + 'Q67 0 43 2L' + tip(64, 3, 4) +
      'Q54 11 36 8L52 13Q41 18 26 12L37 19Q22 22 7 11Z', 'd');
    set('bird', 'translate(0 ' + (-3.5 * Math.cos(a - .9)) + ')');
  } else if (id === 'moon') {
    set('orbit', 'rotate(' + u * 360 + ')');
    const terminator = 19 * (.12 - .88 * Math.cos(a));
    set('phase', 'M0-19A19 19 0 0 0 0 19A' + Math.abs(terminator) +
      ' 19 0 0 ' + (terminator > 0 ? 0 : 1) + ' 0-19Z', 'd');
  } else if (id === 'glass') {
    const f = Math.min(u / .72, 1), turn = ease((u - .76) / .24);
    const angle = turn * Math.PI;
    set('glass', 'rotate(' + 180 * turn + ')');
    set('upper', 'rotate(180)');
    set('upper', sand(350 * (1 - f), Math.PI, 0), 'd');
    set('lower', sand(350 * f, angle, .48 * (1 - ease((u - .72) / .14))), 'd');
    el.querySelectorAll('.grain').forEach((g, i) => {
      const t = (u * 12 + i / 8) % 1;
      const falling = u >= t / 12 && u - t / 12 < .72;
      const y = 27 * t * t;
      g.setAttribute('cy', String(y));
      g.setAttribute('cx', String(.6 * Math.sin(i * 4 + t * 3)));
      g.setAttribute('opacity', falling && y < 27 - 22 * f ? '1' : '0');
    });
  } else if (id === 'rose') {
    el.querySelectorAll<SVGGElement>('.petals').forEach((g, j) => {
      const open = .5 - .5 * Math.cos(a + j * .78);
      const scale = [1.05, .72, .46][j]! * (.72 + .28 * open);
      g.setAttribute('transform', 'rotate(' + (j * 36 + (j === 1 ? -1 : 1) * 13 * open) + ') scale(' + scale + ')');
      g.style.stroke = 'color-mix(in srgb,var(--gold) ' + (74 + 26 * open) + '%,var(--surface))';
    });
  } else if (id === 'eye') {
    const blink = ease((u - .68) / .035) - ease((u - .725) / .06);
    const gaze = ease((u - .04) / .13) - 2 * ease((u - .36) / .15) + ease((u - .69) / .08);
    set('iris', 'translate(' + 8 * gaze + ' ' + (1.5 * Math.sin(a)) + ')');
    set('lid', 'M-34 0Q0 ' + (-35 + 45 * blink) + ' 34 0Q0 ' + (35 - 25 * blink) + ' -34 0Z', 'd');
  } else {
    const ticks = cycles * 12, t = ticks % 1;
    const step = ease(t / .34) + .09 * Math.sin(Math.PI * ease((t - .2) / .32));
    set('hand', 'rotate(' + 30 * (Math.floor(ticks) + step) + ')');
    set('minute', 'rotate(' + (55 + cycles * 6) + ')');
    set('hour', 'rotate(' + (305 + cycles * .5) + ')');
  }
}
