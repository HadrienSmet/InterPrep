import { useState } from "react";
import { PiCheck, PiPencil, PiTrash } from "react-icons/pi";
import { useTranslation } from "react-i18next";

import { Button, FormActions, IconButton, LanguageSelect } from "@/components";
import { useColorPanels } from "@/modules/colorPanel";

import { useWorkspaces } from "../../context";
import { Workspace } from "../../types";

import { WorkspaceLanguages } from "../languages";

import "./workspaceCard.scss";

const ACTION_ICON_SIZE = 16 as const;

type WorkspaceCardContentProps = {
	/** Edited copy of the workspace, only while it is being edited */
	readonly draft: Workspace | undefined;
	readonly setDraft: (update: (draft: Workspace) => Workspace) => void;
	readonly stopEditing: () => void;
	readonly toggleEdit: () => void;
	readonly workspace: Workspace;
};
export const WorkspaceCardContent = ({
	draft,
	setDraft,
	stopEditing,
	toggleEdit,
	workspace,
}: WorkspaceCardContentProps) => {
	const [isPending, setIsPending] = useState(false);

	const { colorPanels } = useColorPanels();
	const { t } = useTranslation();
	const {
		currentWorkspace,
		changeWorkspace,
		removeWorkspace,
		updateWorkspace,
		workspaces,
	} = useWorkspaces();

	// TODO: Loader here
	const remove = () => removeWorkspace(workspace.id);

	const onSubmit = async () => {
		if (!draft) return;

		setIsPending(true);
		try {
			// On failure the provider already told the user: the card stays in edit mode with the draft
			const isUpdated = await updateWorkspace({
				body: draft,
				id: workspace.id,
			});
			if (isUpdated) stopEditing();
		} finally {
			setIsPending(false);
		}
	};
	const handleNative = (lng: string) => setDraft(state => ({ ...state, nativeLanguage: lng }));
	const pushLanguage = (lng: string) => setDraft(state => (
		state.languages.includes(lng) ? state : { ...state, languages: [...state.languages, lng] }
	));
	const removeLanguage = (lng: string) => setDraft(state => ({
		...state,
		languages: state.languages.filter(language => language !== lng),
	}));

	const isCurrent = workspace.id === currentWorkspace?.id;
	const displayed = draft ?? workspace;
	const colorPanel = colorPanels.find(panel => panel.id === workspace.colorPanelId);

	return (
		<div className="workspace-card">
			<div className="workspace-data">
				{draft && (
					<LanguageSelect
						name="workspace-languages"
						onChange={pushLanguage}
						placeholder={t("inputs.languages.add")}
						// Always shows the placeholder: picking an option adds the language to the list
						value=""
					/>
				)}
				<WorkspaceLanguages
					languages={displayed.languages}
					nativeLanguage={displayed.nativeLanguage}
					{...(draft ? { handleNative, removeLanguage } : {})}
				/>
				<div className="workspace-stats">
					{workspace.colorPanelId && (
						<p>{t("colorPanel.used", { name: colorPanel?.name })}</p>
					)}
					<p>{t("workspaces.stats.preparation", { count: workspace._count.preparations })}</p>
					<p>{t("workspaces.stats.vocabulary", { count: workspace._count.vocabularyTerms })}</p>
				</div>
				{draft && (
					<FormActions>
						<Button
							isPending={isPending}
							label={t("actions.update")}
							onClick={onSubmit}
						/>
					</FormActions>
				)}
			</div>
			<div className="workspace-actions">
				<IconButton
					className="workspace-selector"
					disabled={isCurrent}
					isSelected={isCurrent}
					onClick={() => changeWorkspace(workspace.id)}
					title={t(`workspaces.selector.${isCurrent ? "selected" : "unselected"}`)}
					variant="floating"
				>
					<PiCheck size={ACTION_ICON_SIZE} />
				</IconButton>
				<IconButton
					isSelected={!!draft}
					onClick={toggleEdit}
					title={t("actions.edit")}
					variant="floating"
				>
					<PiPencil size={ACTION_ICON_SIZE} />
				</IconButton>
				<IconButton
					disabled={Object.keys(workspaces).length < 2}
					onClick={remove}
					title={t("actions.delete")}
					variant="floating"
				>
					<PiTrash size={ACTION_ICON_SIZE} />
				</IconButton>
			</div>
		</div>
	);
};
