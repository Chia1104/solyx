declare module "virtual:content" {
  import type { Content } from "#lib/content";

  /** Every docs and legal page's frontmatter and the docs' order, read when the site was built. */
  const content: Content;

  export default content;
}

declare module "virtual:latest-releases" {
  import type { latestReleases } from "#lib/releases";

  /** The newest release of each channel, as GitHub listed them when the site was built. */
  const latest: ReturnType<typeof latestReleases>;

  export default latest;
}

declare module "virtual:release-notes" {
  import type { Release } from "#lib/releases";

  /** Every release that merged a pull request, newest first, as GitHub listed them at build time. */
  const releases: Release[];

  export default releases;
}

declare module "virtual:remote-screenshots" {
  /**
   * The screenshots the asset host held when the site was built, or gave no answer for, by their
   * path under `docs/`.
   */
  const paths: string[];

  export default paths;
}
