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
/** Fit a complete circle with each name and role fixed directly below its portrait. */
export function circularSeatLayout(count: number, availableWidth: number, availableHeight = 640): SeatLayout {
  const width = Math.max(1, Math.floor(availableWidth));
  const height = Math.max(1, Math.floor(availableHeight));
  if (count <= 0) return { width, height, seatSize: 0, labelWidth: 0, labelHeight: 0, nameFont: 15, roleFont: 13, dense: false, positions: [] };
  const compact = width < 440;
  const units = Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    return { x: Math.sin(angle), y: -Math.cos(angle) };
  });
  const minX = Math.min(...units.map(unit => unit.x));
  const maxX = Math.max(...units.map(unit => unit.x));
  const minY = Math.min(...units.map(unit => unit.y));
  const maxY = Math.max(...units.map(unit => unit.y));
  function attempt(seatSize: number): SeatLayout | undefined {
    const dense = count >= 10 || seatSize < 64;
    const tight = seatSize < 40;
    const nameFont = compact ? dense ? 12 : 14 : tight ? 12 : dense ? 13 : 15;
    const roleFont = dense ? 12 : 13;
    const labelHeight = tight || compact && dense ? 28 : dense ? 32 : 44;
    const labelWidth = Math.min(compact ? 100 : 124, Math.max(tight ? 36 : dense ? compact ? 40 : 44 : 64, seatSize + 8));
    const labelTail = 4 + labelHeight;
    // Reserve the bottom label before sizing the circle, including odd-count extents.
    const radius = Math.min((width - Math.max(seatSize, labelWidth) - 16) / (maxX - minX), (height - seatSize - labelTail - 16) / (maxY - minY));
    if (radius <= 0 || count > 1 && 2 * radius * Math.sin(Math.PI / count) < seatSize + 4) return undefined;
    const seats = units.map(unit => ({ x: width / 2 + radius * (unit.x - (minX + maxX) / 2), y: (height - labelTail) / 2 + radius * (unit.y - (minY + maxY) / 2) }));
    const labels = seats.map(seat => ({ x: seat.x - labelWidth / 2, y: seat.y + seatSize / 2 + 4, width: labelWidth, height: labelHeight }));
    if (labels.some((label, index) => label.x < 4 || label.y < 4 || label.x + labelWidth > width - 4 || label.y + labelHeight > height - 4
      || labels.slice(index + 1).some(other => intersects(label, other))
      || seats.some(seat => touchesSeat(label, seat, seatSize / 2)))) return undefined;
    return {
      width, height, seatSize, labelWidth, labelHeight, nameFont, roleFont, dense,
      positions: seats.map((seat, index) => ({ ...seat, labelX: labels[index]!.x, labelY: labels[index]!.y })),
    };
  }
  const maximumSeat = compact ? 88 : count <= 7 ? 116 : count <= 9 ? 104 : count <= 12 ? 88 : 80;
  for (let size = maximumSeat; size >= 12; size -= 2) {
    const layout = attempt(size);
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
