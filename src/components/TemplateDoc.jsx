import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FONTS, ROLL_ITEMS, rollFixedLength, contentSize, pageSize, isRoll, fieldLabel, columnLabel, columnAlign, PX_PER_MM } from '../lib/templates';
import { num, qty as fmtQty } from '../lib/format';

export const accentOf = (tpl, company) => tpl.style.accent || company?.theme?.primary || '#2ca01c';

const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const CELL_CLASS = { rate: 'n', amount: 'n', qty: 'q' };
const QTY_KEYS = ['pkg', 'ctn', 'pcs', 'qty'];

// a box that prints nothing for this document (it is left out of the page, see Box)
function printsNothing(b, ctx) {
  const pic = b.kind === 'logo' || b.kind === 'image';
  if (!(b.hideEmpty || pic)) return false;
  if (pic) return !(b.kind === 'logo' ? ctx.logo : b.src);
  if (b.kind === 'text') return !b.text;
  if (b.kind === 'field' && b.field !== 'companyBlock' && b.field !== 'totals') return (ctx.values[b.field] ?? '') === '';
  return false;
}

// A header / footer is as tall as the lowest box that prints in it, not as tall as it was drawn: boxes taken out, or
// left empty, no longer leave a blank strip. Kept as designed when nothing in it prints (room left on purpose, e.g.
// for pre-printed letterhead) or when the template turns this off.
function fitBand(band, height, tpl, ctx) {
  const shown = tpl.boxes.filter((b) => b.band === band && !b.hidden && !printsNothing(b, ctx));
  if (!shown.length) return height;
  return Math.min(height, Math.round((Math.max(...shown.map((b) => b.y + b.h)) + 1.5) * 10) / 10);
}

/**
 * Renders one printable document from a template.
 * design = { selectedId, onBoxDown(e, box, mode), onBandDown(e, band), grid } turns it into the Layout Designer canvas.
 */
