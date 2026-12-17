import { PiCheck } from "react-icons/pi";

import { InputStyleLess } from "@/components";

import { Workspace } from "../../types";

import { WorkspaceCardContent } from "./WorkspaceCard";

type WorkspaceCardParams = {
	readonly draft: Workspace | undefined;
	readonly isCurrent: boolean;
	readonly setDraft: (draft: Workspace | undefined) => void;
	readonly workspace: Workspace;
};
/**
 * Accordion item (title + content) of a workspace. A plain function, not a component: it is called once per
 * workspace, so it must not use hooks (their number would change with the number of workspaces). The edited copy of
 * the workspace lives in `WorkspacesList`; outside edition the card shows the workspace as provided (decrypted name).
 */
export const getWorkspaceCardItem = ({ draft, isCurrent, setDraft, workspace }: WorkspaceCardParams) => {
	const toggleEdit = () => setDraft(draft ? undefined : { ...workspace });
	const updateDraft = (update: (state: Workspace) => Workspace) => {
		if (draft) setDraft(update(draft));
	};

	return ({
		content: (
			<WorkspaceCardContent
				key={workspace.id}
				draft={draft}
				setDraft={updateDraft}
				stopEditing={() => setDraft(undefined)}
				toggleEdit={toggleEdit}
				workspace={workspace}
			/>
		),
		title: draft
			? (
				<InputStyleLess
					onChange={(e) => setDraft({ ...draft, name: e.target.value })}
					onClick={(e) => e.stopPropagation()}
					value={draft.name}
				/>
			)
			: (<p>{workspace.name} {isCurrent && <PiCheck />}</p>)
	});
};
