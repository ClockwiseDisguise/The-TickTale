interface Rect { x: number; y: number; width: number; height: number }
interface Point { x: number; y: number }
interface SeatLayout {
  width: number; height: number; seatSize: number; labelWidth: number; labelHeight: number;
  nameFont: number; roleFont: number; dense: boolean;
  positions: (Point & { labelX: number; labelY: number })[];
}
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.width + 2 && a.x + a.width + 2 > b.x
  && a.y < b.y + b.height + 2 && a.y + a.height + 2 > b.y;
function touchesSeat(label: Rect, seat: Point, radius: number) {
  const dx = seat.x - Math.max(label.x, Math.min(seat.x, label.x + label.width));
  const dy = seat.y - Math.max(label.y, Math.min(seat.y, label.y + label.height));
  return dx * dx + dy * dy < (radius + 3) ** 2;
}
/** Fit a complete circle; spend spare space on larger seats before tightening labels. */
export function circularSeatLayout(count: number, availableWidth: number, availableHeight = 640): SeatLayout {
  const width = Math.max(1, Math.floor(availableWidth));
  const height = Math.max(1, Math.floor(availableHeight));
  const compact = width < 440;
  const units = Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    return { x: Math.sin(angle), y: -Math.cos(angle) };
  });
  function attempt(seatSize: number, tiny = false, belowOnly = false): SeatLayout | undefined {
    const dense = count >= 10 || seatSize < 64;
    const nameFont = tiny ? 10 : compact ? dense ? 12 : 14 : dense ? 13 : 15;
    const roleFont = tiny ? 10 : dense ? 12 : 13;
    const labelHeight = tiny ? 26 : dense ? compact ? 32 : 36 : 44;
    const labelWidth = Math.min(compact ? 100 : 124, Math.max(tiny ? 30 : dense ? compact ? 40 : 44 : 64, seatSize + 8));
    const largestRadius = (Math.min(width, height) - seatSize - 16) / 2;
    // Smaller radii can free a strip above or below the circle for labels.
    for (let radius = largestRadius; radius > largestRadius * .64; radius -= 8) {
      if (radius <= 0 || count > 1 && 2 * radius * Math.sin(Math.PI / count) < seatSize + 4) break;
      const seats = units.map(unit => ({ x: width / 2 + radius * unit.x, y: height / 2 + radius * unit.y }));
      const options = seats.map((seat, index) => {
        const unit = units[index]!;
        const distance = seatSize / 2 + 4 + (Math.abs(unit.x) * labelWidth + Math.abs(unit.y) * labelHeight) / 2;
        const side = (seatSize + labelWidth) / 2 + 4;
        const vertical = (seatSize + labelHeight) / 2 + 4;
        const centers = belowOnly ? [{ x: seat.x, y: seat.y + vertical }] : [
          { x: seat.x + unit.x * distance, y: seat.y + unit.y * distance },
          { x: seat.x - unit.x * distance, y: seat.y - unit.y * distance },
          { x: seat.x, y: seat.y + vertical }, { x: seat.x, y: seat.y - vertical },
          { x: seat.x + side, y: seat.y }, { x: seat.x - side, y: seat.y },
          { x: seat.x + side, y: seat.y + vertical }, { x: seat.x - side, y: seat.y + vertical },
          { x: seat.x + side, y: seat.y - vertical }, { x: seat.x - side, y: seat.y - vertical },
        ];
        return centers.map(center => ({ x: center.x - labelWidth / 2, y: center.y - labelHeight / 2, width: labelWidth, height: labelHeight }))
          .filter(label => label.x >= 4 && label.y >= 4 && label.x + labelWidth <= width - 4 && label.y + labelHeight <= height - 4
            && !seats.some(other => touchesSeat(label, other, seatSize / 2)));
      });
      if (options.some(choices => !choices.length)) continue;
      const order = options.map((_, index) => index).sort((a, b) => options[a]!.length - options[b]!.length);
      const labels: (Rect | undefined)[] = Array(count);
      let steps = 0;
      function place(index: number): boolean {
        if (index === count) return true;
        if (++steps > 5000) return false;
        const seat = order[index]!;
        for (const label of options[seat]!) {
          if (labels.some(other => other && intersects(label, other))) continue;
          labels[seat] = label;
          if (place(index + 1)) return true;
          labels[seat] = undefined;
        }
        return false;
      }
      if (place(0)) return {
        width, height, seatSize, labelWidth, labelHeight, nameFont, roleFont, dense,
        positions: seats.map((seat, index) => ({ ...seat, labelX: labels[index]!.x, labelY: labels[index]!.y })),
      };
    }
    return undefined;
  }
  if (!compact && count <= 9) {
    for (let size = 116; size >= 80; size -= 2) {
      const layout = attempt(size, false, true);
      if (layout) return layout;
    }
  }
  const maximumSeat = compact ? 88 : count <= 7 ? 116 : count <= 9 ? 104 : count <= 12 ? 88 : 80;
  for (let size = maximumSeat; size >= 24; size -= 2) {
    const layout = attempt(size);
    if (layout) return layout;
  }
  for (let size = 24; size >= 12; size -= 2) {
    const layout = attempt(size, true);
    if (layout) return layout;
  }
  // Extremely small embedded views still receive a complete, uniformly scaled circle.
  const larger = circularSeatLayout(count, Math.max(width, 360), Math.max(height, 420));
  const scale = Math.min(width / larger.width, height / larger.height);
  return {
    ...larger, width, height, seatSize: larger.seatSize * scale, labelWidth: larger.labelWidth * scale,
    labelHeight: larger.labelHeight * scale, nameFont: larger.nameFont * scale, roleFont: larger.roleFont * scale,
    positions: larger.positions.map(point => ({ x: point.x * scale, y: point.y * scale, labelX: point.labelX * scale, labelY: point.labelY * scale })),
  };
}
