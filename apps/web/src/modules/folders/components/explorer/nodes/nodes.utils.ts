export const getPaddingLeft = (depth: number) => ((depth * 16) + 8);

/** Runs `fn` only when `execute` is true (event handlers of the editable explorer) */
export const handleDynamicEvent = (execute: boolean, fn: () => void) => {
    if (!execute) return;

    fn();
};
