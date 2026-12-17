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
						// Remounted on change: the select is uncontrolled
						key={currentWorkspace.id}
						defaultValue={currentWorkspace.id}
						name="workspace-select"
						options={workspacesList.map(workspace => ({
							label: workspace.name,
							value: workspace.id,
						}))}
						onChange={(e) => changeWorkspace(e.target.value)}
					/>
				)
				: (<p className="input">{currentWorkspace.name}</p>)
			}
		</div>
	);
};
