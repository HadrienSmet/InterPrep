import { PiPencil, PiTrash } from "react-icons/pi";
import { useTranslation } from "react-i18next";

import { IconButton } from "@/components";
import { rgbToRgba, stringToRgbColor } from "@/utils";

import { useColorPanel } from "../../contexts";
import { ColorPanelType } from "../../types";

import "./colorPanelCard.scss";

const ACTION_ICON_SIZE = 16 as const;

type ColorPanelCardProps = {
    readonly colorPanel: ColorPanelType;
	readonly panelToUpdate: ColorPanelType | undefined;
	readonly setPanelToUpdate: (id: ColorPanelType | undefined) => void; 
};
export const ColorPanelCard = ({ colorPanel, panelToUpdate, setPanelToUpdate }: ColorPanelCardProps) => {
    const { deletePanel } = useColorPanel();
    const { t } = useTranslation();

    // TODO BACK-END: Should trigger an update in the server for: folders, notes and vocabulary
    const handleDelete = () => deletePanel(colorPanel.id);
	const toggleEdit = () => {
		if (panelToUpdate?.id === colorPanel.id) {
			setPanelToUpdate(undefined);
			return;
		}

		setPanelToUpdate(colorPanel);
	};

	return (
		<div className="color-panel-card">
			<div className="color-panel-card__body">
				<p>{colorPanel.name}</p>
				<div className="color-badges">
					{colorPanel.colors.map(colorSwatch => (
						<div 
							className="color-badge" 
							key={colorSwatch.id}
							style={{ 
								backgroundColor: rgbToRgba(stringToRgbColor(colorSwatch.value), 0.2), 
								color: rgbToRgba(stringToRgbColor(colorSwatch.value), 0.65), 
							}}
						>
							<span>{colorSwatch.name}</span>
						</div>
					))}
				</div>
			</div>
			<div className="buttons-column">
				<IconButton
					isSelected={panelToUpdate?.id === colorPanel.id}
					onClick={toggleEdit}
					title={t("actions.edit")}
					variant="floating"
				>
					<PiPencil size={ACTION_ICON_SIZE} />
				</IconButton>
				<IconButton
					onClick={handleDelete}
					title={t("actions.delete")}
					variant="floating"
				>
					<PiTrash size={ACTION_ICON_SIZE} />
				</IconButton>
			</div>
		</div>
	);
};
