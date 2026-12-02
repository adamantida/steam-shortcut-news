/**
 * The pure decision behind the manual-match confirmation (issue #96).
 *
 * The player types a Steam AppID for a shortcut and the page asks Steam for its
 * details. The answer has four outcomes and only one of them may confirm the
 * mapping; naming them here keeps the page's async branch small and lets the
 * Node suite prove the decision without a renderer. Pure, no Steam globals.
 */

import type { ApiFailure, ApiResult } from "./errors";
import type { AppDetails } from "./steam";

export type ManualCheck =
    | { kind: "confirm"; steamAppId: number; name: string; headerImage: string }
    | { kind: "not-game"; steamAppId: number; type: string }
    | { kind: "gated"; steamAppId: number }
    | { kind: "failed"; steamAppId: number; error: ApiFailure };

/**
 * Decide what one appdetails answer means for the manual match.
 *
 * Order matters: a failed request is never a gate, a null payload is never a
 * wrong type, and only a real "game" confirms the mapping. Age gates and region
 * locks answer success:false for a valid AppID, so "gated" keeps the AppID the
 * player typed. Name and header image fall back to "" so the caller never paints
 * "undefined" into a notice or an <img>.
 */
export function describeManualCheck(
    steamAppId: number,
    details: ApiResult<AppDetails | null>,
): ManualCheck {
    if (details.error) {
        return { kind: "failed", steamAppId, error: details.error };
    }
    if (!details.data) {
        return { kind: "gated", steamAppId };
    }
    if (details.data.type !== "game") {
        return { kind: "not-game", steamAppId, type: details.data.type };
    }
    return {
        kind: "confirm",
        steamAppId,
        name: details.data.name || "",
        headerImage: details.data.headerImage || "",
    };
}
