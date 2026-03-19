export function formatDuration(durationMs: number): string {
    if (durationMs < 1000) {
        return `${durationMs}ms`;
    }
    if (durationMs < 60_000) {
        return `${formatDecimal(durationMs / 1000)}s`;
    }
    if (durationMs < 3_600_000) {
        return `${formatDecimal(durationMs / 60_000)}m`;
    }
    return `${formatDecimal(durationMs / 3_600_000)}h`;
}

export async function timed<T>(
    label: string,
    fn: () => Promise<T>,
): Promise<T> {
    const start = Date.now();
    try {
        return await fn();
    } finally {
        console.log(`[timing] ${label}: ${formatDuration(Date.now() - start)}`);
    }
}

function formatDecimal(value: number): string {
    return value.toFixed(1).replace(/\.0$/, "");
}
