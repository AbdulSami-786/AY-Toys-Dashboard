import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Settings2 } from 'lucide-react';
import { Modal, useDialog } from './ui';
import TemplateDoc, { PageSheet, PageRule, fitScale } from './TemplateDoc';
import { buildDocContext, resolveTemplate, templatesFor, getTemplate } from '../lib/templates';

const PrintCtx = createContext(null);
export const usePrint = () => useContext(PrintCtx);

export function PrintProvider({ children }) {
  const [content, setContent] = useState(null);
  const dlg = useDialog();
  useEffect(() => {
    const after = () => setContent(null);
    window.addEventListener('afterprint', after);
    return () => window.removeEventListener('afterprint', after);
  }, []);
  const print = useCallback(
    (node) => {
      const root = document.getElementById('print-root');
      if (root) delete root.dataset.page;
      setContent(node);
      // after the page length has been measured (PageRule)
      setTimeout(async () => {
        try {
          // a logo is part of the receipt's length: wait for it (never longer than 3 s), then for the page length to be measured again
          const pics = [...(root?.querySelectorAll('img') || [])];
          if (pics.length) {
            await Promise.race([Promise.all(pics.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 3000))]);
            await new Promise((r) => setTimeout(r, 120));
          }
          const [w, h] = (root?.dataset.page || '').split('x').map(Number);
          // a receipt in the desktop program: printed on paper exactly as long as the bill, not the printer's own paper
          // length (blank paper after a short bill); window.print() can't choose the paper
          if (window.ayDesktop?.print && w && h) {
            const r = await window.ayDesktop.print({ w, h }).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
            setContent(null);
            // the printer refused that paper size: print the usual way instead of doing nothing (cancelled = the user closed the dialog)
            if (r && r.ok === false && !/cancel/i.test(r.reason || '')) {
              setContent(node);
              await new Promise((x) => setTimeout(x, 300));
              window.print();
            }
          } else window.print();
        } catch (e) {
          setContent(null);
          dlg.alert('The document could not be printed: ' + String(e?.message || e));
        }
      }, 250);
    },
    [dlg],
  );
  const root = document.getElementById('print-root');
  return (
    <PrintCtx.Provider value={print}>
      {children}
      {content && root && createPortal(content, root)}
    </PrintCtx.Provider>
  );
}

// Printable transaction, laid out by its form template (Lists › Templates)
export function TxnPrint({ txn, company, L, ledger, template }) {
  const tpl = template || resolveTemplate(company, txn);
  const ctx = buildDocContext({ txn, company, L, ledger, template: tpl });
  return (
    <>
      <PageRule template={tpl} lines={ctx.lines.length} />
      <TemplateDoc template={tpl} ctx={ctx} />
    </>
  );
}

// Print a template with sample (or given) data
export function TemplatePrint({ template, ctx }) {
  return (
    <>
      <PageRule template={template} lines={ctx.lines.length} />
      <TemplateDoc template={template} ctx={ctx} />
    </>
  );
}

/** Print Preview dialog: pick any template of this form and see the page before printing. */
export function PrintPreviewModal({ txn, company, L, ledger, onClose, onCustomize, onUseTemplate }) {
  const print = usePrint();
  const options = templatesFor(company, txn.type);
  const [tplId, setTplId] = useState(() => resolveTemplate(company, txn).id);
  const tpl = getTemplate(company, tplId, txn.type);
  const ctx = useMemo(() => buildDocContext({ txn, company, L, ledger, template: tpl }), [txn, company, L, ledger, tpl]);
  return (
    <Modal
      title="Print Preview"
      onClose={onClose}
      width={900}
      className="preview-modal"
      footer={
        <>
          <label className="flex small">
            Template
            <select value={tplId} onChange={(e) => setTplId(e.target.value)} style={{ width: 230 }}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          {onUseTemplate && tplId !== (txn.templateId || resolveTemplate(company, txn).id) && (
            <button className="btn" onClick={() => onUseTemplate(tplId)}>
              Use on this form
            </button>
          )}
          {onCustomize && (
            <button className="btn" onClick={() => onCustomize(tplId)}>
              <Settings2 size={14} /> Customize…
            </button>
          )}
          <span className="sp" />
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" autoFocus onClick={() => print(<TxnPrint txn={txn} company={company} L={L} ledger={ledger} template={tpl} />)}>
            <Printer size={14} /> Print
          </button>
        </>
      }
    >
      <div className="preview-stage">
        <PageSheet template={tpl} ctx={ctx} scale={fitScale(tpl, 820)} />
      </div>
    </Modal>
  );
}
