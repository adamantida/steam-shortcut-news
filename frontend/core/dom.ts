/**
 * The app page of a non-Steam shortcut shows a dashed "some information is missing" box
 * where a real game shows its news. Finding it by that dashed border keeps the plugin
 * independent of Steam's hashed class names, which change between client releases.
 */
export function findPlaceholder(doc: Document): HTMLElement | null {
    try {
        const view = doc.defaultView;
        for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
            const rect = node.getBoundingClientRect();
            if (rect.width < 200 || rect.height < 40) {
                continue;
            }
            const style = view?.getComputedStyle(node);
            if (style && style.borderStyle.includes("dashed")) {
                return node;
            }
        }
    } catch {
        // a page that is being torn down can throw while walking it
    }
    return null;
}

/** Turns the placeholder into a plain container for the news block, without removing Steam's nodes. */
export function preparePlaceholder(element: HTMLElement): void {
    element.style.border = "none";
    element.style.padding = "0";
    element.style.background = "transparent";
    element.style.minHeight = "0";

    for (const child of Array.from(element.children)) {
        (child as HTMLElement).style.display = "none";
    }
}
