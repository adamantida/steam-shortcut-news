import React from "react";
import { reportError } from "../core/debug";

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
    padding: "12px 14px",
    border: "1px solid rgba(255,255,255,0.12)",
    borderRadius: "8px",
    background: "rgba(0,0,0,0.2)",
    color: "#8f98a0",
    fontSize: "13px",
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
            return <div style={fallbackStyle}>{this.props.fallbackText}</div>;
        }
        return this.props.children ?? null;
    }
}
