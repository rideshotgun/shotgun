/** One element of an XML document: enough structure to read a streaming manifest. */
export interface XmlElement {
  /** Tag name without any namespace prefix. */
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  /** Text directly inside this element, trimmed. */
  readonly text: string;
}

interface OpenElement {
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlElement[];
  text: string;
}

const TAG = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/**
 * A small XML reader for manifests: elements, attributes and text. It ignores comments, processing
 * instructions and namespaces, and does not validate. Returns the root element, if there is one.
 */
export function parseXml(xml: string): XmlElement | undefined {
  const root: OpenElement = { name: '', attributes: {}, children: [], text: '' };
  const stack: OpenElement[] = [root];
  let lastIndex = 0;
  for (const match of xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(TAG)) {
    const [whole, closing, rawName = '', rawAttributes = '', selfClosing] = match;
    const parent = stack.at(-1) ?? root;
    parent.text += xml.slice(lastIndex, match.index);
    lastIndex = match.index + whole.length;
    if (closing === '/') {
      close(stack);
      continue;
    }
    const element: OpenElement = {
      name: localName(rawName),
      attributes: readAttributes(rawAttributes),
      children: [],
      text: '',
    };
    stack.push(element);
    if (selfClosing === '/') {
      close(stack);
    }
  }
  return root.children[0];
}

/** The first descendant-or-child elements with this name, searched level by level. */
export function childrenNamed(element: XmlElement, name: string): readonly XmlElement[] {
  return element.children.filter((childElement) => childElement.name === name);
}

function close(stack: OpenElement[]): void {
  if (stack.length < 2) {
    return;
  }
  const finished = stack.pop();
  const parent = stack.at(-1);
  if (finished && parent) {
    parent.children.push({ ...finished, text: decode(finished.text.trim()) });
  }
}

function readAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of raw.matchAll(ATTRIBUTE)) {
    const [, name = '', double, single] = match;
    attributes[localName(name)] = decode(double ?? single ?? '');
  }
  return attributes;
}

function localName(name: string): string {
  return name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
}

function decode(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => ENTITIES[entity] ?? entity);
}
