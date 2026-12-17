import { APP_NAME } from "@/constants";
import { WorkspaceSwitcher } from "@/modules/workspace";

import { useAppHeader } from "./AppHeaderContext";
import "./header.scss";

export const AppHeader = () => {
	const { viewNode } = useAppHeader();

	return (
		<header className="app-header">
			<div className="app-header__data">
				<WorkspaceSwitcher />
				{viewNode}
			</div>
			<p>{APP_NAME}</p>
		</header>
	);
};
