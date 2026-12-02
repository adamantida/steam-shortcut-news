import React from "react";
import { reportError } from "../core/debug";
import { DANGER, RADIUS_CARD, SPACE, TEXT, TYPE } from "../core/theme";
import { StatusGlyph } from "./status-glyph";

type ErrorBoundaryProps = {
    children?: React.ReactNode;
    /** Localized text for the built-in fallback; the caller owns the language. */
    fallbackText: string;
    /** A ready-made node instead of the built-in styled message. */
    fallback?: React.ReactNode;
    label?: string;
    onError?: (error: Error, info: React.ErrorInfo) => void;
};

type ErrorBoundaryState = {
    error: Error | null;
};

const fallbackStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: SPACE.sm,
    padding: SPACE.md + "px " + (SPACE.md + 2) + "px",
    border: "1px solid " + DANGER + "59",
    borderRadius: RADIUS_CARD,
    background: DANGER + "14",
    color: TEXT,
    fontSize: TYPE.bodyLarge,
    lineHeight: 1.5,
};

/**
 * A local boundary: a broken news block or settings panel must never take the whole
 * Steam library window down with it. The Steam page around the block stays untouched.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo): void {
        reportError(this.props.label ? `${this.props.label} crashed` : "a shortcut-news block crashed", error, info.componentStack);
        this.props.onError?.(error, info);
    }

    render(): React.ReactNode {
        if (this.state.error) {
            if (this.props.fallback !== undefined) {
                return this.props.fallback;
            }
            return (
                <div className="scn-card" style={fallbackStyle}>
                    <span style={{ display: "inline-flex", marginTop: 1 }}>
                        <StatusGlyph color={DANGER} />
                    </span>
                    <div style={{ minWidth: 0 }}>{this.props.fallbackText}</div>
                </div>
            );
        }
        return this.props.children ?? null;
    }
}
