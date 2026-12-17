import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PiFolderFill } from "react-icons/pi";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { InputStyleLess, TabsBar, TabsPanels, useTabs } from "@/components/ui";
import { useAppHeader } from "@/layout/header";
import { FOLDERS_TYPES, FoldersDisplayer, FolderDropzone, useFoldersManager } from "@/modules/folders";
import { VocabularyTable } from "@/modules/vocabulary";
import { URL_PARAMETERS } from "@/utils";

import { usePreparation } from "../../contexts";
import { PreparationWrapper } from "../../wrappers";

import "./preparationLayout.scss";

type PreparationLayoutProps = {
	readonly editable?: boolean;
	readonly isNew?: boolean;
};
const PreparationLayoutContent = () => {
	const [initialTabIndex, setInitialTabIndex] = useState(0);

	const tabsViewRef = useRef<HTMLDivElement>(null);

	const { setViewNode } = useAppHeader();
	const { isEditable } = useFoldersManager();
	const { preparation, setTitle } = usePreparation();
	const [searchParams, setSearchParams] = useSearchParams();
	const { t } = useTranslation();

	const views = useMemo(() => [
		{
			content: (
				<div className="preparation-folders">
					<FoldersDisplayer type={FOLDERS_TYPES.UNEDITABLE} />
				</div>
			),
			title: t("folders.label"),
		},
		{
			content: (
				<div className="preparation-vocabulary">
					<VocabularyTable isEditable={isEditable} />
				</div>
			),
			title: t("vocabulary.label"),
		},
	], [isEditable, t]);
	const viewTitles = useMemo(() => ["folders", "vocabulary"], []);

	const onTabsChange = useCallback((index: number) => {
		const nextView = viewTitles[index];
		if (!nextView) return;

		setSearchParams((prev) => {
			if (prev.get(URL_PARAMETERS.view) === nextView) {
				return (prev);
			}

			const next = new URLSearchParams(prev);
			next.set(URL_PARAMETERS.view, nextView);
			next.delete(URL_PARAMETERS.term);

			return (next);
		});
	}, [setSearchParams, viewTitles]);

	const tabs = useTabs({
		initialIndex: initialTabIndex,
		onChange: onTabsChange,
		views,
	});

	const headerNode = useMemo(() => (
		<div className="view-navigation">
			<div className="divider" />
			<div className="header-preparation-data">
				<PiFolderFill />
				<InputStyleLess
					aria-label={t("preparations.titleLabel")}
					onChange={e => setTitle(e.target.value)}
					placeholder={t("preparations.untitled")}
					value={preparation.title}
				/>
			</div>
			<div className="divider" />
			<TabsBar items={tabs.items} />
		</div>
	), [preparation.title, tabs.items]);

	useEffect(() => {
		const path = searchParams.get(URL_PARAMETERS.view);
		if (!path) return;

		setInitialTabIndex(Math.max(viewTitles.findIndex((elem) => elem === path), 0));
	}, [searchParams, viewTitles]);
	useEffect(() => {
		setViewNode(headerNode);
		
		return () => setViewNode(null);
	}, [setViewNode, headerNode]);

	return (
		<div
			className="preparation-tabs-view"
			ref={tabsViewRef}
		>
			<TabsPanels
				activeIndex={tabs.tabIndex}
				ids={tabs.ids}
				views={tabs.views}
			/>
		</div>
	);
};

export const PreparationLayout = ({ isNew = false, ...props }: PreparationLayoutProps) => (
	<PreparationWrapper
		editable={props.editable}
		isNew={isNew}
	>
		<FolderDropzone>
			<PreparationLayoutContent />
		</FolderDropzone>
	</PreparationWrapper>
);
