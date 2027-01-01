declare module "virtual:mo-artwork" {
  /** The three form pages and their PDFs; in a build only the address they are fetched from; null when the build has no artwork. */
  type Forms = { vp: string; cod: string; mob: string; pdf: { vp: string; cod: string; mob: string } };
  const artwork: Forms | { url: string } | null;
  export default artwork;
}
