export function shellQuote(value: string): string {
    return JSON.stringify(value);
}

export function formatRun(lines: string[]): string {
    return lines.map((line, index) => {
        const suffix = index === lines.length - 1 ? '' : ' \\';
        return `    ${line}${suffix}`;
    }).join('\n');
}
