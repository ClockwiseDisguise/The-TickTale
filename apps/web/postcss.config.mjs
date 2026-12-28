// The theme and phase supply colours at runtime, so a build-time colour mixer
// cannot resolve them. Keep the original declarations for supporting browsers.
const mix = /color-mix\(in srgb,\s*(var\(--[\w-]+(?:,\s*var\(--[\w-]+\))?\)|currentColor)\s+(\d+)%,\s*(transparent|var\(--[\w-]+\)|#[\da-f]+)(?:\s+\d+%)?\)/gi;

function fallback(_, foreground, weight, background) {
  const percent = Number(weight);
  if (background !== 'transparent') return percent >= 50 ? foreground : background;
  // Keep panels opaque enough to read. A solid foreground on a faint tint
  // would instead hide the text or the selected state.
  if (percent >= 60 || /surface|raised|card-paper/.test(foreground)) return foreground;
  const rgb = /danger|demon|red|minion/.test(foreground) ? '192, 75, 56'
    : /success|outsider/.test(foreground) ? '56, 152, 124'
    : /gold|metal|warning/.test(foreground) ? '194, 145, 69'
    : '132, 137, 140';
  return 'rgba(' + rgb + ', ' + percent / 100 + ')';
}

export default {
  plugins: [{
    postcssPlugin: 'ticktale-color-mix-fallback',
    Once(root, { AtRule, Rule }) {
      root.walkRules(rule => {
        let legacy;
        for (const decl of rule.nodes) {
          if (decl.type !== 'decl' || !decl.value.includes('color-mix(')) continue;
          const value = decl.value.replace(mix, fallback);
          if (value === decl.value) continue;
          legacy ??= new Rule({ selector: rule.selector });
          legacy.append(decl.clone({ value }));
        }
        // A preceding declaration alone is lost when a var() substitution
        // makes color-mix invalid at computed-value time.
        if (legacy) rule.after(new AtRule({
          name: 'supports', params: 'not (color: color-mix(in srgb, black, white))',
        }).append(legacy));
      });
    },
  }],
};
