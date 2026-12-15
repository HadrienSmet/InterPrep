import type { Locator } from "@playwright/test";

import { bytesToBase64 } from "../fixtures/crypto";

/** A file to drop, at `path` inside the dropped tree ("report.pdf" or "Folder/Sub/report.pdf"). */
export type DroppedFile = {
	readonly bytes: Uint8Array;
	readonly path: string;
	readonly type?: string;
};

/**
 * Drops files (and folders) on `target` like a user dragging them from the OS.
 *
 * Why not `setInputFiles` / a real DataTransfer: the app has no file input, and its drop handler walks the
 * File System Entries API (`item.webkitGetAsEntry()`, `createReader()`), which Chromium only fills for drags coming
 * from the OS. So the `drop` event carries a minimal stand-in of `DataTransfer` exposing exactly what the handler
 * reads (items with `kind`, `getAsFile`, `webkitGetAsEntry`, and directory readers), with real `File` objects.
 */
export const dropFiles = async (target: Locator, files: ReadonlyArray<DroppedFile>) => {
	const payload = files.map((file) => ({ base64: bytesToBase64(file.bytes), path: file.path, type: file.type ?? "application/pdf" }));

	await target.evaluate((element, entries) => {
		type FakeEntry = {
			readonly isDirectory: boolean;
			readonly isFile: boolean;
			readonly name: string;
			readonly children?: Array<FakeEntry>;
			readonly file?: File;
		};
		const toFile = (base64: string, name: string, type: string) => (
			new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type })
		);

		// Builds the tree of entries from the paths
		const roots: Array<FakeEntry> = [];
		for (const { base64, path, type } of entries) {
			const parts = path.split("/");
			let level = roots;
			parts.forEach((part, index) => {
				const isLeaf = index === parts.length - 1;
				let node = level.find((entry) => entry.name === part);
				if (!node) {
					node = isLeaf
						? { file: toFile(base64, part, type), isDirectory: false, isFile: true, name: part }
						: { children: [], isDirectory: true, isFile: false, name: part };
					level.push(node);
				}
				level = node.children ?? [];
			});
		}

		const toEntry = (node: FakeEntry): unknown => (node.isDirectory
			? {
				createReader: () => {
					let isRead = false;
					return ({
						readEntries: (resolve: (entries: Array<unknown>) => void) => {
							resolve(isRead ? [] : node.children!.map(toEntry));
							isRead = true;
						},
					});
				},
				isDirectory: true,
				isFile: false,
				name: node.name,
			}
			: {
				file: (resolve: (file: File) => void) => resolve(node.file!),
				isDirectory: false,
				isFile: true,
				name: node.name,
			}
		);

		const dataTransfer = {
			files: roots.filter((node) => node.isFile).map((node) => node.file!),
			items: roots.map((node) => ({
				getAsFile: () => node.file ?? null,
				kind: "file",
				type: node.file?.type ?? "",
				webkitGetAsEntry: () => toEntry(node),
			})),
			types: ["Files"],
		};

		for (const type of ["dragenter", "dragover", "drop"]) {
			const event = new Event(type, { bubbles: true, cancelable: true });
			Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
			element.dispatchEvent(event);
		}
	}, payload);
};
