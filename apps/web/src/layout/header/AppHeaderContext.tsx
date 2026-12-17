import { createContext, ReactNode, useContext } from "react";

import { getContextError } from "@/contexts/utils";

type AppHeaderContextType = {
	/** Page-specific content of the header (e.g. the preparation title and tabs) */
	readonly setViewNode: (node: ReactNode) => void;
	readonly viewNode?: ReactNode;
};
export const AppHeaderContext = createContext<AppHeaderContextType | null>(null);

export const useAppHeader = () => {
	const ctx = useContext(AppHeaderContext);

	if (!ctx) throw new Error(getContextError("useAppHeader", "AppHeaderProvider"));

	return (ctx);
};
