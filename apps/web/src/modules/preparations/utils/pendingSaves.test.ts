import { beforeEach, describe, expect, it, vi } from "vitest";

import { LOCAL_STORAGE } from "@/utils";

import {
    ABANDONED_SAVE_DELAY_MS,
    cleanupAbandonedSaves,
    clearPendingSave,
    getPendingSave,
    PendingSaveServices,
    readPendingSaves,
    recordPendingSave,
    touchPendingSave,
} from "./pendingSaves";

const NOW = 1_000_000_000;
const NOT_FOUND = JSON.stringify({ error: "Not Found", message: "gone", statusCode: 404 });
const ok = () => ({ success: true as const, data: { id: "x" } });
const ko = (message: string) => ({ success: false as const, message });

describe("pendingSaves (B22)", () => {
    let services: { deleteFile: ReturnType<typeof vi.fn>; deletePreparation: ReturnType<typeof vi.fn>; };

    beforeEach(() => {
        services = { deleteFile: vi.fn(async () => ok()), deletePreparation: vi.fn(async () => ok()) };
    });
    const cleanup = (params: Partial<Parameters<typeof cleanupAbandonedSaves>[0]> = {}) => (
        cleanupAbandonedSaves({ now: NOW, services: services as unknown as PendingSaveServices, ...params })
    );

    it("records, refreshes and clears what an unfinished save created", () => {
        recordPendingSave({ fileIds: ["f1", "f1"], isNewPreparation: false, preparationId: "prep-1", workspaceId: "ws-1" }, NOW);

        expect(getPendingSave("prep-1")).toEqual({ fileIds: ["f1"], isNewPreparation: false, preparationId: "prep-1", updatedAt: NOW, workspaceId: "ws-1" });

        touchPendingSave("prep-1", NOW + 5);
        expect(getPendingSave("prep-1")?.updatedAt).toBe(NOW + 5);

        clearPendingSave("prep-1");
        expect(readPendingSaves()).toEqual([]);
        expect(localStorage.getItem(LOCAL_STORAGE.pendingSaves)).toBeNull();
    });

    it("records nothing for a failed patch that created no file", () => {
        recordPendingSave({ fileIds: [], isNewPreparation: false, preparationId: "prep-1", workspaceId: "ws-1" }, NOW);

        expect(readPendingSaves()).toEqual([]);
    });

    it("ignores corrupted storage", () => {
        localStorage.setItem(LOCAL_STORAGE.pendingSaves, "{not json");

        expect(readPendingSaves()).toEqual([]);
    });

    it("deletes the partial preparation of an abandoned creation once the record is old enough", async () => {
        recordPendingSave({ fileIds: [], isNewPreparation: true, preparationId: "prep-1", workspaceId: "ws-1" }, NOW - ABANDONED_SAVE_DELAY_MS);

        await expect(cleanup()).resolves.toEqual(["prep-1"]);

        expect(services.deletePreparation).toHaveBeenCalledWith({ preparationId: "prep-1", workspaceId: "ws-1" });
        expect(readPendingSaves()).toEqual([]);
    });

    it("leaves a recent record alone (another tab may still be retrying)", async () => {
        recordPendingSave({ fileIds: [], isNewPreparation: true, preparationId: "prep-1", workspaceId: "ws-1" }, NOW - 1000);

        await cleanup();

        expect(services.deletePreparation).not.toHaveBeenCalled();
        expect(readPendingSaves()).toHaveLength(1);
    });

    it("deletes only the files created by an abandoned patch, a 404 counting as done", async () => {
        recordPendingSave({ fileIds: ["f1", "f2"], isNewPreparation: false, preparationId: "prep-1", workspaceId: "ws-1" }, NOW);
        services.deleteFile.mockResolvedValueOnce(ko(NOT_FOUND));

        await expect(cleanup({ minAgeMs: 0, preparationId: "prep-1" })).resolves.toEqual([]);

        expect(services.deletePreparation).not.toHaveBeenCalled();
        expect(services.deleteFile).toHaveBeenCalledWith({ fileId: "f1", preparationId: "prep-1" });
        expect(services.deleteFile).toHaveBeenCalledWith({ fileId: "f2", preparationId: "prep-1" });
        expect(readPendingSaves()).toEqual([]);
    });

    it("keeps what could not be deleted for the next attempt", async () => {
        recordPendingSave({ fileIds: ["f1", "f2"], isNewPreparation: false, preparationId: "prep-1", workspaceId: "ws-1" }, NOW);
        services.deleteFile.mockResolvedValueOnce(ko("Internal server error"));

        await cleanup({ minAgeMs: 0 });

        expect(getPendingSave("prep-1")?.fileIds).toEqual(["f1"]);
    });

    it("only cleans up the requested preparation", async () => {
        recordPendingSave({ fileIds: [], isNewPreparation: true, preparationId: "prep-1", workspaceId: "ws-1" }, NOW);
        recordPendingSave({ fileIds: [], isNewPreparation: true, preparationId: "prep-2", workspaceId: "ws-1" }, NOW);

        await cleanup({ minAgeMs: 0, preparationId: "prep-2" });

        expect(readPendingSaves().map(({ preparationId }) => preparationId)).toEqual(["prep-1"]);
    });
});
