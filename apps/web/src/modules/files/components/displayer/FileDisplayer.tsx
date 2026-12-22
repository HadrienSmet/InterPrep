import { Trans, useTranslation } from "react-i18next";

import { Loader } from "@/components";
import { useFoldersManager } from "@/modules/folders";
import { PdfEditor } from "@/modules/pdf";

import { SUPPORTED_TYPES } from "../icon";

import "./fileDisplayer.scss";

const FileToRender = () => {
    const { t } = useTranslation();

    const { selectedFile } = useFoldersManager();

    if (!selectedFile.fileInStructure) {
        return (<Loader />);
    }

    const { file } = selectedFile.fileInStructure;
    // A saved file has no content until it is opened: the server only stores pdfs
    const type = file?.type ?? SUPPORTED_TYPES.PDF;

    if (type.startsWith(SUPPORTED_TYPES.PDF)) {
        return (<PdfEditor />);
    }
    if (type.startsWith(SUPPORTED_TYPES.WORD)) {
        return (<p>{t("files.unsupported", { type: "Word" })}</p>);
    }
    if (file && type.startsWith(SUPPORTED_TYPES.TEXT)) {
        const content = file.text();

        return (<p>{content}</p>);
    }

    // TODO: Have to improve the way to display the not supported files
    return (
        <pre className="unsupported-file">
            ⚠️ {t("inputs.folders.unsupported")}{Object.values(SUPPORTED_TYPES).join(", ")}
        </pre>
    );
};

const FILE_DISPLAYER_MIN_WIDTH = 620 as const;
export const FileDisplayer = () => {
    const { foldersStructure, selectedFile } = useFoldersManager();
    const { t } = useTranslation();

    return (
        <div
            className="file-displayer"
            style={{ minWidth: FILE_DISPLAYER_MIN_WIDTH }}
        >
            {selectedFile.path !== ""
                ? (<FileToRender />)
                : (foldersStructure.length === 0
                    ? (
                        <div className="unselected-file">
                            <Trans i18nKey="inputs.folders.empty" components={{ default: <p /> }} />
                        </div>
                    )
                    : (
                        <div className="unselected-file">
                            <p>{t("inputs.folders.unselected")}</p>
                        </div>
                    )
                )
            }
        </div>
    );
};
