/** A path from the system (folder picker, home) with `/` between folders, as the app
 *  handles every path. Only on Windows: elsewhere `\\` can be part of a name. */
export const slashed = (path: string) =>
  /Win/.test(navigator.platform) ? path.replace(/\\/g, "/") : path;
