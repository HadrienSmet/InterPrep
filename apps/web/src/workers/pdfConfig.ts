import { pdfjs } from "react-pdf";
import { PDFDocument } from "pdf-lib";
// Same pdfjs-dist as react-pdf (pinned to its exact version in package.json): the worker always matches the API
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

export { PDFDocument };
