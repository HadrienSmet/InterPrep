import { PropsWithChildren, ReactNode, useState } from "react";

import { AppHeaderContext } from "./AppHeaderContext";

export const AppHeaderProvider = ({ children }: PropsWithChildren) => {
	const [viewNode, setViewNode] = useState<ReactNode>(undefined);

	const value = {
		setViewNode,
		viewNode,
	};

	return (
		<AppHeaderContext.Provider value={value}>
			{children}
		</AppHeaderContext.Provider>
	);
};
