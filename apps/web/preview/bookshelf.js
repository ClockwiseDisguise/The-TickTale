// Times are milliseconds from the first movement at about 10.2s in ref.mp4.
const volumes = [
  ['角色索引', 'CHARACTERS', '#345b91', 'Investigator', '调查员',
    '在你的首个夜晚，你会得知两名玩家和一个爪牙角色，其中一名玩家是该角色。'],
  ['剧本图鉴', 'SCRIPTS', '#704132', 'FortuneTeller', '暗流涌动',
    '夜幕降临，恶魔潜入小镇。镇民们需要在谎言中拼凑线索，找出藏身其中的恶魔。'],
  ['规则概要', 'RULES', '#334f49', 'Chef', '白天与黑夜',
    '夜晚，玩家依次醒来使用能力。白天，大家交流信息，发起提名并投票决定处决。'],
];

const find = selector => document.querySelector(selector);
const stage = find('#stage');
const shelf = find('#shelf');
const book = find('#book');
const closeButton = find('#close');
const turns = [...document.querySelectorAll('.turn')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const settleStart = 1450;
const finalFrame = 1900;
const duration = finalFrame + 300;
let selected;
let elapsed = 0;
let direction = 0;
let previous = 0;

function resize() {
  stage.style.setProperty('--scale', Math.min(innerWidth / 1600, innerHeight / 900));
}
resize();
addEventListener('resize', resize);

volumes.forEach(([title, english, color, icon, heading, description], index) => {
  const button = document.createElement('button');
  button.className = 'cover';
  button.style.left = 160 + index * 480 + 'px';
  button.style.setProperty('--cloth', color);
  button.style.setProperty('--icon', 'url(../../../public/char-avatar/' + icon + '.webp)');
  button.innerHTML = '<span class="stamp"></span><span class="title">' + title +
    '<small>' + english + '</small></span>';
  shelf.append(button);
  button.onclick = () => {
    selected = button;
    const front = find('#lid .front');
    front.className = 'front cover';
    front.innerHTML = button.innerHTML;

    book.style.setProperty('--cloth', color);
    book.style.setProperty('--icon', button.style.getPropertyValue('--icon'));
    find('#chapter').textContent = english + '  /  0' + (index + 1);
    find('h2').textContent = heading;
    find('p').textContent = description;
    button.style.visibility = 'hidden';
    shelf.inert = true;
    book.hidden = false;
    play(1);
  };
});

function progress(start, end) {
  // Slow the shared timeline gradually so the book and pages stay in sync.
  const tail = Math.max(0, elapsed - settleStart) / (duration - settleStart);
  const time = elapsed - (duration - finalFrame) * tail ** 2;
  return Math.max(0, Math.min(1, (time - start) / (end - start)));
}

function smooth(start, end) {
  const t = progress(start, end);
  return t * t * (3 - 2 * t);
}

function draw() {
  // Cut between the distant and close views while the book is above the frame.
  let x = selected.offsetLeft;
  let y = 425;
  let angle = 0;
  let scale = 1;
  if (elapsed < 780) {
    const lift = progress(0, 610);
    x += 13 * lift;
    y -= 750 * lift ** 3;
    angle = -16 * smooth(0, 470);
  } else {
    const drop = 1 - (1 - progress(815, 1590)) ** 2;
    const settle = smooth(1130, 1820);
    x = 630 + 170 * settle;
    y = -530 + 980 * drop;
    angle = -26 + 10 * drop + 16 * settle;
    scale = 2.15 - .29 * settle;
  }
  book.style.transform = 'translate(' + x + 'px,' + (y - 225) + 'px) rotate(' +
    angle + 'deg) scale(' + scale + ')';
  shelf.style.opacity = 1 - smooth(640, 935);
  find('#desk').style.opacity = 1 - smooth(875, 1300);
  find('#shade').style.opacity = smooth(895, 1360);

  // Keep the next sheet on top once the preceding one crosses the spine.
  const reveal = smooth(1180, 1320);
  find('.right.paper').style.opacity = reveal;
  find('.right.board').style.transform = 'translateY(' + (1 - reveal) * 9 + 'px)';
  turns.forEach((sheet, i) => {
    const turn = smooth(1220 + i * 77, 1540 + i * 120);
    sheet.style.zIndex = turn < .5 ? 10 - i : 1 + i;
    sheet.style.transform = 'rotateY(' + (-180 * turn) + 'deg)';
    sheet.style.setProperty('--light', 1 - .31 * Math.sin(Math.PI * turn));
    if (i) sheet.style.visibility = elapsed < 1220 ? 'hidden' : 'visible';
  });
}

function tick(now) {
  // The first frame timestamp can predate the click within the same frame.
  const delta = Math.max(0, now - previous);
  previous += delta;
  elapsed = Math.min(duration, Math.max(0, elapsed + direction * delta));
  if (reduced.matches) elapsed = direction > 0 ? duration : 0;
  draw();
  if (elapsed !== (direction > 0 ? duration : 0)) {
    requestAnimationFrame(tick);
    return;
  }
  direction = 0;
  if (elapsed === duration) {
    closeButton.hidden = false;
    closeButton.focus({ preventScroll: true });
  } else {
    book.hidden = true;
    selected.style.visibility = '';
    shelf.inert = false;
    selected.focus({ preventScroll: true });
  }
}

function play(sign) {
  closeButton.hidden = true;
  direction = sign;
  previous = performance.now();
  draw();
  requestAnimationFrame(tick);
}

closeButton.onclick = () => play(-1);
stage.onclick = event => {
  if (event.target.closest('button')) return;
  if (direction) elapsed = direction > 0 ? duration : 0;
  else if (elapsed === duration) play(-1);
};
addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (direction) direction = -1;
  else if (elapsed === duration) play(-1);
});

