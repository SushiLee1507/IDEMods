/** Negativo si `a` es anterior a `b`. Lo que va tras un guion o un `+` (`-beta`) no cuenta. */
export function compareVersions(a: string, b: string): number {
    const parts = (version: string): number[] => version.split(/[-+]/)[0].split('.').map(part => parseInt(part, 10));
    const left = parts(a);
    const right = parts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const diff = (left[i] || 0) - (right[i] || 0);
        if (diff) {
            return diff;
        }
    }
    return 0;
}
