export const PDF_TYPE = { type: "application/pdf" } as const;
export const PDF_WIDTH = 597 as const;
/** Width at which a large pdf page is rendered: `PDF_WIDTH` minus the two 1px borders of `.pdf-document` (≈ A4) */
export const PDF_PAGE_WIDTH = 595 as const;
/**
 * Pages up to this width (in pdf points: A4, US Letter, Legal…) are rendered at their own size, as they always were, so
 * the annotations stored in screen pixels stay in place. Wider pages (A3, landscape, plans) are scaled to `PDF_PAGE_WIDTH`.
 */
export const MAX_UNSCALED_PAGE_WIDTH = 650 as const;

/** Width (in screen pixels) at which a page of `pageWidth` pdf points is rendered, and its annotations are drawn (B30) */
export const getPageRenderWidth = (pageWidth: number): number => (
    pageWidth <= MAX_UNSCALED_PAGE_WIDTH ? pageWidth : PDF_PAGE_WIDTH
);
