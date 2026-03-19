import { promises as fs } from "fs";
import path from "path";
import {
    CacheEntry,
    Opts,
    getMountArgsString,
    getTargetPath,
    getUID,
    getGID,
    getBuilder,
    getCacheEntries,
    hasCacheId,
} from "./opts.js";
import { formatRun, shellQuote } from "./format.js";
import { run } from "./run.js";
import { timed } from "./timing.js";

export function renderInjectDancefile(
    containerImage: string,
    entries: CacheEntry[],
): string {
    const runLines = [
        ...entries.flatMap((entry) => [
            `--mount=${getDanceMountArgsString(entry)}`,
            `--mount=type=bind,from=${entry.name},source=.,target=/var/dance-src/${entry.name},ro`,
        ]),
        "set -eu;",
        'dance_cp() { start=$(date +%s); cp -p -R "$1/." "$2" || true; end=$(date +%s); echo "[timing] inject cp $3: $((end-start))s"; };',
        ...entries.flatMap((entry) => {
            const targetPath = getDanceTargetPath(entry);
            const targetPathQuoted = shellQuote(targetPath);
            const commands = [
                `mkdir -p ${targetPathQuoted};`,
                `dance_cp ${shellQuote(`/var/dance-src/${entry.name}`)} ${targetPathQuoted} ${shellQuote(entry.name)};`,
            ];

            // If UID OR GID are set, then add chown to restore files ownership.
            const uid = getUID(entry.cacheOptions);
            const gid = getGID(entry.cacheOptions);
            if (uid !== "" || gid !== "") {
                commands.push(`chown -R ${uid}:${gid} ${targetPathQuoted};`);
            }

            return commands;
        }),
    ];

    return `
FROM ${containerImage}
COPY buildstamp buildstamp
RUN \\
${formatRun(runLines)}
`;
}

function getDanceTargetPath(entry: CacheEntry): string {
    return hasCacheId(entry.cacheOptions)
        ? `/var/dance-mount/${entry.name}`
        : getTargetPath(entry.cacheOptions);
}

function getDanceMountArgsString(entry: CacheEntry): string {
    const targetPath = getDanceTargetPath(entry);
    return hasCacheId(entry.cacheOptions)
        ? getMountArgsString(entry.cacheOptions, targetPath)
        : getMountArgsString(entry.cacheOptions);
}

async function injectCachesOnce(
    entries: CacheEntry[],
    scratchDir: string,
    containerImage: string,
    builder: string,
) {
    // Clean Scratch Directory
    await fs.rm(scratchDir, { recursive: true, force: true });
    await fs.mkdir(scratchDir, { recursive: true });

    // Prepare Cache Source Directory
    for (const entry of entries) {
        await fs.mkdir(entry.sourcePath, { recursive: true });
    }

    // Prepare Timestamp for Layer Cache Busting
    await fs.writeFile(
        path.join(scratchDir, "buildstamp"),
        new Date().toISOString(),
    );

    // Prepare Dancefile to Access Caches
    const dancefileContent = renderInjectDancefile(containerImage, entries);
    await fs.writeFile(
        path.join(scratchDir, "Dancefile.inject"),
        dancefileContent,
    );
    console.log(dancefileContent);

    const buildContextArgs = entries.flatMap((entry) => [
        "--build-context",
        `${entry.name}=${path.resolve(entry.sourcePath)}`,
    ]);
    await timed("inject buildx build", () =>
        run("docker", [
            "buildx",
            "build",
            ...(builder ? ["--builder", builder] : []),
            ...buildContextArgs,
            "-f",
            path.join(scratchDir, "Dancefile.inject"),
            "--tag",
            "dance:inject",
            scratchDir,
        ]),
    );
}

export async function injectCaches(opts: Opts) {
    const entries = await getCacheEntries(opts);
    if (entries.length === 0) {
        console.log("No cache entries found. Skipping injection step...");
        return;
    }

    const scratchDir = opts["scratch-dir"];
    const containerImage = opts["utility-image"];
    const builder = getBuilder(opts);

    console.log(`[cache-dance] injecting ${entries.length} cache entries`);
    await injectCachesOnce(entries, scratchDir, containerImage, builder);
}
