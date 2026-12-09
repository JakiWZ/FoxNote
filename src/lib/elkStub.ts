// Stands in for elkjs in the build (see vite.config.ts). Diagrams use the
// dagre layout; one that explicitly asks for ELK shows mermaid's error box.
export default class ELK {
  layout(): Promise<never> {
    return Promise.reject(new Error("Il layout ELK non è incluso in FoxNote."));
  }
}
