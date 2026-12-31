interface Rect { x: number; y: number; width: number; height: number }
interface Point { x: number; y: number }
export interface SeatLayout {
  width: number; height: number; seatSize: number; labelWidth: number; labelHeight: number;
  center: Point; numberRadius: number;
  nameFont: number; roleFont: number; numberFont: number; dense: boolean;
  tabletop?: Rect;
  positions: (Point & { labelX: number; labelY: number; numberX: number; numberY: number })[];
}
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.width + 2 && a.x + a.width + 2 > b.x
  && a.y < b.y + b.height + 2 && a.y + a.height + 2 > b.y;
function distanceToLabelSquared(label: Rect, point: Point) {
  const dx = point.x - Math.max(label.x, Math.min(point.x, label.x + label.width));
  const dy = point.y - Math.max(label.y, Math.min(point.y, label.y + label.height));
  return dx * dx + dy * dy;
}
/** Fit a complete circle with each name and role fixed directly below its portrait. */
export function circularSeatLayout(count: number, availableWidth: number, availableHeight = 640, mobile = false): SeatLayout {
  const width = Math.max(1, Math.floor(availableWidth));
  const height = Math.max(1, Math.floor(availableHeight));
  if (count <= 0) return {
    width, height, seatSize: 0, labelWidth: 0, labelHeight: 0, center: { x: width / 2, y: height / 2 }, numberRadius: 0,
    nameFont: 15, roleFont: 13, numberFont: 16, dense: false, positions: [],
  };
  // 魔典有时只公开一席，使用双座的首位，避免横纵跨度同时为零。
  if (count === 1) {
    const pair = circularSeatLayout(2, width, height, mobile);
    return { ...pair, positions: pair.positions.slice(0, 1) };
  }
  const compact = width < 440;
  // 9–12 人时下方两行标签先于头像发生碰撞。按人数收窄昵称，给头像保留更多空间。
  const medium = count >= 9 && count <= 12;
  const narrow = mobile && compact;
  const inset = medium ? 12 : 16;
  const units = Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count;
    return { x: Math.sin(angle), y: -Math.cos(angle) };
  });
  const minX = Math.min(...units.map(unit => unit.x));
  const maxX = Math.max(...units.map(unit => unit.x));
  const minY = Math.min(...units.map(unit => unit.y));
  const maxY = Math.max(...units.map(unit => unit.y));
  function attempt(seatSize: number): SeatLayout | undefined {
    const dense = count >= 9 || seatSize < 64;
    const tight = seatSize < 40;
    const nameFont = medium ? narrow ? 11.75 - (count - 9) * .25 : Math.max(12, 13 - (count - 9) * .5)
      : compact ? dense ? 12 : 14 : tight ? 12 : dense ? 13 : 15;
    const roleFont = dense ? 12 : 13;
    const labelHeight = medium ? compact ? 25 : 28 : tight || compact && dense ? 28 : dense ? 32 : 44;
    const labelWidth = medium ? Math.max(compact ? 36 : 40, seatSize + 12 - count)
      : Math.min(compact ? 100 : 124, Math.max(tight ? 36 : dense ? compact ? 40 : 44 : 64, seatSize + 8));
    const labelTail = 4 + labelHeight;
    // Reserve the bottom label before sizing the circle, including odd-count extents.
    const radius = Math.min((width - Math.max(seatSize, labelWidth) - inset) / (maxX - minX), (height - seatSize - labelTail - inset) / (maxY - minY));
    if (radius <= 0 || count > 1 && 2 * radius * Math.sin(Math.PI / count) < seatSize + 4) return undefined;
    const center = { x: width / 2 - radius * (minX + maxX) / 2, y: (height - labelTail) / 2 - radius * (minY + maxY) / 2 };
    const seats = units.map(unit => ({ x: width / 2 + radius * (unit.x - (minX + maxX) / 2), y: (height - labelTail) / 2 + radius * (unit.y - (minY + maxY) / 2) }));
    const labels = seats.map(seat => ({ x: seat.x - labelWidth / 2, y: seat.y + seatSize / 2 + 4, width: labelWidth, height: labelHeight }));
    if (labels.some((label, index) => label.x < 4 || label.y < 4 || label.x + labelWidth > width - 4 || label.y + labelHeight > height - 4
      || labels.slice(index + 1).some(other => intersects(label, other))
      || seats.some(seat => distanceToLabelSquared(label, seat) < (seatSize / 2 + 3) ** 2))) return undefined;

    // 座位尺寸和位置到这里已经确定。内圈只使用剩余空间，不能触发缩座重试。
    const smallNumbers = mobile || compact;
    const compactLabels = smallNumbers || radius - seatSize / 2 - labelTail < 64;
    const textHeight = compactLabels ? Math.min(labelHeight, 32) : labelHeight;
    const clearance = Math.sqrt(Math.min(...labels.map(label => distanceToLabelSquared({ ...label, height: textHeight }, center))));
    const preferredFont = smallNumbers ? 12 : Math.max(15, Math.min(24, Math.round(radius * .1)));
    const numberFont = Math.min(preferredFont, clearance / 2);
    const numberRadius = clearance - numberFont * (compactLabels ? 2 / 3 : 1);
    return {
      width, height, center, seatSize, labelWidth, labelHeight: textHeight, nameFont, roleFont, numberFont, numberRadius, dense: dense || compactLabels,
      positions: seats.map((seat, index) => ({
        ...seat, labelX: labels[index]!.x, labelY: labels[index]!.y,
        numberX: center.x + numberRadius * units[index]!.x, numberY: center.y + numberRadius * units[index]!.y,
      })),
    };
  }
  const maximumSeat = compact ? 88 : count <= 7 ? 116 : count <= 9 ? 104 : count <= 12 ? 88 : 80;
  for (let size = maximumSeat; size >= 12; size -= medium ? 1 : 2) {
    const layout = attempt(size);
    if (layout) return layout;
  }
  // 20 席在 360 × 420 仍可能放不下。每次扩大短边，避免以相同尺寸递归。
  const side = Math.max(420, Math.ceil(Math.min(width, height) * 1.25));
  const larger = circularSeatLayout(count, side, side, mobile);
  const scale = Math.min(width, height) / side;
  const x = (value: number) => value * scale + (width - side * scale) / 2;
  const y = (value: number) => value * scale + (height - side * scale) / 2;
  return {
    ...larger, width, height, seatSize: larger.seatSize * scale, labelWidth: larger.labelWidth * scale,
    center: { x: x(larger.center.x), y: y(larger.center.y) }, numberRadius: larger.numberRadius * scale,
    labelHeight: larger.labelHeight * scale, nameFont: larger.nameFont * scale, roleFont: larger.roleFont * scale, numberFont: larger.numberFont * scale,
    positions: larger.positions.map(point => ({
      x: x(point.x), y: y(point.y), labelX: x(point.labelX), labelY: y(point.labelY),
      numberX: x(point.numberX), numberY: y(point.numberY),
    })),
  };
}
