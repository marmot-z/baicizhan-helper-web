import { describe, expect, it } from 'vitest';
import { summaryPdfPageEnd } from './learningSummaryPdf';

describe('learning summary PDF pagination', () => {
  it('moves a table row or correction to the next page instead of cutting it', () => {
    expect(summaryPdfPageEnd(0, 1000, 2000, [{ top: 900, bottom: 1100 }])).toBe(900);
    expect(summaryPdfPageEnd(900, 1000, 2000, [{ top: 900, bottom: 1100 }])).toBe(1900);
  });

  it('keeps a heading with its following content when protection ranges overlap', () => {
    expect(summaryPdfPageEnd(0, 1000, 2000, [
      { top: 950, bottom: 1100 }, { top: 910, bottom: 970 }, { top: 880, bottom: 930 },
    ])).toBe(880);
  });

  it('preserves fractional boundaries between contiguous table rows', () => {
    expect(summaryPdfPageEnd(0, 1000, 2000, [
      { top: 100, bottom: 900.640625 }, { top: 900.640625, bottom: 1100.640625 },
    ])).toBe(900.640625);
  });

  it('splits oversized sections at text-line boundaries and always makes progress', () => {
    const blocks = [{ top: 0, bottom: 2500 }, { top: 990, bottom: 1010 }];
    expect(summaryPdfPageEnd(0, 1000, 2500, blocks)).toBe(990);
    expect(summaryPdfPageEnd(990, 1000, 2500, blocks)).toBe(1990);
    expect(summaryPdfPageEnd(1990, 1000, 2500, blocks)).toBe(2500);
  });

  it('reserves room for repeated table headers and avoids adding a blank final page', () => {
    expect(summaryPdfPageEnd(1000, 950, 2300, [{ top: 1900, bottom: 2000 }])).toBe(1900);
    expect(summaryPdfPageEnd(1900, 950, 2300, [])).toBe(2300);
    expect(summaryPdfPageEnd(0, 1000, 1000, [])).toBe(1000);
  });
});
