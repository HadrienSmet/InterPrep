import { PropsWithChildren } from "react";
import { Navigate, useLocation } from "react-router";

import { Loader } from "@/components";
import { UnlockLayout, useAuth } from "@/modules/auth";
import { EncryptionMigrationIndicator } from "@/modules/encryption";
import { PreparationsProvider } from "@/modules/preparations";
import { DictionaryProvider } from "@/modules/vocabulary";
import { WorkspacesProvider, WorkspaceWrapper } from "@/modules/workspace";

import { useLocalePath } from "../hooks";

export const ProtectedRoute = ({ children }: PropsWithChildren) => {
    const { isAuthenticated, isReady } = useAuth();
    const location = useLocation();
    const localePath = useLocalePath();

    if (!isReady) {
        return (<Loader />);
    }
    if (!isAuthenticated) {
        // Keep the current locale and remember where the user was going, to come back after signing in.
        return (<Navigate to={localePath("signin")} state={{ from: location }} replace />);
    }

    return (
        <WorkspacesProvider>
            <WorkspaceWrapper>
                <PreparationsProvider>
                    <DictionaryProvider>
                        <UnlockLayout />
                        <EncryptionMigrationIndicator />
                        {children}
                    </DictionaryProvider>
                </PreparationsProvider>
            </WorkspaceWrapper>
        </WorkspacesProvider>
    );
};
