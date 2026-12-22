import { Logo } from "@/components";
import { WorkspaceSwitcher } from "@/modules/workspace";

import { useAppHeader } from "./AppHeaderContext";
import "./header.scss";

export const AppHeader = () => {
	const { viewNode } = useAppHeader();

	return (
		<header className="app-header">
			<Logo />
			<div className="app-header__data">
				<WorkspaceSwitcher />
				{viewNode}
			</div>
		</header>
	);
};
