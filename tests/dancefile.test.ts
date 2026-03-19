import { expect, test } from 'vitest'
import { renderExtractDancefile } from '../src/extract-cache.js'
import { renderInjectDancefile } from '../src/inject-cache.js'
import { toCacheEntries } from '../src/opts.js'

test('renderInjectDancefile batches cache entries into one run', () => {
    const entries = toCacheEntries({
        'cache-b': {
            target: '/var/cache/b',
            id: 'b',
            uid: 1000,
        },
        'cache-a': '/var/cache/a',
    })

    const dancefile = renderInjectDancefile('busybox:latest', entries)

    expect(dancefile).toContain('--mount=type=cache,target=/var/cache/a')
    expect(dancefile).toContain('--mount=type=bind,from=cache0,source=.,target=/var/dance-src/cache0,ro')
    expect(dancefile).toContain('dance_cp() { start=$(date +%s); cp -p -R "$1/." "$2" || true; end=$(date +%s); echo "[timing] inject cp $3: $((end-start))s"; };')
    expect(dancefile).toContain('mkdir -p "/var/cache/a";')
    expect(dancefile).toContain('dance_cp "/var/dance-src/cache0" "/var/cache/a" "cache0";')
    expect(dancefile).toContain('--mount=type=cache,target=/var/dance-mount/cache1,id=b,uid=1000')
    expect(dancefile).toContain('--mount=type=bind,from=cache1,source=.,target=/var/dance-src/cache1,ro')
    expect(dancefile).toContain('mkdir -p "/var/dance-mount/cache1";')
    expect(dancefile).toContain('dance_cp "/var/dance-src/cache1" "/var/dance-mount/cache1" "cache1";')
    expect(dancefile).toContain('chown -R 1000: "/var/dance-mount/cache1";')
})

test('renderExtractDancefile writes extracted caches to deterministic subdirectories', () => {
    const entries = toCacheEntries({
        'cache-b': {
            target: '/var/cache/b',
            id: 'b',
        },
        'cache-a': '/var/cache/a',
    })

    const dancefile = renderExtractDancefile('busybox:latest', entries)

    expect(dancefile).toContain('--mount=type=cache,target=/var/cache/a')
    expect(dancefile).toContain('--mount=type=cache,target=/var/dance-mount/cache1,id=b')
    expect(dancefile).toContain('dance_cp() { start=$(date +%s); cp -p -R "$1/." "$2" || true; end=$(date +%s); echo "[timing] extract cp $3: $((end-start))s"; };')
    expect(dancefile).toContain('mkdir -p "/var/dance-cache/cache0";')
    expect(dancefile).toContain('dance_cp "/var/cache/a" "/var/dance-cache/cache0" "cache0";')
    expect(dancefile).toContain('mkdir -p "/var/dance-cache/cache1";')
    expect(dancefile).toContain('dance_cp "/var/dance-mount/cache1" "/var/dance-cache/cache1" "cache1";')
})

test('renderExtractDancefile uses unique internal targets for explicit cache ids', () => {
    const entries = toCacheEntries({
        'cache-amd64': {
            target: '/root/.cache/go-build',
            id: 'go-build-cache-amd64',
        },
        'cache-arm64': {
            target: '/root/.cache/go-build',
            id: 'go-build-cache-arm64',
        },
    })

    const dancefile = renderExtractDancefile('busybox:latest', entries)

    expect(dancefile).toContain('--mount=type=cache,target=/var/dance-mount/cache0,id=go-build-cache-amd64')
    expect(dancefile).toContain('--mount=type=cache,target=/var/dance-mount/cache1,id=go-build-cache-arm64')
    expect(dancefile).toContain('dance_cp "/var/dance-mount/cache0" "/var/dance-cache/cache0" "cache0";')
    expect(dancefile).toContain('dance_cp "/var/dance-mount/cache1" "/var/dance-cache/cache1" "cache1";')
})
