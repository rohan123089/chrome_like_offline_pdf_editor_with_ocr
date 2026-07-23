/** Browser/Node shim: map npm-style pdf-lib imports to the global UMD/build. */
const lib = globalThis.PDFLib;
if (!lib) {
  throw new Error("PDFLib global is missing. Load libs/pdf-lib.min.js before pdf-encrypt.");
}

export const PDFDocument = lib.PDFDocument;
export const PDFName = lib.PDFName;
export const PDFHexString = lib.PDFHexString;
export const PDFString = lib.PDFString;
export const PDFDict = lib.PDFDict;
export const PDFArray = lib.PDFArray;
export const PDFRawStream = lib.PDFRawStream;
export const PDFNumber = lib.PDFNumber;
