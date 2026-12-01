import pdfStyles from './learningSummaryPdf.css?raw';

const MM_TO_PX = 96 / 25.4;
const MARGIN_MM = 12;
const WIDTH_MM = 210 - MARGIN_MM * 2;
const HEIGHT_MM = 297 - MARGIN_MM * 2;
const WIDTH_PX = Math.floor(WIDTH_MM * MM_TO_PX);
const HEIGHT_PX = Math.floor(HEIGHT_MM / WIDTH_MM * WIDTH_PX);

export interface PdfBlock {
  top: number;
  bottom: number;
}

/** Choose a page boundary before a row, correction or text line would be cut. */
export function summaryPdfPageEnd(start: number, capacity: number, total: number, blocks: PdfBlock[]): number {
  let end = Math.min(start + capacity, total);
  if (end === total) return end;
  let previous: number;
  do {
    previous = end;
    for (const block of blocks) {
      if (block.top > start + 1 && block.top < end && block.bottom > end && block.bottom - block.top <= capacity) {
        // Keep fractional CSS coordinates: rounding down cuts into the preceding
        // row and can push every contiguous row onto a separate page.
        end = block.top;
      }
    }
  } while (end < previous);
  return end;
}

function measureBlocks(root: HTMLElement): PdfBlock[] {
  const origin = root.getBoundingClientRect().top;
  const blocks: PdfBlock[] = [];
  const add = (rect: DOMRect) => {
    if (rect.height > 0) blocks.push({ top: rect.top - origin, bottom: rect.bottom - origin });
  };
  for (const element of root.querySelectorAll('tr, p, [data-pdf-keep-together], h1, h2, h3, h4')) {
    add(element.getBoundingClientRect());
    if (/^H[1-4]$/.test(element.tagName)) {
      const next = element.nextElementSibling;
      const lead = next?.querySelector('tbody tr, li, p') ?? next;
      if (lead) blocks.push({ top: element.getBoundingClientRect().top - origin, bottom: lead.getBoundingClientRect().bottom - origin });
    }
  }
  // A very long paragraph or row can span pages; protect individual lines as well.
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = root.ownerDocument.createRange();
  while (walker.nextNode()) {
    if (!walker.currentNode.textContent?.trim()) continue;
    range.selectNodeContents(walker.currentNode);
    for (const rect of range.getClientRects()) add(rect);
  }
  return blocks;
}

async function copyStyles(source: Document, target: Document): Promise<void> {
  const loading: Promise<void>[] = [];
  for (const stylesheet of source.querySelectorAll('style, link[rel="stylesheet"]')) {
    const copy = target.importNode(stylesheet, true);
    if (copy.tagName === 'LINK') {
      copy.setAttribute('href', new URL(stylesheet.getAttribute('href') ?? '', source.baseURI).href);
      loading.push(new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('PDF 样式加载超时，请重试')), 10000);
        copy.addEventListener('load', () => { clearTimeout(timeout); resolve(); }, { once: true });
        copy.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('PDF 样式加载失败，请重试')); }, { once: true });
      }));
    }
    target.head.appendChild(copy);
  }
  const style = target.createElement('style');
  style.textContent = `html,body{margin:0;background:#fff}body{width:${WIDTH_PX}px}${pdfStyles}`;
  target.head.appendChild(style);
  await Promise.all(loading);
}

export async function exportLearningSummaryPdf(
  report: HTMLElement,
  completedAt: string,
  sessionId: string,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  // Snapshot before loading libraries so later page updates cannot alter this export.
  const snapshot = report.cloneNode(true) as HTMLElement;
  for (const element of snapshot.querySelectorAll('[data-pdf-ignore], button')) element.remove();
  for (const details of snapshot.querySelectorAll('details')) details.open = true;
  const iframe = document.createElement('iframe');
  iframe.title = '学习小结 PDF 导出';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH_PX}px;height:${HEIGHT_PX}px;border:0;pointer-events:none`;
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new Error('无法创建 PDF，请重试');
    const root = doc.createElement('main');
    root.className = report.closest('main')?.className ?? '';
    root.dataset.summaryPdf = '';
    root.appendChild(doc.adoptNode(snapshot));
    doc.body.appendChild(root);
    await copyStyles(report.ownerDocument, doc);
    await doc.fonts.ready;
    signal.throwIfAborted();
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    signal.throwIfAborted();
    const blocks = measureBlocks(root);
    const total = Math.ceil(root.getBoundingClientRect().height);
    if (!total) throw new Error('暂无可导出的小结内容');
    const table = root.querySelector('table');
    const header = table?.querySelector('thead');
    const origin = root.getBoundingClientRect().top;
    const headerTop = (header?.getBoundingClientRect().top ?? 0) - origin;
    const headerHeight = Math.ceil(header?.getBoundingClientRect().height ?? 0);
    const tableBottom = (table?.getBoundingClientRect().bottom ?? 0) - origin;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pdf.setProperties({ title: '学习小结', subject: `学习批次 ${sessionId}` });
    const draw = async (top: number, height: number, y: number) => {
      signal.throwIfAborted();
      // Render one page region at a time to avoid the browser's tall-canvas limit.
      const canvas = await html2canvas(root, {
        scale: 2, backgroundColor: '#fff', logging: false, useCORS: true,
        x: 0, y: top, width: WIDTH_PX, height: Math.ceil(height),
        windowWidth: WIDTH_PX, windowHeight: HEIGHT_PX, scrollX: 0, scrollY: 0,
      });
      signal.throwIfAborted();
      pdf.addImage(canvas, 'PNG', MARGIN_MM, y, WIDTH_MM, canvas.height / canvas.width * WIDTH_MM, undefined, 'FAST');
      canvas.width = 0;
      canvas.height = 0;
    };
    let start = 0;
    let pages = 0;
    while (start < total) {
      if (pages++) pdf.addPage();
      const repeatHeader = headerHeight > 0 && headerHeight < HEIGHT_PX &&
        start >= headerTop + headerHeight - 1 && start < tableBottom - 1;
      const reserved = repeatHeader ? headerHeight : 0;
      const end = summaryPdfPageEnd(start, HEIGHT_PX - reserved, total, blocks);
      if (repeatHeader) await draw(headerTop, headerHeight, MARGIN_MM);
      await draw(start, end - start, MARGIN_MM + reserved / WIDTH_PX * WIDTH_MM);
      start = end;
    }
    for (let page = 1; page <= pages; page++) {
      pdf.setPage(page);
      pdf.setFontSize(8);
      pdf.setTextColor(110);
      pdf.text(`${page} / ${pages}`, 105, 291, { align: 'center' });
    }
    signal.throwIfAborted();
    const date = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(new Date(completedAt)).replace(/[ :]/g, '-');
    await pdf.save(`学习小结-${date}-${sessionId.slice(0, 8).replace(/[^\w-]/g, '')}.pdf`, { returnPromise: true });
  } finally {
    iframe.remove();
  }
}