export default function TemplateDoc({ template: tpl, ctx, design }) {
  const st = tpl.style;
  const { w: W, h: H } = contentSize(tpl.page);
  const accent = accentOf(tpl, ctx.company);
  // receipt rolls: everything flows, nothing is clipped
  const flow = !design && W < 100;
  // 58 mm paper has room for item, quantity and amount only (the rate is on the line total anyway)
  const tiny = flow && W < 70;
  // thermal paper prints thin and light, so receipt text is set larger and bold (see .tdoc.roll)
  const boost = flow ? (tiny ? 1.12 : 1.22) : 1;
  const cols = tpl.columns.filter((c) => c.print && !(tiny && c.key === 'rate'));
  const colW = (c) => (tiny ? { item: 40, desc: 40, qty: 22, amount: 38 }[c.key] ?? num(c.width) : num(c.width));
  const totalW = cols.reduce((s, c) => s + Math.max(1, colW(c)), 0) || 1;
  const pct = (c) => (Math.max(1, colW(c)) / totalW) * 100 + '%';
  const uomInQty = !cols.some((c) => c.key === 'uom' || c.key === 'ctn');
  // the table only stretches to the footer when the template asks to fill the page; otherwise a short bill prints short
  const trim = !design && !flow && st.fitBands !== false;
  const headerH = trim ? fitBand('header', tpl.headerHeight, tpl, ctx) : tpl.headerHeight;
  const footerH = trim ? fitBand('footer', tpl.footerHeight, tpl, ctx) : tpl.footerHeight;
  const bodyMin = !flow && st.fillPage ? Math.max(15, H - headerH - footerH - 4) : 0;
  // "Total" goes in the column just before the first quantity column
  const totalLabelAt = Math.max(0, cols.findIndex((c) => QTY_KEYS.includes(c.key)) - 1);
  const framed = st.borders === 'grid' || st.borders === 'columns';

  // carton invoices show the quantities once, on the Total row, not on every item
  const carton = !!ctx.lineTotals && cols.some((c) => c.key === 'ctn' || c.key === 'pcs');
  // every other bill gets a "Total qty" row, so the total quantity sits right under the Qty column
  const qtyRow = !carton && ctx.qtySum > 0 && cols.some((c) => c.key === 'qty');
  const totalRow = carton || qtyRow;
  const sums = carton ? ctx.lineTotals : { qty: ctx.qtySum };

  const cell = (l, key) => (carton && QTY_KEYS.includes(key) ? '' : key === 'qty' && uomInQty && l.qty && l.uom ? `${l.qty} ${l.uom}` : l[key]);

  // one receipt of a fixed length (210 / 297 mm) holds a fixed number of items (20 / 30); more items go on to the next receipt
  const fixedLen = !design && flow ? rollFixedLength(tpl.page) : 0;
  // an A5 (portrait) page always holds 25 rows (bold, larger text): a short bill gets empty rows to fill the page, a longer one goes on to the next
  // page with the rest of its items, and the totals and the footer are printed on the last page only
  const a5 = !design && !flow && tpl.page?.size === 'A5' && tpl.page?.orientation !== 'landscape';

  // `zoom` shrinks a receipt that would be taller than its paper (see Slip); `note` closes a receipt that is continued
  const renderDoc = (lines, last, zoom = 1, note = '', slip = null) => (
    <div
      className={'tdoc' + (design ? ' design' : '') + (design?.grid ? ' grid' : '') + (flow ? ' roll' : '') + (slip ? ' slip' : '') + (slip && a5 ? ' a5' : '')}
      style={{ width: W / zoom + 'mm', height: slip ? slip.avail / zoom + 'mm' : undefined, zoom: zoom === 1 ? undefined : zoom, fontFamily: (FONTS[st.font] || FONTS.system).css, fontSize: num(st.fontSize || 9) * boost + 'pt', '--acc': accent }}
    >
      <Band band="header" height={headerH} tpl={tpl} ctx={ctx} design={design} accent={accent} flow={flow ? W : 0} boost={boost} hz={1 / zoom} />
      <div className="tdoc-body" style={{ minHeight: bodyMin && !slip ? bodyMin + 'mm' : undefined }}>
        <table className={`tdoc-lines b-${st.borders} h-${st.tableHeader}${st.zebra ? ' zebra' : ''}${tiny ? ' tiny' : ''}`}>
          <colgroup>
            {cols.map((c) => (
              <col key={c.key} style={{ width: pct(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.key} style={{ textAlign: columnAlign(c.key) }}>
                  {c.key === 'qty' && !c.label && cols.some((x) => x.key === 'ctn') ? 'T/Qty' : columnLabel(tpl, c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c.key} className={CELL_CLASS[c.key]} style={{ textAlign: columnAlign(c.key) }}>
                    {cell(l, c.key)}
                  </td>
                ))}
              </tr>
            ))}
            {slip &&
              Array.from({ length: Math.max(0, slip.per - lines.length) }, (_, i) => (
                <tr key={'blank' + i} className="tdoc-blank">
                  {cols.map((c) => (
                    <td key={c.key}>&nbsp;</td>
                  ))}
                </tr>
              ))}
            {!lines.length && !slip && (
              <tr>
                <td colSpan={cols.length || 1} className="tdoc-nolines">
                  &nbsp;
                </td>
              </tr>
            )}
          </tbody>
          {last && totalRow && (
            // in a tfoot, so a bill of several pages shows the total quantity at the foot of every page
            <tfoot>
              <tr className="tdoc-total">
                {cols.map((c, i) => (
                  <td key={c.key} className={CELL_CLASS[c.key]} style={{ textAlign: columnAlign(c.key) }}>
                    {QTY_KEYS.includes(c.key) ? (c.key === 'pkg' || sums[c.key] === undefined ? '' : fmtQty(sums[c.key])) : i === totalLabelAt ? (carton ? 'Total' : 'Total qty') : ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
        {framed && !flow && (
          <div className="tdoc-frame" aria-hidden="true">
            {cols.map((c) => (
              <span key={c.key} style={{ width: pct(c) }} />
            ))}
          </div>
        )}
        {design && <div className="band-tag body">Line items · columns are set in Data Layout › Columns</div>}
      </div>
      {last ? <Band band="footer" height={footerH} tpl={tpl} ctx={ctx} design={design} accent={accent} flow={flow ? W : 0} boost={boost} hz={1 / zoom} /> : <div className="tdoc-cont">{note}</div>}
      {st.stamps && ctx.stamp && <div className={'tdoc-stamp ' + ctx.stamp.toLowerCase()}>{ctx.stamp}</div>}
    </div>
  );

  if (!fixedLen && !a5) return renderDoc(ctx.lines, true);
  const per = fixedLen ? ROLL_ITEMS[fixedLen] : A5_ITEMS;
  const avail = fixedLen ? fixedLen - 2 * num(tpl.page.margin ?? 4) - 1 : H - 1;
  const what = fixedLen ? 'receipt' : 'page';
  const n = Math.max(1, Math.ceil(ctx.lines.length / per));
  const sig = [tpl.id, tpl.boxes.length, tpl.headerHeight, tpl.footerHeight, st.fontSize, W, ctx.lines.length].join('|');
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <Slip key={i + '|' + sig} avail={avail}>
          {(z) => renderDoc(ctx.lines.slice(i * per, (i + 1) * per), i === n - 1, z, `Continued on the next ${what} (${i + 1} of ${n})`, { avail: avail - PRINT_SLACK_MM, per })}
        </Slip>
      ))}
    </>
  );
}

// rows on one A5 page
const A5_ITEMS = 25;

// One receipt of a fixed length (80 x 297 mm): header at the top, the table of 30 (or 20) rows, the footer at the bottom.
// The receipt is exactly as tall as the paper; if its header, rows and footer need more room than that, the whole receipt is
// scaled down just enough to fit (the largest scale that does not overflow is searched for).
function Slip({ avail, children }) {
  const ref = useRef(null);
  const [z, setZ] = useState(1);
  const range = useRef({ lo: 0.4, hi: 1.001, done: false });
  useLayoutEffect(() => {
    const el = ref.current?.firstElementChild;
    const r = range.current;
    if (!el || r.done) return;
    const fits = el.scrollHeight - el.clientHeight <= 1;
    if (fits) r.lo = z;
    else r.hi = z;
    if (r.hi - r.lo < 0.012 || (!fits && z <= 0.401)) {
      r.done = true;
      if (z !== r.lo) setZ(r.lo);
    } else setZ((r.lo + r.hi) / 2);
  });
  // a logo changes the height once it has loaded: search again then
  useEffect(() => {
    const imgs = [...(ref.current?.querySelectorAll('img') || [])].filter((i) => !i.complete);
    const again = () => {
      range.current = { lo: 0.4, hi: 1.001, done: false };
      setZ(1);
    };
    imgs.forEach((i) => i.addEventListener('load', again));
    return () => imgs.forEach((i) => i.removeEventListener('load', again));
  }, []);
  return (
    <div ref={ref} className="tslip" style={{ height: avail + 'mm' }}>
      {children(z)}
    </div>
  );
}

// boxes that share a horizontal strip of the design become one row, rows stack top to bottom
function flowRows(boxes) {
  const rows = [];
  [...boxes]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .forEach((b) => {
      const r = rows[rows.length - 1];
      if (r && b.y < r.bottom - 0.5) {
        r.boxes.push(b);
        r.bottom = Math.max(r.bottom, b.y + b.h);
      } else rows.push({ top: b.y, bottom: b.y + b.h, boxes: [b] });
    });
  rows.forEach((r) => r.boxes.sort((a, b) => a.x - b.x));
  return rows;
}

// `hz` = 1 / the zoom of a page that was scaled down to fit: the boxes sit at fixed mm, so their widths are stretched back,
// otherwise the header and footer would shrink towards the left while the table keeps the full width
function Band({ band, height, tpl, ctx, design, accent, flow = 0, boost = 1, hz = 1 }) {
  const boxes = tpl.boxes.filter((b) => b.band === band && !b.hidden);
  if (flow) {
    const rows = flowRows(boxes);
    return (
      <div className={'tdoc-band flow ' + band} data-band={band}>
        {rows.map((r, i) => {
          let right = 0;
          return (
            <div key={i} className="tflow-row" style={{ marginTop: i ? Math.min(2.5, Math.max(0, r.top - rows[i - 1].bottom)) + 'mm' : 0 }}>
              {r.boxes.map((b) => {
                const ml = Math.max(0, b.x - right);
                right = b.x + b.w;
                return <Box key={b.id} b={b} tpl={tpl} ctx={ctx} design={design} accent={accent} flow={{ W: flow, ml }} boost={boost} />;
              })}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className={'tdoc-band ' + band} style={{ height: height + 'mm' }} data-band={band}>
      {boxes.map((b) => (
        <Box key={b.id} b={b} tpl={tpl} ctx={ctx} design={design} accent={accent} hz={hz} />
      ))}
      {design && (
        <>
          <div className="band-tag">{band === 'header' ? 'Header' : 'Footer'}</div>
          <div className="band-resize" title="Drag to change the height" onPointerDown={(e) => design.onBandDown(e, band)} />
        </>
      )}
    </div>
  );
}

function Box({ b, tpl, ctx, design, accent, flow, boost = 1, hz = 1 }) {
  const v = ctx.values;
  const sel = design?.selectedId === b.id;
  const color = b.color === 'accent' ? accent : b.color || undefined;
  const bg = b.bg === 'accent' ? accent : b.bg || undefined;
  const base = num(tpl.style.fontSize || 9);
  const size = (b.size ? num(b.size) : base) * boost;
  const pic = b.kind === 'logo' || b.kind === 'image';

  let label = null;
  let body = null;
  let empty = false;
  if (b.kind === 'field') {
    if (b.field === 'companyBlock') {
      const c = tpl.company;
      const lines = [
        c.address && v.companyAddress,
        c.phone && v.companyPhone && 'Ph: ' + v.companyPhone,
        c.email && v.companyEmail,
        c.website && v.companyWebsite,
        c.ntn && v.companyNtn && 'NTN: ' + v.companyNtn,
      ].filter(Boolean);
      body = (
        <div className="tb-co">
          {c.name && (
            <div className="co-name" style={{ fontSize: size * 1.55 + 'pt' }}>
              {v.companyName}
            </div>
          )}
          {lines.length > 0 && <div className="tb-pre">{lines.join('\n')}</div>}
        </div>
      );
    } else if (b.field === 'totals') {
      body = (
        <div className="tb-totals">
          {ctx.totals.map((r) => (
            <div key={r.field} className={'tt' + (r.strong ? ' strong' : '')}>
              <span>
                {r.label || fieldLabel(tpl, r.field)}
                {r.qty && <span className="tt-qty"> · Qty {r.qty}</span>}
              </span>
              <span>{r.value}</span>
            </div>
          ))}
        </div>
      );
    } else {
      const val = v[b.field] ?? '';
      empty = val === '';
      if (b.labelPos !== 'none') label = <div className="tb-label">{fieldLabel(tpl, b.field)}</div>;
      body = <div className={'tb-val' + (empty && design ? ' ph' : '')}>{empty && design ? '‹' + fieldLabel(tpl, b.field) + '›' : val}</div>;
    }
  } else if (b.kind === 'text') {
    empty = !b.text;
    body = <div className="tb-val">{b.text}</div>;
  } else if (pic) {
    // the logo is the company's one logo; an Image box carries its own picture
    const src = b.kind === 'logo' ? ctx.logo : b.src;
    empty = !src;
    const pos = b.align === 'center' ? 'center' : b.align === 'right' ? 'right center' : 'left center';
    // on a roll the picture is only as tall as it needs to be (its own proportions, never taller than the box was drawn),
    // so no blank slot is left above the shop name
    const rollImg = flow ? { width: (Math.min(b.w, flow.W) / flow.W) * 100 + '%', height: 'auto', maxHeight: b.h + 'mm', alignSelf: b.align === 'center' ? 'center' : b.align === 'right' ? 'flex-end' : 'flex-start' } : null;
    body = src ? <img src={src} alt="" style={{ objectPosition: pos, ...rollImg }} /> : design ?<div className="tb-val ph">{b.kind === 'logo' ? 'Logo — upload it in Basic Customization' : 'Image — choose a picture'}</div> : null;
  } else if (b.kind === 'sign') {
    body = (
      <div className="tb-sign" style={{ borderTopColor: color || '#000' }}>
        {b.text}
      </div>
    );
  } else if (b.kind === 'line') {
    body = <div className="tb-line" style={{ borderTopColor: color || '#000', borderTopWidth: b.bold ? '0.7mm' : '0.3mm' }} />;
  }

  if (!design && (b.hideEmpty || pic || (flow && b.kind === 'field' && b.field !== 'totals')) && empty) return null;

  // on a roll the box keeps its width (as a share of the paper) but its height follows the text
  // (a signature's room to sign is the space above its line, so it needs no height of its own below the text)
  const place = flow
    ? { width: (Math.min(b.w, flow.W) / flow.W) * 100 + '%', minHeight: b.kind === 'line' ? b.h + 'mm' : undefined }
    : { left: b.x * hz + 'mm', top: b.y + 'mm', width: b.w * hz + 'mm', height: b.h + 'mm' };
  const style = {
    ...place,
    fontSize: b.size ? size + 'pt' : undefined,
    fontWeight: b.bold ? 700 : undefined,
    fontStyle: b.italic ? 'italic' : undefined,
    textAlign: b.align,
    color: b.kind === 'sign' || b.kind === 'line' ? undefined : color,
    background: bg,
  };
  return (
    <div
      className={`tbox k-${b.kind} bd-${b.border} lp-${b.labelPos} th-${tpl.style.tableHeader}` + (flow ? ' flow' : '') + (sel ? ' sel' : '')}
      style={style}
      data-box={b.id}
      onPointerDown={design ? (e) => design.onBoxDown(e, b, 'move') : undefined}
    >
      {label}
      {body}
      {sel && HANDLES.map((h) => <span key={h} className={'rh rh-' + h} onPointerDown={(e) => design.onBoxDown(e, b, h)} />)}
    </div>
  );
}

// A whole page (paper + margins), optionally scaled down for thumbnails / previews
export function PageSheet({ template, ctx, scale = 1, design, className = '' }) {
  const { w, h } = pageSize(template.page);
  const m = num(template.page.margin ?? 12);
  return (
    <div className={'tsheet ' + className} style={{ width: w + 'mm', minHeight: isRoll(template.page) && !design ? undefined : h + 'mm', padding: m + 'mm', zoom: scale }}>
      <TemplateDoc template={template} ctx={ctx} design={design} />
    </div>
  );
}

// fit a page into a box `px` wide
export const fitScale = (template, px) => Math.min(1.25, px / (pageSize(template.page).w * PX_PER_MM));

// A fixed-size receipt is laid out a few mm shorter than its paper: printing sets the rows a little taller than the screen does
const PRINT_SLACK_MM = 5;

// longest single receipt slip (mm); anything longer goes on to the next slip
const ROLL_MAX_MM = 300;

// @page rule that matches the template's paper (used when printing).
// A receipt roll gets a page exactly as long as the printed receipt (measured), so the printer neither cuts the end off
// nor feeds blank paper.
export function PageRule({ template, lines = 0 }) {
  const { w, h } = pageSize(template.page);
  const m = num(template.page.margin ?? 12);
  const roll = isRoll(template.page);
  const [measured, setMeasured] = useState(0);
  // a receipt of a chosen length (210 / 297 mm) is always exactly that long
  const fixedLen = rollFixedLength(template.page);
  useLayoutEffect(() => {
    if (!roll || fixedLen) return;
    const el = document.querySelector('#print-root .tdoc');
    if (!el) return;
    const measure = () => setMeasured(Math.ceil(el.getBoundingClientRect().height / PX_PER_MM));
    measure();
    // a picture (logo) has no height until it has loaded: measure again whenever the receipt changes size
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [roll, fixedLen, template, lines]);
  const guess = 2 * m + template.headerHeight + template.footerHeight + 16 + lines * 10;
  // A very long bill is not squeezed onto one giant slip (the printer would shrink it to fit): the page length is capped
  // and the item lines continue on the next slip, whole rows only, with the column headings repeated.
  // Printing lays each row out a little taller than the screen does (about 0.1 mm a row). A slip cut to the exact measured length
  // would push the totals onto a second, nearly empty slip, so the length gets a few mm to spare, a bit more for longer bills.
  const len = fixedLen || Math.ceil(roll ? Math.min(ROLL_MAX_MM, measured > 0 ? measured + 2 * m + 4 + lines * 0.15 : guess) : h);
  // the desktop program prints a receipt on paper exactly this long (see PrintProvider)
  useLayoutEffect(() => {
    const root = document.getElementById('print-root');
    if (root && roll) root.dataset.page = `${w}x${len}`;
  }, [roll, w, len]);
  return <style>{`@media print { @page { size: ${w}mm ${len}mm; margin: ${m}mm; } }`}</style>;
}
