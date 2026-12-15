import { AiOutlineFile, AiOutlineFilePdf, AiOutlineFileWord } from "react-icons/ai";
import { IconType } from "react-icons";

export enum SUPPORTED_TYPES {
    PDF = "application/pdf",
    TEXT = "text/",
    WORD = "application/msword",
}
const FILE_ICON_SIZE = 16 as const;
/** Icon per MIME type (a File's type is any string: unknown types get the generic icon) */
const FILE_ICONS: Partial<Record<string, IconType>> = {
    [SUPPORTED_TYPES.PDF]: AiOutlineFilePdf,
    [SUPPORTED_TYPES.WORD]: AiOutlineFileWord,
};
export const FileIcon = ({ node }: { node: File }) => {
    const Icon = FILE_ICONS[node.type] ?? AiOutlineFile;

    return (<Icon size={FILE_ICON_SIZE} />);
};
