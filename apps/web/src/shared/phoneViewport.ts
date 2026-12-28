// 请求电脑版时，部分手机浏览器会忽略 viewport meta，按 980px 排版后缩小整页。
// 即使 UA 也变成了桌面版，仍可用触控能力和屏幕尺寸识别这种错位。
function phoneWidth() {
  const viewport = document.documentElement.clientWidth;
  const { width, height } = screen;
  if (viewport <= 600) return;
  if (!navigator.maxTouchPoints && !window.matchMedia?.('(pointer: coarse)').matches) return;
  if (width > 0 && height > 0 && Math.min(width, height) <= 600 && viewport > width + 1) {
    return Math.min(width, 900);
  }
  // 个别浏览器连 screen 也报成桌面尺寸。用缩放前的可视宽度和窗口宽度相互校验。
  const visual = window.visualViewport;
  if (visual && visual.scale < 1 && window.outerWidth > 0 && window.outerWidth <= 600
    && Math.abs(visual.width * visual.scale - window.outerWidth) <= 1) return window.outerWidth;
}

// 子页面拥有浏览器的前进/后退记录。外层只同步地址，避免一次导航退两次。
export function syncPhoneUrl() {
  if (window.frameElement?.hasAttribute('data-phone-viewport') && parent.location.href !== location.href) {
    parent.history.replaceState(null, '', location.href);
  }
}

export function mountWithPhoneViewport<T>(mount: () => T) {
  if (window !== window.top) {
    if (window.frameElement?.hasAttribute('data-phone-viewport')) {
      syncPhoneUrl();
      window.addEventListener('hashchange', syncPhoneUrl);
      window.addEventListener('popstate', syncPhoneUrl);
    }
    return mount();
  }
  if (!phoneWidth()) return mount();

  // 仅在同源子页面启动一次应用。让 CSS 媒体查询、matchMedia 和坐标测量
  // 都使用同一个窗口宽度，旋转时只调整尺寸，保留当前对局和输入。
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;overflow:hidden';
  const frame = document.createElement('iframe');
  frame.dataset.phoneViewport = '';
  frame.title = document.title;
  frame.src = location.href;
  frame.style.cssText = 'display:block;border:0;transform-origin:0 0';
  const visual = window.visualViewport;
  const fit = () => {
    const viewport = document.documentElement.clientWidth;
    const width = phoneWidth() ?? viewport;
    if (!width) return;
    const scale = viewport / width;
    // 软键盘可能只缩小顶层可视区。捏合放大时仍保持原布局，交给浏览器平移。
    if (visual && Math.abs(visual.width - viewport) <= 1) {
      host.style.top = visual.offsetTop + 'px';
      host.style.height = visual.height + 'px';
    }
    frame.style.width = width + 'px';
    frame.style.height = `calc(100% / ${scale})`;
    frame.style.transform = `scale(${scale})`;
  };
  fit();
  const events = new AbortController();
  const options = { signal: events.signal };
  window.addEventListener('resize', fit, options);
  visual?.addEventListener('resize', fit, options);
  visual?.addEventListener('scroll', fit, options);
  window.addEventListener('hashchange', () => {
    const child = frame.contentWindow;
    if (child && frame.contentDocument && child.location.href !== location.href) child.location.replace(location.href);
  }, options);
  const title = new MutationObserver(() => {
    if (frame.contentDocument) document.title = frame.contentDocument.title;
  });
  frame.addEventListener('load', () => {
    title.disconnect();
    const doc = frame.contentDocument;
    if (!doc) {
      // 浏览器禁止嵌入时仍可使用原页面。
      events.abort();
      host.remove();
      root.hidden = false;
      mount();
      return;
    }
    document.title = doc.title;
    const element = doc.querySelector('title');
    if (element) title.observe(element, { childList: true });
  });
  host.append(frame);
  const root = document.getElementById('root')!;
  root.hidden = true;
  root.after(host);
}
