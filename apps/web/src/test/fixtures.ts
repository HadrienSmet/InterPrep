import { ActionColor, ColorKind, FileAction, Note, PdfMetadata, SavedVocabularyTerm } from "@repo/types";

/** Small factories for domain objects: each returns a valid default that a test overrides only where it matters. */

export const INLINE_YELLOW: ActionColor = { kind: ColorKind.INLINE, value: { r: 1, g: 0.9, b: 0 } };

export const makeVocabularyTerm = (overrides: Partial<SavedVocabularyTerm> = {}): SavedVocabularyTerm => ({
    color: INLINE_YELLOW,
    id: "term-1",
    occurrence: {
        filePath: "/Root/speech.pdf",
        language: "en",
        pageIndex: 0,
        pdfFileId: "file-1",
        text: "climate change",
    },
    translations: { fr: "changement climatique" },
    ...overrides,
});

export const makeNote = (overrides: Partial<Note> = {}): Note => ({
    color: INLINE_YELLOW,
    id: "note-1",
    note: "Check the figures",
    occurrence: { filePath: "/Root/speech.pdf", text: "42%" },
    y: 120,
    ...overrides,
});

export const makePdfMetadata = (name: string, overrides: Partial<PdfMetadata> = {}): PdfMetadata => ({
    file: new File(["%PDF"], name, { type: "application/pdf" }),
    id: `id-${name}`,
    name,
    ...overrides,
});

export const makeFileAction = (overrides: Partial<FileAction> = {}): FileAction => ({
    elements: [],
    ...overrides,
});
