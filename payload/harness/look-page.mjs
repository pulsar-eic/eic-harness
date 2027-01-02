// What is measured inside the page by harness/run look. Each function is sent to the browser as it
// is: it must not use anything from outside itself. Numbers of the laws: interfaccia/references/ux.md.

/** Findings and inventory of the page as it is now. `touch`: a finger, not a mouse, is the pointer. */
export function measurePage({ touch, rules }) {
  const found = [];
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const all = (selector) => [...document.querySelectorAll(selector)].filter(visible);
  const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const labelled = (el) => (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || '').join(' ');
  // A typed value may be somebody's data: a field is known by its label.
  const name = (el) => clean(el.getAttribute('aria-label')) || clean(labelled(el)) || clean(el.labels?.[0]?.textContent) || clean(el.placeholder) || (/^(input|textarea|select)$/i.test(el.tagName) ? clean(el.name) : clean(el.innerText)) || clean(el.title) || el.tagName.toLowerCase();
  const add = (level, rule, law, text, el) => found.push({ level, rule, law, text, on: el ? `${el.tagName.toLowerCase()} «${name(el)}»` : 'pagina' });
  const page = document.documentElement;
  // Any notation (oklch, color(), rgb) as the four numbers the screen paints.
  const paint = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const known = new Map();
  const rgba = (color) => {
    if (!known.has(color)) {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      known.set(color, [r, g, b, a / 255]);
    }
    return known.get(color);
  };

  const text = clean(document.body?.innerText);
  if (!text && !document.querySelector('canvas, img, svg, video')) add('errore', 'pagina-vuota', 20, 'la pagina non mostra nulla');
  if (page.scrollWidth > page.clientWidth + 1) {
    const wide = all('body *').filter((el) => el.getBoundingClientRect().right > page.clientWidth + 1).at(0);
    add('errore', 'scorre-di-lato', 1, `la pagina scorre di lato di ${page.scrollWidth - page.clientWidth}px`, wide);
  }

  // Kept for who listens: one pixel, or clipped to nothing. Not a fault, and not something to press with a finger.
  const unseen = (el) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return (box.width <= 2 && box.height <= 2) || /^rect\((?:0|1)px,? (?:0|1)px,? (?:0|1)px,? (?:0|1)px\)$/.test(style.clip) || /^inset\((?:50|100)%/.test(style.clipPath);
  };
  /** The box that cuts one of these rectangles while part of it still shows: what can be scrolled to is not cut,
   * and what a closed panel hides whole is hidden on purpose. */
  const cutBy = (el, boxes, slack) => {
    let [across, down] = [true, true];
    // An absolute element is cut only from the box it is placed in: the ones in between let it out.
    let loose = false;
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (loose && style.position === 'static' && style.transform === 'none' && style.filter === 'none' && style.perspective === 'none' && !/paint|layout|strict|content/.test(style.contain)) continue;
      loose = style.position === 'absolute';
      if (unseen(node)) return null;
      const edge = node.getBoundingClientRect();
      const inside = boxes.filter((box) => Math.min(box.right, edge.right) - Math.max(box.left, edge.left) > 1 && Math.min(box.bottom, edge.bottom) - Math.max(box.top, edge.top) > 1);
      if (/auto|scroll/.test(style.overflowX)) across = false;
      if (/auto|scroll/.test(style.overflowY)) down = false;
      const hides = [across && /hidden|clip/.test(style.overflowX), down && /hidden|clip/.test(style.overflowY)];
      if ((hides[0] || hides[1]) && edge.width > 2 && edge.height > 2) {
        if (!inside.length) return null;
        // Letters stand a little out of a tight line: only a real piece of them counts.
        if (boxes.some((box) => (hides[0] && Math.max(box.right - edge.right, edge.left - box.left) > 2) || (hides[1] && Math.max(box.bottom - edge.bottom, edge.top - box.top) > Math.max(2, box.height * slack)))) return node;
      }
      if (/fixed/.test(style.position)) return null;
    }
    return null;
  };
  // One fault for each box that cuts text: everything in it has the same cause.
  const cutting = new Map();
  for (const el of all('body *')) {
    const nodes = [...el.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim());
    if (!nodes.length || /^(input|select|textarea|option|script|style)$/i.test(el.tagName)) continue;
    const lines = nodes.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter(({ width, height }) => width > 1 && height > 1);
    });
    const style = getComputedStyle(el);
    const box = cutBy(el, lines, 0.35) ?? (/hidden|clip/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1 && !unseen(el) ? el : null);
    if (!box || cutting.has(box) || el.closest('button, [role=button]') !== box.closest('button, [role=button]')) continue;
    cutting.set(box, el);
    const whole = el.title || el.getAttribute('aria-label') || el.closest('[title]')?.title;
    add('attenzione', 'testo-tagliato', 10, `testo tagliato${whole ? '' : ', senza modo di leggerlo intero'}`, el);
  }

  // Axe leaves text of the same colour as its background undecided; a person cannot read it. What lies
  // under the text is asked to the page: a picture or a layer in between is for the eyes.
  const written = all('body *').filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()));
  const light = ([r, g, b]) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const place = [scrollX, scrollY];
  for (const el of written) {
    const front = rgba(getComputedStyle(el).color);
    const under = (nodes) => {
      for (const node of nodes) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== 'none' || /^(img|video|canvas|svg|picture|iframe)$/i.test(node.tagName)) return null;
        const back = rgba(style.backgroundColor);
        if (back[3] > 0.99) return back;
        if (back[3] > 0) return null;
      }
      return getComputedStyle(page).colorScheme.includes('dark') ? null : [255, 255, 255, 1];
    };
    const same = (back) => back && (Math.max(light(front), light(back)) + 0.05) / (Math.min(light(front), light(back)) + 0.05) < 1.2;
    const up = [];
    for (let node = el; node; node = node.parentElement) up.push(node);
    if (front[3] < 0.99 || !same(under(up))) continue;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const box = el.getBoundingClientRect();
    const stack = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (stack.includes(el) && same(under(stack.slice(stack.indexOf(el))))) add('errore', 'testo-invisibile', 10, 'testo dello stesso colore dello sfondo', el);
  }
  scrollTo({ left: place[0], top: place[1], behavior: 'instant' });

  const CONTROLS = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch]';
  const controls = all(CONTROLS);
  /** A strip of cards shows a piece of the next one on purpose: there the photo decides. */
  const strip = (el, by) => {
    const edge = by.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.bottom > edge.bottom + 2 || box.top < edge.top - 2) return false;
    if ([...by.children].some((child) => getComputedStyle(child).transform !== 'none')) return true;
    for (let item = el; item && item !== by; item = item.parentElement) {
      // The ribbon that carries the cards along.
      if (item !== el && getComputedStyle(item).transform !== 'none') return true;
      // A button among buttons is not a card: cut, it is lost.
      if (item === el && box.height < 80) continue;
      const alike = [...item.parentElement.children].filter((other) => other !== item && other.tagName === item.tagName).map((other) => other.getBoundingClientRect());
      if (alike.some((other) => other.width > 1 && other.left >= edge.left - 2 && other.right <= edge.right + 2)) return true;
    }
    return false;
  };
  const shut = (node) => /hidden|clip/.test(getComputedStyle(node).overflowY);
  // A page locked while a window is open is taller than its screen; one made as high as the screen never scrolls.
  const locked = (shut(document.body) || shut(page)) && document.body.getBoundingClientRect().height <= innerHeight + 1;
  const buried = new Set();
  /** In the flow and wholly under an edge that does not scroll: the box, «pagina» for the screen, or nothing. */
  const below = (el, box) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (unseen(node) || /fixed|absolute/.test(style.position) || style.transform !== 'none') return null;
      if (node === el) continue;
      if (/auto|scroll/.test(style.overflowY)) return null;
      const edge = node.getBoundingClientRect();
      // A closed panel shows nothing at all: that is how it closes.
      if (/hidden|clip/.test(style.overflowY) && box.top >= edge.bottom - 1) return edge.height > 24 && node.innerText.trim() ? node : null;
    }
    return locked && box.bottom > innerHeight + Math.max(2, box.height * 0.25) ? 'pagina' : null;
  };
  for (const el of controls) {
    const box = el.getBoundingClientRect();
    const by = cutBy(el, [box], 0.25);
    // The words of the command itself were already said; the ones beside it are another fault.
    if (by && !el.contains(cutting.get(by) ?? null)) add(strip(el, by) ? 'attenzione' : 'errore', 'comando-tagliato', 1, 'il comando è tagliato dal suo contenitore', el);
    else if (!by) {
      const under = below(el, box);
      if (under === 'pagina') add('errore', 'comando-fuori-schermo', 1, 'il comando è sotto il bordo dello schermo e la pagina non scorre', el);
      else if (under && !buried.has(under)) {
        buried.add(under);
        add('attenzione', 'comando-nascosto', 1, 'il comando sta tutto sotto il bordo del suo contenitore, che non scorre: se non è un «mostra altro», nessuno lo raggiunge', el);
      }
    }
  }
  // A checkbox is pressed through its label too.
  const target = (el) => {
    const boxes = [el, ...(el.labels ?? [])].map((item) => item.getBoundingClientRect());
    return boxes.sort((a, b) => b.width * b.height - a.width * a.height)[0];
  };
  for (const el of controls) {
    // A link inside a sentence is as high as its line (WCAG 2.5.8 exempts it).
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;
    // «Skip to content» is one pixel until the keyboard reaches it.
    if (unseen(el) && ![...(el.labels ?? [])].some((label) => !unseen(label))) continue;
    const { width, height } = target(el);
    const side = Math.round(Math.min(width, height));
    if (side < 24) add('errore', 'bersaglio-piccolo', 3, `si preme su ${Math.round(width)}×${Math.round(height)}px, minimo 24`, el);
    else if (touch && side < 44) add('attenzione', 'bersaglio-stretto', 3, `si tocca su ${Math.round(width)}×${Math.round(height)}px, con il dito servono 44`, el);
  }
  if (touch) for (const el of controls) if (/^(input|select|textarea)$/i.test(el.tagName) && !/checkbox|radio|button|submit|range|color|file/.test(el.type) && parseFloat(getComputedStyle(el).fontSize) < 16) add('attenzione', 'campo-che-ingrandisce', 18, 'testo del campo sotto 16px: iPhone ingrandisce la pagina', el);

  // The page was opened asking for reduced motion: what still moves ignores the request.
  for (const animation of document.getAnimations()) {
    const { duration, iterations } = animation.effect?.getComputedTiming() ?? {};
    if (animation.playState === 'running' && duration > 100) add(iterations === Infinity ? 'errore' : 'attenzione', 'movimento-ridotto', 19, 'si muove anche con «riduci movimento»', animation.effect.target);
  }

  const fold = innerHeight;
  const buttons = all('button, [role=button], a[href][class*=btn i], a[href][class*=button i], input[type=submit]');
  const strong = buttons.filter((el) => {
    const [r, g, b, a] = rgba(getComputedStyle(el).backgroundColor);
    return a > 0.5 && el.getBoundingClientRect().top < fold && Math.max(r, g, b) - Math.min(r, g, b) > 60;
  });
  const actions = [...new Set(strong.map(name))];
  if (actions.length > 1) add('attenzione', 'azioni-in-gara', 2, `${actions.length} pulsanti pieni nella prima schermata: ${actions.slice(0, 5).join(', ')}`);

  const kinds = (list, read) => [...new Set(list.map(read))];
  const style = {
    caratteri: kinds(written, (el) => getComputedStyle(el).fontFamily.split(',')[0].replaceAll('"', '')),
    misureTesto: kinds(written, (el) => getComputedStyle(el).fontSize),
    coloriTesto: kinds(written, (el) => getComputedStyle(el).color),
    angoliPulsanti: kinds(buttons, (el) => getComputedStyle(el).borderTopLeftRadius),
    altezzePulsanti: kinds(buttons, (el) => `${Math.round(el.getBoundingClientRect().height)}px`),
  };
  // What gives the page its body: a redesign that flattens it has to say so.
  const painted = all('body *').map((el) => getComputedStyle(el));
  const depth = {
    ombre: painted.filter((s) => s.boxShadow !== 'none').length,
    sfocature: painted.filter((s) => (s.backdropFilter ?? 'none') !== 'none').length,
    sfumature: painted.filter((s) => /gradient\(/.test(s.backgroundImage)).length,
    'angoli tondi': painted.filter((s) => parseFloat(s.borderTopLeftRadius) > 0).length,
  };
  for (const [key, limit] of Object.entries({ caratteri: 2, misureTesto: 7, coloriTesto: 8, angoliPulsanti: 2, altezzePulsanti: 3 }))
    if (style[key].length > limit) add('attenzione', `stili-diversi-${key}`, 8, `${style[key].length} valori diversi per ${key} (di solito ${limit} bastano): ${style[key].slice(0, 10).join(', ')}`);

  // What the user asked for this project, once and for all.
  const idle = [];
  for (const { id, on, css, is, not, min, max, allow = 0, says } of rules) {
    // «Never a table» that finds no table is respected; a measure that finds nothing to measure is not.
    if (css && !all(on).length) idle.push(id);
    const wrong = all(on).filter((el) => {
      if (!css) return true;
      const value = getComputedStyle(el).getPropertyValue(css).trim();
      const size = parseFloat(value);
      return (is && !is.includes(value)) || (not && not.includes(value)) || (min !== undefined && size < min) || (max !== undefined && size > max);
    });
    if (wrong.length > allow) add('errore', `regola-${id}`, null, `«${says}»: ${wrong.length} elementi non la rispettano, ammessi ${allow}`, wrong[0]);
  }

  // What the page offers: a redesign that loses one of these has to say so.
  const parts = [
    ...all('h1, h2, h3, [role=heading]').map((el) => `titolo: ${name(el)}`),
    ...controls.map((el) => `${/^(input|select|textarea)$/i.test(el.tagName) ? 'campo' : el.tagName === 'A' ? 'collegamento' : 'comando'}: ${name(el)}`),
    ...all('th, [role=columnheader]').map((el) => `colonna: ${name(el)}`),
  ];
  return { found, style, depth, idle, parts: [...new Set(parts)], title: document.title };
}

