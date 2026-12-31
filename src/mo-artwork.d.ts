declare module "virtual:mo-artwork" {
  const artwork: Readonly<Record<"vp" | "cod" | "mob", string> & { pdf: Readonly<Record<"vp" | "cod" | "mob", string>> }> | null;
  export default artwork;
}
