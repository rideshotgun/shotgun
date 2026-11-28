export type ElementType<Target extends HTMLElement> = new () => Target;

/** The element with this id, checked to be the kind of element the caller expects. */
export function requireElement<Target extends HTMLElement>(
  id: string,
  type: ElementType<Target>,
): Target {
  const element = document.getElementById(id);
  if (!(element instanceof type)) {
    throw new Error(`Missing #${id}`);
  }
  return element;
}
