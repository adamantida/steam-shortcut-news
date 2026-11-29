/**
 * Minimal "react" stand-in, aliased by tests/helpers/ts-resolver.mjs.
 *
 * Enough to import modules that call hooks at render time (use-store.ts,
 * unlock-watch.ts) and to unit test their pure helpers without a renderer.
 * Deliberately React 16 era only: no new React APIs.
 */

export function useEffect() {}

export function useRef() {
    return { current: undefined };
}

export function useState(initial) {
    const value = typeof initial === "function" ? initial() : initial;
    return [value, function noopSetState() {}];
}

export function useMemo(factory) {
    return factory();
}

export function useCallback(callback) {
    return callback;
}

export default { useEffect, useRef, useState, useMemo, useCallback };
