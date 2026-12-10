/**
 * One place for the product identity (D-08).
 *
 * The Studio, the companion and the release manifest all read this object, so
 * the About screen, the favicon title, the CLI banner and the packaged version
 * file cannot drift apart. Bump `version` here and in package.json together.
 */

export const APP_INFO = {
  name: 'SONALUX',
  productId: 'sonalux',
  version: '1.0.0',
  subtitle: 'Music Visualization Studio',
  slogan: 'Let the music become light.',
  organization: 'HD2Lab',
  description: 'Turn a real music playlist into a YouTube-ready visualization video, with SONA and HD2Lab.',
  upstream: {
    repo: 'HyangDan2/PKPilot0016',
    product: 'SONA Music',
    sha: 'fe9d58ac277dfba2960fcca109ff8f3fcea19f71',
    short: 'fe9d58a',
  },
  docs: {
    readme: 'README.md',
    quickstart: 'QUICKSTART.md',
    userGuide: 'USER_GUIDE.md',
    releaseNotes: 'RELEASE_NOTES.md',
    thirdParty: 'THIRD_PARTY_NOTICES.md',
    knownLimitations: 'KNOWN_LIMITATIONS.md',
  },
} as const;

export type AppInfo = typeof APP_INFO;
