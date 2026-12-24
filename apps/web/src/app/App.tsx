import { ContextMenuProvider, ThemeProvider, ToastProvider } from "@/contexts";
import { useWindowSize } from "@/hooks";
import { AuthProvider } from "@/modules/auth";
import { ColorPanelWrapper } from "@/modules/colorPanel";
import { ResizableLayoutProvider } from "@/modules/resizableLayout";
import { Router } from "@/modules/router";

import "./global.classes.scss";
import "./global.root.scss";
import "./global.tags.scss";

import "./app.scss";

const RIGHT_MIN_SPACE = 705 as const;
export const App = () => {
    const { width } = useWindowSize();

    return (
        <ThemeProvider>
            <ToastProvider>
                <AuthProvider>
                    <ResizableLayoutProvider
                        totalAvailableWidth={width}
                        rightMinSpace={RIGHT_MIN_SPACE}
                    >
                        <ContextMenuProvider>
                            <ColorPanelWrapper>
                                <Router />
                            </ColorPanelWrapper>
                        </ContextMenuProvider>
                    </ResizableLayoutProvider>
                </AuthProvider>
            </ToastProvider>
        </ThemeProvider>
    );
};
