import { PropsWithChildren } from "react";
import { Navigate, useLocation } from "react-router";

import { Loader } from "@/components";
import { AppHeaderProvider } from "@/layout/header";
import { RecoveryKeyModal, UnlockLayout, useAuth } from "@/modules/auth";
import { ColorPanelsProvider } from "@/modules/colorPanel";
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
        return (<Navigate to={localePath("auth")} state={{ from: location }} replace />);
    }

    return (
		<AppHeaderProvider>
			<ColorPanelsProvider>
				<WorkspacesProvider>
					<WorkspaceWrapper>
						<PreparationsProvider>
							<DictionaryProvider>
								<UnlockLayout />
								<RecoveryKeyModal />
								{children}
							</DictionaryProvider>
						</PreparationsProvider>
					</WorkspaceWrapper>
				</WorkspacesProvider>
			</ColorPanelsProvider>
		</AppHeaderProvider>
    );
};
