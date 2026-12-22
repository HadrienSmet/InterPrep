import { Loader } from "@/components";

import "./pdfLoader.scss";

type PdfEditorLoaderProps = {
    /** Shown instead of the spinner when the pdf can't be displayed */
    readonly errorMessage?: string;
};
export const PdfEditorLoader = ({ errorMessage }: PdfEditorLoaderProps) => (
    <div className="pdf-loader-container">
        {errorMessage
            ? (<p className="pdf-loader-container__error" role="alert">{errorMessage}</p>)
            : (<Loader />)
        }
    </div>
);
