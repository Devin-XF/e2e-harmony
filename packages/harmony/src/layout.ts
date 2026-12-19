/**
 * What `uitest dumpLayout` answers: one tree of the windows on the
 * display, each node with the attributes ArkUI's inspector reports.
 * This module reads that tree; `nodes.ts` projects it to the engine's.
 */

/** A box on the display, in physical pixels. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One node of a layout dump, as the tool wrote it. */
export interface RawNode {
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly RawNode[];
}

/** A parsed layout dump. */
export interface RawLayout {
  /** The display, in physical pixels, from the dump's own root. */
  readonly display: Rect;
  /** The top-level entries under the dump's root: one per window, in z-order from the bottom. */
  readonly windows: readonly RawNode[];
  /** Every node of the dump, in document order. */
  readonly every: readonly RawNode[];
  /** The nodes inside a `Web` component: their `hashcode` is new on every dump, so they are told apart by their place. */
  readonly web: ReadonlySet<RawNode>;
}

/** Reads the JSON of a layout dump; `undefined` for one that is not what `dumpLayout` writes. */
export function parseLayout(json: string): RawLayout | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const root = parsed as Partial<RawNode>;
  if (typeof root.attributes !== 'object' || root.attributes === null) return undefined;
  const every: RawNode[] = [];
  const web = new Set<RawNode>();
  const windows = Array.isArray(root.children) ? (root.children as RawNode[]) : [];
  for (const window of windows) collect(window, every, false, web);
  return { display: bounds(root.attributes) ?? { x: 0, y: 0, width: 0, height: 0 }, windows, every, web };
}

function collect(node: RawNode, into: RawNode[], inWeb: boolean, web: Set<RawNode>): void {
  into.push(node);
  const inside = inWeb || node.attributes['type'] === 'Web';
  if (inWeb) web.add(node);
  for (const child of node.children) collect(child, into, inside, web);
}

/** A node's `bounds`, `[left,top][right,bottom]` in pixels; `undefined` when it has none or they are not numbers. */
export function bounds(attributes: Readonly<Record<string, string>>): Rect | undefined {
  const value = attributes['bounds'];
  if (value === undefined) return undefined;
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/u.exec(value);
  if (match === null) return undefined;
  const [left, top, right, bottom] = match.slice(1).map(Number) as [number, number, number, number];
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether an attribute reads `true`; every flag of a dump is the text `true` or `false`. */
export function flag(attributes: Readonly<Record<string, string>>, name: string): boolean | undefined {
  const value = attributes[name];
  return value === 'true' ? true : value === 'false' ? false : undefined;
}

/** A non-empty attribute, else `undefined`. */
export function text(attributes: Readonly<Record<string, string>>, name: string): string | undefined {
  const value = attributes[name];
  return value === undefined || value === '' ? undefined : value;
}

/**
 * The node a window starts at: the dump's entry for it (`root` for an
 * application window, `WindowScene` for one of the system's), which carries
 * `bundleName`, `pagePath`, and `hostWindowId`.
 */
export function windowRoot(window: RawNode): RawNode {
  let node = window;
  // A system window's entry wraps its own root one level down.
  if (text(node.attributes, 'bundleName') === undefined && node.children.length === 1 && text(node.children[0]?.attributes ?? {}, 'bundleName') !== undefined) {
    node = node.children[0] as RawNode;
  }
  return node;
}

/** The bundle the window belongs to, when the dump says. */
export function windowBundle(window: RawNode): string | undefined {
  return text(windowRoot(window).attributes, 'bundleName');
}

/** The window's box in pixels: its root's bounds, else its entry's. */
export function windowRect(window: RawNode): Rect | undefined {
  return bounds(windowRoot(window).attributes) ?? bounds(window.attributes);
}

/** Whether a node or its subtree holds a node whose `id` is `id`. */
function holdsId(node: RawNode, id: string): boolean {
  if (node.attributes['id'] === id) return true;
  return node.children.some((child) => holdsId(child, id));
}

/** Whether the dump shows the lock screen or one of its windows over everything. */
export function showsLockScreen(layout: RawLayout): boolean {
  return layout.windows.some((window) => holdsId(window, 'ScreenLockRootComponent'));
}

/** The windows of the soft keyboard: the input method's own, and the panel the system draws around it. */
export function keyboardWindows(layout: RawLayout): readonly RawNode[] {
  return layout.windows.filter((window) => {
    const bundle = windowBundle(window) ?? '';
    const id = text(window.attributes, 'id') ?? '';
    return bundle.endsWith('.inputmethod') || /^keyboard\d+$/u.test(id);
  });
}

/** Whether the dump shows the windows of `bundle`, in z-order. */
export function windowsOf(layout: RawLayout, bundle: string): readonly RawNode[] {
  return layout.windows.filter((window) => windowBundle(window) === bundle);
}

/** Whether a box has a positive area. */
export function hasArea(box: Rect | undefined): box is Rect {
  return box !== undefined && box.width > 0 && box.height > 0;
}

/** The box two boxes share, or `undefined` when they share no area. */
export function intersection(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right <= x || bottom <= y ? undefined : { x, y, width: right - x, height: bottom - y };
}

/** The center of a box, rounded to whole pixels. */
export function center(box: Rect): { readonly x: number; readonly y: number } {
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}
