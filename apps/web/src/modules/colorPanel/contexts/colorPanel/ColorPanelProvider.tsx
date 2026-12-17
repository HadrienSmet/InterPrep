import { PropsWithChildren, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { LOCAL_STORAGE } from "@/utils";

import { useAuth } from "@/modules/auth";

import { create, getOne, patch, remove } from "../../service";
import { ColorPanelInCreation, ColorPanelType } from "../../types";
import { decryptColorPanelNames, encryptColorPanelNames, getLockedColorPanel } from "../../utils";

import { ColorPanelContext } from "./ColorPanelContext";

/**
 * Panel and swatch names are encrypted (S7): the panel is kept as the API returns it and exposed decrypted once the
 * key is available (envelopes hidden while the session is locked).
 */
export const ColorPanelProvider = (props: PropsWithChildren) => {
    const [storedPanel, setStoredPanel] = useState<ColorPanelType | null>(null);
    const [colorPanel, setColorPanel] = useState<ColorPanelType | null>(null);
    const [hasFetched, setHasFetched] = useState(false);
    const [isLoading, setIsLoading] = useState(false);

    // Loads the stored panel once, even when StrictMode mounts effects twice.
    const hasStartedFetchRef = useRef(false);

    const { userKey } = useAuth();
    const { t } = useTranslation();

    useEffect(() => {
        if (hasStartedFetchRef.current) return;
        hasStartedFetchRef.current = true;

        const storedItem = localStorage.getItem(LOCAL_STORAGE.coloPanel);

        if (!storedItem) {
            setHasFetched(true);
            return;
        }

        const fetchColorPanel = async (id: string) => {
            const response = await getOne(id);

            if (response.success) {
                setStoredPanel(response.data);
            }

            setHasFetched(true);
        };

        fetchColorPanel(storedItem);
    }, []);
    useEffect(() => {
        // Without the key (locked / signed out) decrypted names must not stay visible; after an update the previous
        // decrypted names stay displayed until the new ones are ready
        if (!storedPanel || !userKey) {
            setColorPanel(null);
            return;
        }

        let isCancelled = false;
        decryptColorPanelNames(userKey, storedPanel, t("commons.unreadableItem")).then((decrypted) => {
            if (!isCancelled) setColorPanel(decrypted);
        });

        return (() => {
            isCancelled = true;
        });
    }, [storedPanel, userKey]);

    const createPanel = async (params: ColorPanelInCreation & { readonly workspaceId?: string }) => {
        if (!userKey) {
            console.error("A color panel can't be created without the encryption key (locked session).");
            return;
        }

        setIsLoading(true);
        const response = await create(await encryptColorPanelNames(userKey, {
            ...params,
            name: params.name ?? "default",
        }));

        if (!response.success) {
            console.error("An error occured during color panel creation. Error: ", response.message);
            setIsLoading(false);
            return;
        }

        const { data } = response;

        localStorage.setItem(LOCAL_STORAGE.coloPanel, data.id);

        setStoredPanel(data);
        setIsLoading(false);
    };
    const deletePanel = async (id: string) => {
        setIsLoading(true);
        const response = await remove(id);

        if (response.success) {
            setStoredPanel(null);
            localStorage.removeItem(LOCAL_STORAGE.coloPanel);
        }

        setIsLoading(false);
    };
    /** Operates a PATCH operation on color panel record */
    const updatePanel = async (colorPanel: ColorPanelType) => {
        if (!userKey) {
            console.error("A color panel can't be updated without the encryption key (locked session).");
            return;
        }

        setIsLoading(true);
        const response = await patch(await encryptColorPanelNames(userKey, colorPanel));

        if (response.success) {
            setStoredPanel(response.data);
        }

        setIsLoading(false);
    };

    const value = {
        // Locked view until the names are decrypted, so consumers never see "no panel" while one exists
        colorPanel: storedPanel ? (colorPanel ?? getLockedColorPanel(storedPanel)) : null,
        createPanel,
        deletePanel,
        hasFetched,
        isLoading,
        updatePanel,
    };

    return (
        <ColorPanelContext.Provider value={value}>
            {props.children}
        </ColorPanelContext.Provider>
    );
};
