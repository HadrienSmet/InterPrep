import { ActionColor } from "../../colors";
import { SerializableRect } from "../../serializable";

export type ActionElementBase = {
    readonly color: ActionColor;
	/** Never read: serialized as `{}` in the saved actions. Absent when the file content was loaded on demand */
	// @ts-expect-error
    readonly file?: File;
    readonly pageDimensions: SerializableRect;
    readonly pageIndex: number;
};
