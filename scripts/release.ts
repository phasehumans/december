import path from 'node:path'

import { $ } from 'bun'

import { updateReleaseHighlightsFile } from './extract-release-notes'

const version = process.argv[2]
const force = process.argv.includes('--force')
const headlineFlag = process.argv.find((arg) => arg.startsWith('--headline='))

if (!version) {
    console.error('Usage: bun run release <version> [--headline="..."] [--force]')
    process.exit(1)
}

// "Recently shipped" on the landing page shows one hand-written line per release
// (apps/docs/src/data/release-headlines.json). Ask for it first, so no release ships without one.
const headlinesPath = path.resolve(process.cwd(), 'apps/docs/src/data/release-headlines.json')
const headlines: Record<string, string> = await Bun.file(headlinesPath).json()
const cleanVersion = version.replace(/^v/, '')
const headline = (
    headlineFlag?.slice('--headline='.length) ??
    headlines[cleanVersion] ??
    prompt(`Headline for v${cleanVersion} on the landing page (Recently shipped):`) ??
    ''
).trim()

if (!headline) {
    console.error('A release needs a headline: pass --headline="..." or type one at the prompt')
    process.exit(1)
}

console.log(`Releasing v${version}...`)

// Pre-flight: sync the model catalog with what providers serve (keys from
// ~/.december/parity.env when present, public model lists otherwise), then check it
console.log('Syncing model provider catalog with live endpoints...')
await $`bun run models:sync`
await $`bun run models:metadata`
await $`bun run models:check`

const glob = new Bun.Glob('**/package.json')
for await (const file of glob.scan('.')) {
    if (file.includes('node_modules')) continue

    const fileRef = Bun.file(file)
    const pkg = await fileRef.json()

    pkg.version = version
    await Bun.write(file, JSON.stringify(pkg, null, 4) + '\n')
    console.log(`Updated ${file} to v${version}`)
}

// format the package.jsons just to be safe
await $`bun run format`

await $`bun install` // to update lockfile if needed

headlines[cleanVersion] = headline
await Bun.write(headlinesPath, JSON.stringify(headlines, null, 4) + '\n')

// Generate CHANGELOG.md with the new release tag
await $`git-cliff --tag ${cleanVersion} -o CHANGELOG.md`

const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md')
const highlightsPath = path.resolve(process.cwd(), 'apps/cli/src/constants/release-highlights.json')
updateReleaseHighlightsFile(changelogPath, highlightsPath, version)

// Release commits are authored by the trydecember GitHub App bot, so it shows as a repo contributor
const releaseAuthor = 'trydecember[bot] <305699241+trydecember[bot]@users.noreply.github.com>'

await $`git add .`
await $`git commit --author ${releaseAuthor} -m ${`chore(release): v${version}`}`

await $`git tag -a ${`v${version}`} -m ${`december v${version}`}`

// await $`git push origin main`
// await $`git push origin ${`v${version}`}`

if (force) {
    await $`git push --force-with-lease origin main`
    await $`git push --force-with-lease origin ${`v${version}`}`
} else {
    await $`git push origin main`
    await $`git push origin ${`v${version}`}`
}

console.log(`Released v${version}`)
