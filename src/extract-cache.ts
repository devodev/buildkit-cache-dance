import { promises as fs } from 'fs';
import path from 'path';
import { CacheEntry, Opts, getBuilder, getCacheEntries, getMountArgsString, getTargetPath, hasCacheId } from './opts.js';
import { formatRun, shellQuote } from './format.js';
import { run, runPiped } from './run.js';
import { timed } from './timing.js';

export function renderExtractDancefile(containerImage: string, entries: CacheEntry[]): string {
    const runLines = [
        ...entries.map((entry) => `--mount=${getDanceMountArgsString(entry)}`),
        'set -eu;',
        'dance_cp() { start=$(date +%s); cp -p -R "$1/." "$2" || true; end=$(date +%s); echo "[timing] extract cp $3: $((end-start))s"; };',
        ...entries.flatMap((entry) => {
            const danceCachePath = `/var/dance-cache/${entry.name}`;
            return [
                `mkdir -p ${shellQuote(danceCachePath)};`,
                `dance_cp ${shellQuote(getDanceTargetPath(entry))} ${shellQuote(danceCachePath)} ${shellQuote(entry.name)};`,
            ];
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

async function removeCacheSource(cacheSource: string) {
    try {
        await fs.rm(cacheSource, { recursive: true, force: true });
    } catch (error) {
        await run('sudo', ['rm', '-rf', cacheSource]);
    }
}

async function replaceExtractedCaches(entries: CacheEntry[], scratchDir: string) {
    for (const entry of entries) {
        const extractedCachePath = path.join(scratchDir, 'dance-cache', entry.name);
        await fs.mkdir(path.dirname(entry.sourcePath), { recursive: true });
        await removeCacheSource(entry.sourcePath);
        await fs.rename(extractedCachePath, entry.sourcePath);
    }
}

async function extractCachesOnce(entries: CacheEntry[], scratchDir: string, containerImage: string, builder: string) {
    await fs.mkdir(scratchDir, { recursive: true });
    await fs.writeFile(path.join(scratchDir, 'buildstamp'), new Date().toISOString());

    const dancefileContent = renderExtractDancefile(containerImage, entries);
    await fs.writeFile(path.join(scratchDir, 'Dancefile.extract'), dancefileContent);
    console.log(dancefileContent);

    await timed('extract buildx build', () => run('docker', [
        'buildx',
        'build',
        ...(builder ? ['--builder', builder] : []),
        '-f',
        path.join(scratchDir, 'Dancefile.extract'),
        '--tag',
        'dance:extract',
        '--load',
        scratchDir,
    ]));

    try {
        await run('docker', ['rm', '-f', 'cache-container']);
    } catch (error) {
        // Ignore error if container does not exist.
    }
    await timed('extract docker create', () => run('docker', ['create', '-ti', '--name', 'cache-container', 'dance:extract']));

    await timed('extract docker cp|tar', () => runPiped(
        ['docker', ['cp', '-L', 'cache-container:/var/dance-cache', '-']],
        ['tar', ['-H', 'posix', '-x', '-C', scratchDir]]
    ));

    await timed('extract replace-host-cache', () => replaceExtractedCaches(entries, scratchDir));
}

export async function extractCaches(opts: Opts) {
    if (opts["skip-extraction"]) {
        console.log("skip-extraction is set. Skipping extraction step...");
        return;
    }

    const entries = await getCacheEntries(opts);
    if (entries.length === 0) {
        console.log('No cache entries found. Skipping extraction step...');
        return;
    }

    const scratchDir = opts['scratch-dir'];
    const containerImage = opts['utility-image'];
    const builder = getBuilder(opts);

    await fs.rm(scratchDir, { recursive: true, force: true });
    await fs.mkdir(scratchDir, { recursive: true });

    console.log(`[cache-dance] extracting ${entries.length} cache entries`);
    await extractCachesOnce(entries, scratchDir, containerImage, builder);
}
