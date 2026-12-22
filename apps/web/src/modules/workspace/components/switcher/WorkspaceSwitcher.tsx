import { PiDesk } from "react-icons/pi";

import { Select } from "@/components";

import { useWorkspaces } from "../../context";

/** Current workspace in the app header; a select when the user has several workspaces */
export const WorkspaceSwitcher = () => {
	const { changeWorkspace, currentWorkspace, workspaces } = useWorkspaces();

	if (!currentWorkspace) return (null);

	const workspacesList = Object.values(workspaces);

	return (
		<div className="header-workspace">
			<PiDesk size={24} />

			{workspacesList.length > 1
				? (
					<Select
						className="header-workspace__select"
						name="workspace-select"
						options={workspacesList.map(workspace => ({
							label: workspace.name,
							value: workspace.id,
						}))}
						onChange={changeWorkspace}
						value={currentWorkspace.id}
						variant="ghost"
					/>
				)
				: (<p className="header-workspace__name">{currentWorkspace.name}</p>)
			}
		</div>
	);
};
