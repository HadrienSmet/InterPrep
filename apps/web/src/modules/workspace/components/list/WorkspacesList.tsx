import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Accordion } from "@/components";

import { useWorkspaces } from "../../context";
import { Workspace } from "../../types";

import { getWorkspaceCardItem } from "../card";

import "./workspacesList.scss";

export const WorkspacesList = () => {
	/** Copy of the workspace being edited (one at a time) */
	const [draft, setDraft] = useState<Workspace | undefined>(undefined);

	const { t } = useTranslation();
	const { currentWorkspace, workspaces } = useWorkspaces();

	const items = Object.values(workspaces).map(workspace => getWorkspaceCardItem({
		draft: draft?.id === workspace.id ? draft : undefined,
		isCurrent: workspace.id === currentWorkspace?.id,
		setDraft,
		workspace,
	}));

	return (
		<div className="workspaces-list">
			<h2>{t("workspaces.list")}</h2>
			<Accordion items={items} />
        </div>
	);
};
