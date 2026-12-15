import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { clearUnreadableFields } from "@/utils/crypto/unreadableFields";

// Pure-logic suites opt into `// @vitest-environment node` (real Blob streams, CompressionStream),
// so DOM-only teardown must be guarded.
const isDomEnvironment = typeof document !== "undefined";

afterEach(() => {
    // S8 registry of unreadable fields is module state: never leak it from one test to another
    clearUnreadableFields();

    if (!isDomEnvironment) {
        return;
    }

    cleanup();
    localStorage.clear();
    document.body.innerHTML = "";
});