/** What breaks when the room or the words change: text out of its box or over other text, labels on two lines,
 * columns of one word, squashed pictures. */
export function measureShape() {
  const found = [];
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  const name = (el) => `${el.tagName.toLowerCase()} «${clean(el.getAttribute('aria-label') || el.innerText || el.alt).slice(0, 60)}»`;
  const add = (level, rule, law, text, el) => found.push({ level, rule, law, text, on: name(el) });
  const linesOf = (el) => [...el.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim()).flatMap((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter(({ width, height }) => width > 1 && height > 1);
  });
  const rows = (lines) => lines.map(({ top }) => top).sort((a, b) => a - b).filter((top, i, all) => !i || top - all[i - 1] > 4).length;
  const alpha = (color) => (color === 'transparent' ? 0 : Number(/[,/]\s*([\d.]+)\)$/.exec(/^rgba|\//.test(color) ? color : '')?.[1] ?? 1));
  const written = [...document.querySelectorAll('body *')].filter((el) => !/^(script|style|noscript|option|textarea)$/i.test(el.tagName) && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && visible(el)).map((el) => ({ el, lines: linesOf(el) })).filter(({ lines }) => lines.length);

  for (const { el, lines } of written) {
    const right = Math.max(...lines.map((line) => line.right));
    const left = Math.min(...lines.map((line) => line.left));
    const bottom = Math.max(...lines.map((line) => line.bottom));
    for (let box = el; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      const edge = box.getBoundingClientRect();
      const drawn = !/^(inline|contents)$/.test(style.display) && (alpha(style.backgroundColor) > 0.05 || (parseFloat(style.borderRightWidth) > 0 && parseFloat(style.borderLeftWidth) > 0) || style.boxShadow !== 'none');
      // What a box cuts is another fault; what is placed by hand, a badge for example, may be meant to stick out.
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') break;
      if (drawn) {
        const out = Math.round(Math.max(right - edge.right, edge.left - left, bottom - edge.bottom - 4));
        if (out > 2) add('errore', 'fuori-dal-riquadro', 1, `il testo esce dal suo riquadro di ${out}px`, el);
        break;
      }
      if (/absolute|fixed/.test(style.position)) break;
    }
    const words = clean(el.textContent).split(' ').length;
    if (words >= 4 && rows(lines) >= 4 && rows(lines) >= words * 0.8) add('attenzione', 'colonna-strozzata', 1, 'una parola per riga', el);
  }

  for (const el of document.querySelectorAll('button, [role=button], [role=tab], nav a, input[type=submit]')) {
    const inside = written.filter((item) => el.contains(item.el));
    if (inside.length === 1 && clean(inside[0].el.textContent).length <= 30 && rows(inside[0].lines) > 1) add('attenzione', 'etichetta-spezzata', 1, 'il nome del comando va a capo', el);
  }

  for (const el of document.images) {
    const { width, height } = el.getBoundingClientRect();
    if (!visible(el) || !el.naturalWidth || Math.min(width, height) < 24 || /\.svg(?:$|\?)|image\/svg/.test(el.currentSrc) || getComputedStyle(el).objectFit !== 'fill') continue;
    if (Math.abs((width / height) / (el.naturalWidth / el.naturalHeight) - 1) > 0.04) add('errore', 'immagine-deformata', 1, 'immagine schiacciata o stirata', el);
  }

  // Two texts on the same spot, both seen: what lies under a window or a sticky bar is not a fault.
  const loose = (el) => !el || el === document.body || (!/fixed|sticky/.test(getComputedStyle(el).position) && loose(el.parentElement));
  const all = written.filter(({ el }) => loose(el)).flatMap(({ el, lines }) => lines.map((line) => ({ el, line }))).sort((a, b) => a.line.top - b.line.top).slice(0, 3000);
  const pairs = [];
  for (let i = 0; i < all.length && pairs.length < 30; i += 1) {
    for (let j = i + 1; j < all.length && all[j].line.top < all[i].line.bottom; j += 1) {
      const [a, b] = [all[i], all[j]];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const wide = Math.min(a.line.right, b.line.right) - Math.max(a.line.left, b.line.left);
      const high = Math.min(a.line.bottom, b.line.bottom) - Math.max(a.line.top, b.line.top);
      if (wide > 4 && high > Math.min(a.line.height, b.line.height) / 2) pairs.push([a.el, b.el, Math.max(a.line.left, b.line.left) + wide / 2 + scrollX, Math.max(a.line.top, b.line.top) + high / 2 + scrollY]);
    }
  }
  const place = [scrollX, scrollY];
  const told = new Set();
  for (const [a, b, x, y] of pairs) {
    if (told.has(a) || told.has(b)) continue;
    scrollTo({ left: x - innerWidth / 2, top: y - innerHeight / 2, behavior: 'instant' });
    const stack = document.elementsFromPoint(x - scrollX, y - scrollY);
    const at = [stack.indexOf(a), stack.indexOf(b)].sort((m, n) => m - n);
    if (at[0] < 0 || stack.slice(at[0], at[1]).some((el) => alpha(getComputedStyle(el).backgroundColor) > 0.9)) continue;
    told.add(a).add(b);
    add('errore', 'testo-sovrapposto', 1, `due testi uno sull’altro, l’altro è ${name(b)}`, a);
  }
  scrollTo({ left: place[0], top: place[1], behavior: 'instant' });
  return found;
}

/** How the things that come back on every page look here, and the colours that are not among the tokens. */
export function measureLook() {
  const visible = (el) => el.getBoundingClientRect().width > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const all = (selector) => [...document.querySelectorAll(selector)].filter(visible);
  const paint = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const known = new Map();
  const rgba = (color) => {
    if (!known.has(color)) {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      known.set(color, [...paint.getImageData(0, 0, 1, 1).data]);
    }
    return known.get(color);
  };
  const hex = (color) => `#${rgba(color).slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const most = (values) => [...values.reduce((count, value) => count.set(value, (count.get(value) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1])[0]?.[0];
  const font = (s) => s.fontFamily.split(',')[0].replaceAll('"', '');
  const edge = (s) => (parseFloat(s.borderTopWidth) && s.borderTopStyle !== 'none' ? `${s.borderTopWidth} ${hex(s.borderTopColor)}` : 'nessuno');
  const high = (el) => `${Math.round(el.getBoundingClientRect().height)}px`;
  const strong = (el) => {
    const [r, g, b, a] = rgba(getComputedStyle(el).backgroundColor);
    return a > 127 && Math.max(r, g, b) - Math.min(r, g, b) > 60;
  };
  const roles = {
    'titolo di pagina': [all('h1').slice(0, 1), { misura: (s) => s.fontSize, peso: (s) => s.fontWeight, carattere: font, colore: (s) => hex(s.color), 'inizio a sinistra': (s, el) => (/center/.test(s.textAlign) ? undefined : `${Math.round(el.getBoundingClientRect().left + parseFloat(s.paddingLeft))}px`) }],
    'titolo di sezione': [all('h2'), { misura: (s) => s.fontSize, peso: (s) => s.fontWeight, colore: (s) => hex(s.color) }],
    'pulsante principale': [all('button, [role=button], a[href][class*=btn i], a[href][class*=button i], input[type=submit]').filter(strong), { colore: (s) => hex(s.backgroundColor), angoli: (s) => s.borderTopLeftRadius, altezza: (s, el) => high(el), testo: (s) => `${s.fontSize} ${s.fontWeight}` }],
    campo: [all('input, select').filter((el) => !/checkbox|radio|button|submit|range|color|file|hidden/.test(el.type)), { altezza: (s, el) => high(el), angoli: (s) => s.borderTopLeftRadius, bordo: edge }],
    'testata di tabella': [all('th'), { testo: (s) => `${s.fontSize} ${s.fontWeight}`, colore: (s) => hex(s.color), maiuscole: (s) => s.textTransform }],
    riquadro: [all('main *, [role=main] *').filter((el) => {
      const s = getComputedStyle(el);
      const { width, height } = el.getBoundingClientRect();
      return width > 200 && height > 60 && !/^(table|thead|tbody|tr|td|th|input|textarea|select|button|img|svg|video|iframe|a)$/i.test(el.tagName) && (s.boxShadow !== 'none' || (parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderRightWidth) > 0 && parseFloat(s.borderTopWidth) > 0));
    }), { angoli: (s) => s.borderTopLeftRadius, bordo: edge, ombra: (s) => (s.boxShadow === 'none' ? 'nessuna' : 'sì') }],
  };
  const looks = {};
  for (const [role, [elements, read]] of Object.entries(roles)) {
    if (!elements.length) continue;
    looks[role] = {};
    for (const [key, get] of Object.entries(read)) {
      const value = most(elements.map((el) => get(getComputedStyle(el), el)).filter((item) => item !== undefined));
      if (value !== undefined) looks[role][key] = value;
    }
  }

  // The colours the project gave a name to. `222 47% 11%` is a colour for who writes hsl(var(--x)).
  const tokens = new Set();
  for (const [key, value] of document.documentElement.computedStyleMap?.() ?? []) {
    if (!key.startsWith('--')) continue;
    const text = String(value[0] ?? '').trim();
    for (const color of [text, `hsl(${text})`]) if (/^(?:#|[a-z-]+\()/i.test(color) && CSS.supports('color', color)) tokens.add(hex(color));
  }
  const foreign = new Map();
  if (tokens.size >= 5) {
    for (const el of all('body, body *')) {
      if (el.closest('svg')) continue;
      const s = getComputedStyle(el);
      const own = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
      const used = [own && ['testo', s.color], ['sfondo', s.backgroundColor], parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && ['bordo', s.borderTopColor]].filter(Boolean);
      for (const [where, color] of used) {
        // A veil over another colour is not a colour of its own; white is white.
        if (rgba(color)[3] < 250 || tokens.has(hex(color)) || hex(color) === '#ffffff') continue;
        const key = `${hex(color)} ${where}`;
        const item = foreign.get(key) ?? { color: hex(color), where, times: 0, on: `${el.tagName.toLowerCase()} «${(el.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)}»` };
        item.times += 1;
        foreign.set(key, item);
      }
    }
  }
  const found = [...foreign.values()].sort((a, b) => b.times - a.times).slice(0, 8).map(({ color, where, times, on }) => ({ level: 'attenzione', rule: 'fuori-dal-sistema', law: null, text: `${color} (${where}) non è fra i colori del progetto: ${times} ${times === 1 ? 'volta' : 'volte'}`, on }));
  return { looks, found };
}

/** The first pixel of every band of the layout, from the rules this page really uses. */
export function breakpoints() {
  const edges = new Set();
  let unread = 0;
  const px = (number, unit) => Number(number) * (unit === 'px' ? 1 : 16);
  const matches = (selector) => {
    try {
      return Boolean(document.querySelector(selector.replace(/::?(?:before|after|placeholder|marker|hover|focus[\w-]*|active|disabled|checked|first-letter|selection)/g, '')));
    } catch {
      return true;
    }
  };
  const uses = (rule, parent) => [...(rule.cssRules ?? [])].some((item) => (item.selectorText && !item.selectorText.includes('&') ? matches(item.selectorText) : item.cssRules?.length ? uses(item, parent) : parent === null || matches(parent)));
  const visit = (rules, parent) => {
    for (const rule of rules) {
      if (rule.styleSheet) read(rule.styleSheet);
      if (rule.media && rule.cssRules && uses(rule, parent)) {
        for (const query of rule.media.mediaText.split(',')) {
          const N = '([\\d.]+)(px|r?em)';
          for (const [, number, unit] of [...query.matchAll(new RegExp(`min-width:\\s*${N}|width\\s*>=\\s*${N}|${N}\\s*<=\\s*width|width\\s*<\\s*${N}`, 'g'))].map((m) => m.filter((part) => part !== undefined))) edges.add(Math.ceil(px(number, unit)));
          for (const [, number, unit] of [...query.matchAll(new RegExp(`max-width:\\s*${N}|width\\s*<=\\s*${N}|width\\s*>\\s*${N}|${N}\\s*<\\s*width`, 'g'))].map((m) => m.filter((part) => part !== undefined))) edges.add(Math.floor(px(number, unit)) + 1);
        }
      }
      if (rule.cssRules) visit(rule.cssRules, rule.selectorText && !rule.selectorText.includes('&') ? rule.selectorText : parent);
    }
  };
  const read = (sheet) => {
    try {
      visit(sheet.cssRules, null);
    } catch {
      unread += 1;
    }
  };
  [...document.styleSheets].forEach(read);
  return { edges: [...edges].sort((a, b) => a - b), unread };
}

/** Writes uncomfortable data in place of the comfortable ones: long names, words without a space, big negative
 * amounts. Only what changes from row to row: a word that comes back (a status, a label) belongs to the product. */
export function hardData() {
  const LONG = 'Maria Antonietta Della Valle Montegrandi e figli';
  const WHOLE = 'Precompressimanutenzionicondominialiassociate';
  const spots = [...document.querySelectorAll('td, dd, li, [role=cell], [role=gridcell], td *, dd *, li *, [role=cell] *, [role=gridcell] *')]
    .filter((el) => !el.closest('nav, button, select, label, th, script, style, [role=tablist], [role=menu]'))
    .flatMap((el) => [...el.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim()));
  // Cards: what stands in three or more brothers of the same kind, the name on top included.
  for (const parent of document.querySelectorAll('main, main *, [role=main], [role=main] *')) {
    const kinds = [...parent.children].reduce((count, el) => count.set(`${el.tagName} ${el.className}`, (count.get(`${el.tagName} ${el.className}`) ?? 0) + 1), new Map());
    for (const card of parent.children) {
      if (kinds.get(`${card.tagName} ${card.className}`) < 3 || card.children.length < 2) continue;
      for (const el of card.querySelectorAll('*')) if (!el.closest('nav, button, select, label, th, form, fieldset, svg, script, style')) spots.push(...[...el.childNodes].filter((node) => node.nodeType === 3 && node.textContent.trim()));
    }
  }
  const nodes = [...new Set(spots)];
  const times = nodes.reduce((count, node) => count.set(node.textContent.trim(), (count.get(node.textContent.trim()) ?? 0) + 1), new Map());
  const AMOUNT = /^([^\d-]*)-?\d[\d.,\s]*([^\d/:]*)$/;
  let words = 0;
  let amounts = 0;
  for (const node of nodes) {
    const text = node.textContent.trim();
    // Money only: a number alone may be a code, a telephone or a year.
    if (AMOUNT.test(text) && (/[.,]\d{2}(?!\d)/.test(text) || /[€$£]/.test(text)) && !text.includes('%')) {
      if (amounts++ % 3 === 0) node.textContent = node.textContent.replace(text, text.replace(AMOUNT, '$1-1.234.567,89$2'));
    } else if (times.get(text) === 1 && /\p{L}{2}/u.test(text) && !/\d{1,2}[/:.]\d/.test(text)) {
      const turn = words++ % 3;
      if (turn < 2) node.textContent = node.textContent.replace(text, () => (turn ? WHOLE : `${text} ${LONG}`));
    }
  }
  return { words: Math.ceil(words * 2 / 3), amounts: Math.ceil(amounts / 3) };
}

/** Milliseconds from the request to the largest thing shown, as the browser counted them. Null when it did not. */
export function openingTime() {
  return new Promise((resolve) => {
    let last = null;
    const end = () => (watcher.disconnect(), resolve(last));
    // A slow computer tells it late: wait for the first answer, then a moment for a larger one.
    const never = setTimeout(end, 3000);
    const watcher = new PerformanceObserver((list) => {
      if (last === null) (clearTimeout(never), setTimeout(end, 100));
      last = Math.round(list.getEntries().at(-1).startTime);
    });
    watcher.observe({ type: 'largest-contentful-paint', buffered: true });
  });
}

/** The look of the focused element and of the same element at rest, to tell whether focus shows. */
export function focusState() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  // A transition would still show the look of before.
  const still = () => document.getAnimations().forEach((animation) => animation instanceof CSSTransition && animation.finish());
  const paint = (s) => [s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? 'none' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, s.boxShadow, s.borderColor, s.borderWidth, s.backgroundColor, s.textDecorationLine].join('|');
  // A real checkbox under a drawn one has a ring that nobody sees.
  const seenBy = (node) => {
    const { width, height } = node.getBoundingClientRect();
    return width > 2 && height > 2 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !/^rect\((?:0|1)px/.test(getComputedStyle(node).clip);
  };
  const look = (node) => {
    if (!seenBy(node)) return 'nascosto';
    const drawn = ['::before', '::after'].map((part) => getComputedStyle(node, part)).map((s) => (s.content === 'none' ? '' : paint(s)));
    return [paint(getComputedStyle(node)), ...drawn].join('|');
  };
  // The ring may sit on the wrapper of a field, on a part of the command, or on what is drawn beside it.
  const beside = [];
  for (let next = el.nextElementSibling; next && beside.length < 3; next = next.nextElementSibling) beside.push(next, ...[...next.children].slice(0, 3));
  const nodes = [...new Set([el, el.parentElement, el.parentElement?.parentElement, ...(el.labels ?? []), ...[...el.querySelectorAll('*')].slice(0, 20), ...beside])].filter(Boolean);
  still();
  const on = nodes.map(look).join('#');
  // Its own page, its own inside, or a guard that sends the focus on: the ring is not on this element.
  const elsewhere = el.tagName === 'IFRAME' || el.shadowRoot || el.tagName.includes('-') || el.getAttribute('aria-hidden') === 'true';
  const box = el.getBoundingClientRect();
  const middle = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const inside = box.bottom > 0 && box.top < innerHeight;
  // Only what stays put while the page scrolls can hide it: a sticky header, a bar at the bottom.
  const fixed = (node) => node && node !== document.body && (/fixed|sticky/.test(getComputedStyle(node).position) || fixed(node.parentElement));
  const covered = inside && box.width > 1 && middle && !el.contains(middle) && !middle.contains(el) && !fixed(el) && fixed(middle);
  const seen = window.__lookSeen ??= new Set();
  const again = seen.has(el);
  seen.add(el);
  el.blur();
  still();
  const off = nodes.map(look).join('#');
  el.focus({ preventScroll: true, focusVisible: true });
  return { again, shown: Boolean(elsewhere) || on !== off, covered: Boolean(covered), name: `${el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.textContent || el.placeholder || '').replace(/\s+/g, ' ').trim().slice(0, 60)}»` };
}

/** A window is open: is the keyboard in it? Null when there is none. */
export function openWindow() {
  const shows = (el) => el.getBoundingClientRect().height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // A wrapper may have no height of its own, with everything fixed inside it.
  const windows = [...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog]')].filter((el) => (el.matches(':modal') || el.getAttribute('aria-modal') === 'true') && (shows(el) || [...el.querySelectorAll('*')].some(shows)));
  const active = document.activeElement;
  const nowhere = !active || active === document.body;
  // The list of a field may be drawn outside the window that names it.
  const lists = (el) => [...el.querySelectorAll('[aria-controls], [aria-owns]')].flatMap((item) => `${item.getAttribute('aria-controls') ?? ''} ${item.getAttribute('aria-owns') ?? ''}`.split(/\s+/)).filter(Boolean).map((id) => document.getElementById(id));
  // Focus on the box around the window is how some libraries hold it; the browser itself holds a native one.
  const holds = (el) => (nowhere ? el.matches(':modal') : el.contains(active) || active.contains(el) || lists(el).some((list) => list?.contains(active)));
  const open = windows.findLast(holds) ?? windows.at(-1);
  if (!open) return null;
  const name = open.getAttribute('aria-label') || document.getElementById(open.getAttribute('aria-labelledby'))?.textContent || open.querySelector('h1, h2, h3')?.textContent || '';
  return { inside: holds(open), body: nowhere, name: name.replace(/\s+/g, ' ').trim().slice(0, 60) };
}

/** Starts the clock at the next press and stops it at the first change of the page. */
export function watchReaction() {
  const state = (window.__lookReaction = { at: null, ms: null });
  const start = () => (state.at ??= performance.now());
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, start, { capture: true, once: true });
  const watcher = new MutationObserver(() => {
    if (state.at === null) return;
    state.ms = Math.round(performance.now() - state.at);
    watcher.disconnect();
  });
  watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}
