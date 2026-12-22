import { AiOutlineFile, AiOutlineFilePdf, AiOutlineFileWord } from "react-icons/ai";
import { IconType } from "react-icons";

import { SUPPORTED_TYPES } from "./supportedTypes";

const FILE_ICON_SIZE = 16 as const;
/** Icon per MIME type (a File's type is any string: unknown types get the generic icon) */
const FILE_ICONS: Partial<Record<string, IconType>> = {
    [SUPPORTED_TYPES.PDF]: AiOutlineFilePdf,
    [SUPPORTED_TYPES.WORD]: AiOutlineFileWord,
};
/** `node` is absent for a saved file whose content is not loaded yet: the server only stores pdfs */
export const FileIcon = ({ node }: { node?: File }) => {
    const Icon = FILE_ICONS[node?.type ?? SUPPORTED_TYPES.PDF] ?? AiOutlineFile;

    return (<Icon size={FILE_ICON_SIZE} />);
};
