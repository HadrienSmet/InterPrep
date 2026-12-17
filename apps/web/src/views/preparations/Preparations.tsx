import { useEffect, useMemo } from "react";
import { Navigate, useLocation } from "react-router";

import { Loader } from "@/components";
import { useAuth } from "@/modules/auth";
import {
    PreparationLayout,
    PreparationsFilled,
    usePreparations,
} from "@/modules/preparations";
import { NavigationState, useLocalePath } from "@/modules/router";

import "./preparations.scss";

const SCREEN_NAVIGATION_LEVEL = 1 as const;

export const Preparations = () => {
    const { userKey } = useAuth();
    const location = useLocation();
    const localePath = useLocalePath();
    const { hasFetchedOverview, isLoading, preparationsOverview, setShouldFetch } = usePreparations();

    const currentView = useMemo(() => (
        (location.pathname
            .split("/")
            .filter(Boolean)
            .slice(1)
            .filter(Boolean) as NavigationState
        )[SCREEN_NAVIGATION_LEVEL]
    ), [location.pathname]);

    useEffect(() => {
        if (!userKey) return;

        setShouldFetch(true);
    }, [userKey]);

    if (isLoading || !userKey) return (<Loader />);

    // Without any preparation the editor of a new one is opened directly. Through its own route: the first save adds
    // a preparation, which must not unmount the editor before it navigates to the saved preparation
    if (currentView !== "new" && !hasFetchedOverview) return (<Loader />);
    if (currentView !== "new" && Object.keys(preparationsOverview).length === 0) {
        return (<Navigate to={`${localePath("preparations/new")}${location.search}`} replace />);
    }
    if (currentView === "new") {
        return (
            <PreparationLayout
                editable
				isNew
            />
        );
    }

    return (
        <main
            style={{ overflow: "hidden" }}
            className="preparations-view"
        >
            <PreparationsFilled />
        </main>
    );
};
