import { ChangeEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, FormActions, Input, LanguageSelect, Select } from "@/components";
import { useToast } from "@/contexts";
import { useColorPanels } from "@/modules/colorPanel";

import { useWorkspaces } from "../../context";
import { EMPTY_WORKSPACE } from "../../utils";

import { WorkspaceLanguages } from "../languages";

import "./workspaceForm.scss";

export const WorkspaceForm = () => {
	const [isPending, setIsPending] = useState(false);
	const [workspace, setWorkspace] = useState(EMPTY_WORKSPACE);

	const { colorPanels } = useColorPanels();
	const { t } = useTranslation();
	const { addNewWorkspace } = useWorkspaces();
	const { showToast } = useToast();

	const handleColorPanelId = (colorPanelId: string) => setWorkspace(state => ({
		...state,
		colorPanelId,
	}));
	const handleNative = (lng: string) => setWorkspace(state => ({
		...state,
		nativeLanguage: lng,
	}));
	const handleTitle = (e: ChangeEvent<HTMLInputElement>) => setWorkspace(state => ({
		...state,
		name: e.target.value,
	}));
	const onSubmit = async () => {
		setIsPending(true);
		try {
			// undefined: the server refused it (or the session is locked)
			const created = await addNewWorkspace(workspace);
			if (!created) {
				showToast({ message: t("workspaces.create.errors.failed") });
			}
		} catch {
			// Network error or server unreachable
			showToast({ message: t("workspaces.create.errors.failed") });
		} finally {
			setIsPending(false);
		}
	};
	const pushLanguage = (lng: string) => setWorkspace(state => (
		state.languages.includes(lng) ? state : { ...state, languages: [...state.languages, lng] }
	));
	const removeLanguage = (lng: string) => setWorkspace(state => ({
		...state,
		languages: state.languages.filter(language => language !== lng),
	}));

	const languagesListProps = useMemo(() => ({
		handleNative,
		removeLanguage,
	}), []);

	return (
		<div className="workspace-form__section">
			<div className="workspace-form">
				<div className="workspace-form__header">
					<h2>{t("workspaces.create.title")}</h2>
					<p>{t("workspaces.create.subtitle")}</p>
				</div>

				<div className="workspace-form__content">
					<div className="workspace-form__input">
						<label htmlFor="workspace-title">{t("workspaces.create.inputs.title.label")}</label>
						<Input
							id="workspace-title"
							onChange={handleTitle}
							placeholder={t("workspaces.create.inputs.title.placeholder")}
							value={workspace.name}
						/>
					</div>

					<div className="workspace-form__input">
						<label htmlFor="workspace-languages">{t("workspaces.create.inputs.languages.label")}</label>
						<LanguageSelect
							id="workspace-languages"
							name="workspace-languages"
							onChange={pushLanguage}
							placeholder={t("inputs.languages.add")}
							// Always shows the placeholder: picking an option adds the language to the list
							value=""
						/>
						{workspace.languages.length > 0
							? <WorkspaceLanguages {...workspace} {...languagesListProps} />
							: (
								// Invisible chip: keeps the height of the list so the form doesn't move when the first language is added
								<div aria-hidden className="workspace-languages workspace-languages--placeholder">
									<div><p>&nbsp;</p></div>
								</div>
							)
						}
					</div>

					{colorPanels.length > 0 && (
						<div className="workspace-form__input">
							<label htmlFor="workspace_color-panels">
								{t("workspaces.create.inputs.colorPanels.label")}
							</label>
							<Select 
								id="workspace_color-panels"
								name="workspace_color-panels"
								onChange={handleColorPanelId} 
								options={colorPanels.map(elem => ({ label: elem.name, value: elem.id }))} 
							/>
						</div>
					)}

					<FormActions>
						<Button
							isPending={isPending}
							label={t("workspaces.new")}
							onClick={onSubmit}
						/>
					</FormActions>
				</div>
			</div>
		</div>
	);
};
