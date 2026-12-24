import { PropsWithChildren, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/contexts";

import { useAuth } from "@/modules/auth";
import { FILES } from "@/modules/files";
import { buildFoldersStructure, countFiles } from "@/modules/folders";
import { VOCABULARY } from "@/modules/vocabulary";
import { useWorkspaces } from "@/modules/workspace";
import { CIPHER_CONTEXTS, decryptFieldOrPlaceholder, decryptVocabularyTermsFromApiSafely, UNREADABLE_FIELD_KEYS } from "@/utils";

import { getAll, remove as removePreparation } from "../../services";
import { PreparationLiveState, PreparationOverview, SavedPreparation } from "../../types";
import { cleanupAbandonedSaves } from "../../utils";

import { PreparationsContext, PreparationsContextValue } from "./PreparationsContext";

export const PreparationsProvider = ({ children }: PropsWithChildren) => {
    const [hasFetchedOverview, setHasFetchedOverview] = useState(false);
    const [hasOverviewError, setHasOverviewError] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
	const [preparationsOverview, setPreparationsOverview] = useState<Record<string, PreparationOverview>>({});
	const [preparationsRecord, setPreparationsRecord] = useState<Record<string, SavedPreparation>>({});
    const [selectedPreparationId, setSelectedPreparation] = useState<string | undefined>(undefined);
    const [shouldFetch, setShouldFetch] = useState(false);
    /** Incremented each time a preparation record is loaded or added (not when a save patches it) */
    const [recordVersions, setRecordVersions] = useState<Record<string, number>>({});
    /** Edits made during the first save of a new preparation, applied when it is opened (B25) */
    const [liveStates, setLiveStates] = useState<Record<string, PreparationLiveState>>({});

    /** Preparations being downloaded: the load effect re-runs on every record change (and twice under StrictMode) */
    const loadingPreparationIdsRef = useRef(new Set<string>());

    const { userKey } = useAuth();
    const { currentWorkspace } = useWorkspaces();
    const { t } = useTranslation();
    const { showToast } = useToast();

    // Depends on the record itself (not only its size): after a save, `patchPreparation` replaces the snapshot and the
    // next diff must be made against it, otherwise already saved changes (e.g. new files) are sent again.
    const selectedPreparation = useMemo(() => {
        if (selectedPreparationId === undefined) return;

        return (preparationsRecord[selectedPreparationId]);
    }, [selectedPreparationId, preparationsRecord]);
    const selectedPreparationLoadKey = selectedPreparationId !== undefined && selectedPreparation
        ? `${selectedPreparationId}:${recordVersions[selectedPreparationId] ?? 0}`
        : undefined;
    const bumpRecordVersion = (id: string) => setRecordVersions(state => ({ ...state, [id]: (state[id] ?? 0) + 1 }));
    const selectedPreparationLiveState = selectedPreparationId !== undefined ? liveStates[selectedPreparationId] : undefined;

    const addPreparation = (prep: SavedPreparation, liveState?: PreparationLiveState) => {
		let count = 0;
		for (const folder of prep.folders) {
			count += countFiles(folder);
		}

		setPreparationsOverview(state => ({
			...state,
			[prep.id]: {
				createdAt: prep.createdAt,
				id: prep.id,
				title: prep.title,
				updatedAt: prep.updatedAt,
				_count: {
					pdfFiles: count,
					vocabularyTerms: prep.vocabulary.length,
				},
			},
		}));
		setPreparationsRecord(state => ({
			...state,
			[prep.id]: prep,
		}));
		setLiveStates(state => {
			const { [prep.id]: _previous, ...others } = state;

			return (liveState ? { ...others, [prep.id]: liveState } : others);
		});
		bumpRecordVersion(prep.id);
	};
    const patchPreparation = (id: string, prep: SavedPreparation) => {
        setPreparationsRecord(prev => ({
            ...prev,
            [id]: prep,
        }));
        // The snapshot is newer than a carried-over live state: never start from the latter again
        setLiveStates(state => {
            const { [id]: _carried, ...others } = state;

            return (others);
        });
    };

    // A carried-over live state (B25) is only for the editor opened right after the first save: selecting another
    // preparation (or none) drops it, so reopening later starts from the saved snapshot
    useEffect(() => {
        setLiveStates(state => {
            const otherIds = Object.keys(state).filter(id => id !== selectedPreparationId);
            if (otherIds.length === 0) return (state);

            return (Object.fromEntries(Object.entries(state).filter(([id]) => id === selectedPreparationId)));
        });
    }, [selectedPreparationId]);

	useEffect(() => {
		const fetchSelectedPreparation = async () => {
			if (!currentWorkspace || !selectedPreparationId || !userKey) return;

			setIsLoading(true);
			const current = preparationsOverview[selectedPreparationId];
			const preparationRecord: SavedPreparation = {
				...current,
				folders: [],
				foldersActions: {},
				vocabulary: [],
			};
	
			const unreadablePlaceholder = t("commons.unreadableItem");
			const { foldersActions, foldersStructures } = await buildFoldersStructure(selectedPreparationId, userKey, unreadablePlaceholder);
			preparationRecord.folders.push(...foldersStructures);
			//@ts-expect-error
			preparationRecord.foldersActions = {
				...preparationRecord.foldersActions,
				...foldersActions,
			};
	
			const vocabularyResponse = await VOCABULARY.getAllFromPreparation(currentWorkspace.id, selectedPreparationId);
			if (!vocabularyResponse.success) throw new Error(vocabularyResponse.message);
	
			// One undecryptable value shows a placeholder instead of failing the whole preparation (A11)
			const decryptedVocabulary = await decryptVocabularyTermsFromApiSafely(userKey, vocabularyResponse.data, unreadablePlaceholder);
			preparationRecord.vocabulary.push(...decryptedVocabulary);
			setPreparationsRecord(state => ({
				...state,
				[preparationRecord.id]: preparationRecord,
			}));
			// Loaded from the server: nothing to carry over anymore
			setLiveStates(state => {
				const { [preparationRecord.id]: _carried, ...others } = state;

				return (others);
			});
			bumpRecordVersion(preparationRecord.id);
			setIsLoading(false);
		};
		if (
			selectedPreparationId &&
			!(selectedPreparationId in preparationsRecord) &&
			!loadingPreparationIdsRef.current.has(selectedPreparationId)
		) {
			const loadingId = selectedPreparationId;
			loadingPreparationIdsRef.current.add(loadingId);
			fetchSelectedPreparation()
				.catch((error) => {
					// Network error, server unreachable or refused vocabulary request
					console.error("An error occured while retrieving the preparation.\nError: ", error);
					showToast({ message: t("preparations.errors.open") });
					setIsLoading(false);
				})
				.finally(() => loadingPreparationIdsRef.current.delete(loadingId));
		}
	}, [preparationsRecord, selectedPreparationId]);
    useEffect(() => {
        // The page shows an error with a retry (setShouldFetch(true) again) instead of an endless loader
        const failOverview = () => {
            showToast({ message: t("preparations.errors.load") });
            setHasOverviewError(true);
            setIsLoading(false);
            setShouldFetch(false);
        };
        const fetchPreparations = async () => {
            if (!currentWorkspace || !userKey) return;

            setHasOverviewError(false);
            setIsLoading(true);
            const { id: workspaceId } = currentWorkspace;

            // Partial preparations / files left by saves the user abandoned are deleted first (B22)
            await cleanupAbandonedSaves({
                services: { deleteFile: FILES.deleteApi, deletePreparation: removePreparation },
            }).catch((error) => console.error("Abandoned saves could not be cleaned up.\nError: ", error));

            const preparationsResponse = await getAll(workspaceId);
            if (!preparationsResponse.success) {
                console.error(`An error occured while retrieving preparations. [ERROR]: ${preparationsResponse.message}`);
                failOverview();
                return;
            }

			const preparationsRec: Record<string, PreparationOverview> = {};
			for (const prep of preparationsResponse.data) {
				// Titles are bound to their preparation; an undecryptable title (not a v2 envelope of this row) shows a
				// placeholder instead of failing the whole list (A11), remembered so it is never saved in its place (S8).
				// Lazy context: a non-UUID id gives the placeholder too
				const title = await decryptFieldOrPlaceholder(
					userKey,
					prep.title,
					t("commons.unreadableItem"),
					() => UNREADABLE_FIELD_KEYS.preparationTitle(prep.id),
					() => CIPHER_CONTEXTS.preparationTitle(prep.id),
				);
				preparationsRec[prep.id] = { ...prep, title: title.value };
			}
			setPreparationsOverview(preparationsRec);
            setHasFetchedOverview(true);
            setIsLoading(false);
        };

        if (shouldFetch) {
            fetchPreparations().catch((error) => {
                // Network error or server unreachable
                console.error("An error occured while retrieving preparations.\nError: ", error);
                failOverview();
            });
        }
    }, [shouldFetch]);

    const value: PreparationsContextValue = {
        addPreparation,
        hasFetchedOverview,
        hasOverviewError,
        isLoading,
        patchPreparation,
		preparationsOverview,
		preparationsRecord,
        selectedPreparation,
        selectedPreparationLiveState,
        selectedPreparationLoadKey,
        setSelectedPreparation,
        setShouldFetch,
    };

    return (
        <PreparationsContext.Provider value={value}>
            {children}
        </PreparationsContext.Provider>
    );
};
