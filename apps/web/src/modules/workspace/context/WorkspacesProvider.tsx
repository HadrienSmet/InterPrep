import { PropsWithChildren, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useToast } from "@/contexts";

import { useAuth } from "@/modules/auth";
import { useLocaleNavigate } from "@/modules/router";
import {
    CIPHER_CONTEXTS,
    decryptFieldOrPlaceholder,
    encryptField,
    getLockedFieldValue,
    isUnreadableField,
    LOCAL_STORAGE,
    restoreUnreadableField,
    UNREADABLE_FIELD_KEYS,
} from "@/utils";

import { create, getAll, remove, update, UpdateParams } from "../services";
import { Workspace } from "../types";
import { fillTranslationsForAddedLanguages, getAddedLanguages } from "../utils";

import { CreateWorkspaceParams, WorkspacesContext } from "./WorkspacesContext";

/**
 * Names are bound to their workspace (AAD): the cache is keyed by workspace id AND envelope, so an envelope moved to
 * another workspace is decrypted (and fails) under that workspace's context instead of reusing the cached plaintext
 */
const getNameCacheKey = (workspaceId: string, name: string) => `${workspaceId}\n${name}`;

export const WorkspacesProvider = (props: PropsWithChildren) => {
    const [hasFetch, setHasFetch] = useState(false);
    /** Plaintext of each workspace name (workspace id + envelope → name), filled once the key is available */
    const [decryptedNames, setDecryptedNames] = useState<Record<string, string>>({});
    const [workspaceId, setWorkspaceId] = useState<string | undefined>(undefined);
    /** Workspaces as stored server-side: `name` is an encrypted envelope */
    const [workspaces, setWorkspaces] = useState<Record<string, Workspace>>({});

    /** Avoids a second request while the first one is pending (effects run twice under StrictMode) */
    const isFetchingRef = useRef(false);

    const { isAuthenticated, userKey } = useAuth();
    const navigate = useLocaleNavigate();
    const { t } = useTranslation();
    const { showToast } = useToast();

    const getDisplayName = (id: string, name: string) => (
        name === ""
            ? name
            : (decryptedNames[getNameCacheKey(id, name)] ?? getLockedFieldValue(name))
    );
    const toDisplayWorkspace = (workspace: Workspace): Workspace => ({ ...workspace, name: getDisplayName(workspace.id, workspace.name) });

    const addNewWorkspace = async (params: CreateWorkspaceParams) => {
        // Names are only ever written encrypted: nothing can be created while the session is locked
        if (!userKey) return;

        // Client id (plan ciphertext-binding §4.3): the name is bound to the row before it exists
        const id = crypto.randomUUID();
        const encryptedName = await encryptField(userKey, params.name, CIPHER_CONTEXTS.workspaceName(id));
        const response = await create({ ...params, id, name: encryptedName });

        if (response.success) {
            const workspace = {
				...response.data,
				_count: {
					preparations: 0,
					vocabularyTerms: 0,
				},
			};

            setDecryptedNames(state => ({ ...state, [getNameCacheKey(workspace.id, encryptedName)]: params.name }));
            setWorkspaceId(workspace.id);
            setWorkspaces(state => ({ ...state, [workspace.id]: workspace }));
            localStorage.setItem(LOCAL_STORAGE.workspace, workspace.id);

            return ({ ...workspace, name: params.name });
        }
    };
    const changeWorkspace = (id: string) => {
        setWorkspaceId(id);
        localStorage.setItem(LOCAL_STORAGE.workspace, id);
        navigate("/");
    };
    const removeWorkspace = async (id: string) => {
        try {
            const response = await remove({ id });

            if (!response.success) {
                console.error(`An error occured while deleting the workspace. [ERROR]: ${response.message}`);
                showToast({ message: t("workspaces.errors.remove") });
                return (false);
            }

            setWorkspaces(state => {
                const copy = { ...state };

                if (id in copy) {
                    delete copy[id];
                }

                return (copy);
            });

            return (true);
        } catch (error) {
            // Network error or server unreachable
            console.error("An error occured while deleting the workspace.\nError: ", error);
            showToast({ message: t("workspaces.errors.remove") });
            return (false);
        }
    };
    const updateWorkspace = async (params: UpdateParams) => {
        try {
            const isUpdated = await sendWorkspaceUpdate(params);
            if (!isUpdated) {
                showToast({ message: t("workspaces.errors.update") });
            }

            return (isUpdated);
        } catch (error) {
            // Network error or server unreachable
            console.error("An error occured while updating the workspace.\nError: ", error);
            showToast({ message: t("workspaces.errors.update") });
            return (false);
        }
    };
    /** Resolves to false when the update was refused (or the session is locked); throws on network errors */
    const sendWorkspaceUpdate = async ({ body: fullBody, id }: UpdateParams) => {
        if (!userKey) return (false);

        // Read-only counters are never sent (the API rejects unknown fields)
        const { _count, ...body } = fullBody;
        // S8: an unreadable name still showing the placeholder is sent back as received, never re-encrypted (a value
        // injected by the server would otherwise become a genuine envelope)
        const isNameUnreadable = body.name !== undefined && isUnreadableField(UNREADABLE_FIELD_KEYS.workspaceName(id), body.name);
        const plainName = isNameUnreadable ? undefined : body.name;
        const encryptedName = isNameUnreadable
            ? restoreUnreadableField(UNREADABLE_FIELD_KEYS.workspaceName(id), body.name!)
            : (plainName !== undefined ? await encryptField(userKey, plainName, CIPHER_CONTEXTS.workspaceName(id)) : undefined);
        const encryptedBody = encryptedName !== undefined ? { ...body, name: encryptedName } : body;
        const previous = workspaces[id];
        const response = await update({ body: encryptedBody, id });

        if (response.success) {
            // The API dropped the translations of removed languages; existing terms are translated into the added
            // ones in the background (they are encrypted, only the browser can do it)
            const addedLanguages = previous ? getAddedLanguages(previous, body) : [];
            if (addedLanguages.length > 0) {
                fillTranslationsForAddedLanguages({ addedLanguages, userKey, workspaceId: id })
                    .catch((error) => console.error("The vocabulary could not be translated into the new workspace languages.\nError: ", error));
            }

            if (encryptedName !== undefined && plainName !== undefined) {
                setDecryptedNames(state => ({ ...state, [getNameCacheKey(id, encryptedName)]: plainName }));
            }
            setWorkspaces(state => ({
                ...state,
                [id]: {
                    ...state[id],
                    ...encryptedBody,
                },
            }));
        } else {
            console.error(`An error occured while updating the workspace. [ERROR]: ${response.message}`);
        }

        return (response.success);
    };

    useEffect(() => {
        if (hasFetch || !isAuthenticated || isFetchingRef.current) {
            return;
        }

        const fetchWorkspaces = async () => {
            isFetchingRef.current = true;
            try {
                const response = await getAll();

                if (response.success) {
                    const { data } = response;

                    const record: Record<string, any> = {};
                    for (const workspace of data) {
                        record[workspace.id] = workspace;
                    }

                    setWorkspaces(record);
                }
            } catch (error) {
                console.error("An error occured while retrieving the workspaces.\nError: ", error);
            } finally {
                isFetchingRef.current = false;
                setHasFetch(true);
            }
        };

        fetchWorkspaces();
    }, [isAuthenticated, hasFetch]);

    // Decrypts the names once the key is available (after sign-in or unlock)
    useEffect(() => {
        if (!userKey) return;

        let isCancelled = false;
        const decryptNames = async () => {
            const names: Record<string, string> = {};
            for (const { id, name } of Object.values(workspaces)) {
                const cacheKey = getNameCacheKey(id, name);
                if (name === "" || cacheKey in decryptedNames) continue;

                // An undecryptable name (not a v2 envelope of this workspace) shows a placeholder, remembered so it is
                // never saved in its place (S8); the context is lazy so a non-UUID id gives the placeholder too
                const decrypted = await decryptFieldOrPlaceholder(
                    userKey,
                    name,
                    t("commons.unreadableItem"),
                    () => UNREADABLE_FIELD_KEYS.workspaceName(id),
                    () => CIPHER_CONTEXTS.workspaceName(id),
                );
                names[cacheKey] = decrypted.value;
            }

            if (!isCancelled && Object.keys(names).length > 0) {
                setDecryptedNames(state => ({ ...state, ...names }));
            }
        };

        decryptNames();

        return (() => {
            isCancelled = true;
        });
    }, [userKey, workspaces]);

    // Retrieves the value stored locaclly to set it as current workspace
    useEffect(() => {
        const storedItem = localStorage.getItem(LOCAL_STORAGE.workspace);

        if (!storedItem) {
            return;
        }

        setWorkspaceId(storedItem);
    }, []);
    useEffect(() => {
        const workspacesKeys = Object.keys(workspaces);
        if (workspacesKeys.length > 0 && !workspaceId) {
            setWorkspaceId(workspacesKeys[0]);
            localStorage.setItem(LOCAL_STORAGE.workspace, workspacesKeys[0]);
        }
    }, [workspaces]);
    /**
     * B24: readiness and the current workspace are derived in the same render from the fetched data, never set by
     * separate effects: `WorkspaceWrapper` could otherwise see "ready" before the default workspace was picked and send
     * the user to the workspace creator. The selected id wins when it exists, otherwise the first workspace is used
     * (no remembered id, or a stale one).
     */
    const isReady = hasFetch;
    const currentWorkspace = useMemo<Workspace | null>(() => {
        if (workspaceId !== undefined && workspaces[workspaceId] !== undefined) {
            return (workspaces[workspaceId]);
        }

        const [firstWorkspaceId] = Object.keys(workspaces);

        return (firstWorkspaceId !== undefined ? workspaces[firstWorkspaceId] : null);
    }, [workspaceId, workspaces]);

    // Consumers only see plaintext names; memoised so effects depending on these objects don't re-run every render
    const displayedWorkspaces = useMemo(() => {
        const record: Record<string, Workspace> = {};
        for (const [id, workspace] of Object.entries(workspaces)) {
            record[id] = toDisplayWorkspace(workspace);
        }

        return (record);
    }, [workspaces, decryptedNames]);
    const displayedCurrentWorkspace = useMemo(() => (
        currentWorkspace ? toDisplayWorkspace(currentWorkspace) : null
    ), [currentWorkspace, decryptedNames]);

	const value = {
		addNewWorkspace,
		changeWorkspace,
		currentWorkspace: displayedCurrentWorkspace,
		isReady,
		removeWorkspace,
		updateWorkspace,
		workspaces: displayedWorkspaces,
	};

    return (
        <WorkspacesContext.Provider value={value}>
            {props.children}
        </WorkspacesContext.Provider>
    );
};
