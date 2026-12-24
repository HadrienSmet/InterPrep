import { createContext, useContext } from "react";

import { getContextError } from "@/contexts/utils";

import { ColorPanelInCreation, ColorPanelType } from "../../types";

/** Provides basic methods to interacts with the color panels */
type ColorPanelContextType = {
    readonly colorPanel: ColorPanelType | null;
    /** Resolves to false when it failed (the user was already told); never rejects */
    readonly createPanel: (colorPanel: ColorPanelInCreation & { readonly workspaceId?: string; }) => Promise<boolean>;
    /** Resolves to false when it failed (the user was already told); never rejects */
    readonly deletePanel: (id: string) => Promise<boolean>;
    readonly hasFetched: boolean;
    readonly isLoading: boolean;
    /** PUT Operation on color panels; resolves to false when it failed (the user was already told), never rejects */
    readonly updatePanel: (colorPanel: ColorPanelType) => Promise<boolean>;
};
export const ColorPanelContext = createContext<ColorPanelContextType | null>(null);

export const useColorPanel = () => {
    const context = useContext(ColorPanelContext);

    if (!context) {
        throw new Error(getContextError("useColorPanels", "ColorPanelsProvider"));
    }

    return (context);
};
