/**
 * The projection of a layout dump onto the engine's semantic tree: the
 * roles ArkUI components play, the names a control answers for, its
 * states, and its box in the viewport's logical pixels.
 */

import { OBSERVED_NAME_LIMIT, OBSERVED_TEXT_LIMIT, type SemanticNode } from '@e2e-dev/core/engine';
import { bounds, flag, intersection, text, windowRoot, type RawLayout, type RawNode, type Rect } from './layout.ts';

/** The id of the tree's root: stable for the surface, so a viewport swipe on it survives a relaunch. */
export const ROOT_ID = 'root';

/** What a projected node keeps of its dump entry, for the actions on it. */
export interface NodeDetails {
  /** The dump's `hashcode`: the node's identity while it lives on screen. */
  readonly identity: string;
  /** The node's box in physical pixels. */
  readonly px: Rect | undefined;
  /** The window the node is in, in the dump. */
  readonly window: RawNode;
  /** Whether the node scrolls its content, as the dump says. */
  readonly scrollable: boolean;
  /** Whether the node takes taps, as the dump says: clickable, or checkable, or a control by type. */
  readonly tappable: boolean;
  /** The component type the dump reports. */
  readonly type: string;
}

/** A projected screen: the tree the harness reads, and what each node keeps for the engine. */
export interface Projected {
  readonly root: SemanticNode;
  /** Every node under the root, in document order. */
  readonly all: readonly SemanticNode[];
  readonly details: ReadonlyMap<SemanticNode, NodeDetails>;
  /** The identity of each projected node, in `all`'s order. */
  readonly truncated: boolean;
  /** The windows the app showed, in z-order. */
  readonly windows: readonly RawNode[];
  /** The dialogs the system put over the app, in z-order. */
  readonly systemDialogs: readonly RawNode[];
}

export interface ProjectOptions {
  /** Physical pixels per logical pixel (vp). */
  readonly density: number;
  /** The identity of each node: the dump's `hashcode`, else a positional stand-in. */
  readonly identityOf: (node: RawNode) => string;
  /** The id handed out for an identity, as the surface keeps them stable. */
  readonly idFor: (identity: string) => string;
  /** The most nodes one projection lists; a larger screen is cut at it and read as truncated. */
  readonly maxNodes: number;
}

/** The roles a text field plays: what takes typed text. */
const TEXT_FIELD_TYPES: ReadonlySet<string> = new Set(['TextInput', 'TextArea', 'RichEditor', 'Search', 'PatternLock']);

/** The types that are controls a person taps even when the dump says nothing about a click. */
const CONTROL_TYPES: ReadonlySet<string> = new Set([
  'Button',
  'Toggle',
  'Checkbox',
  'Radio',
  'Select',
  'Slider',
  'Rating',
  'StepperItem',
  'Hyperlink',
  'MenuItem',
  'MenuItemGroup',
  'TextPicker',
  'DatePicker',
  'TimePicker',
  'CalendarPicker',
  'Span',
  'RadioContainer',
]);

/** The ArkUI component types a dump reports, and the role each plays. */
const TYPE_ROLES: Readonly<Record<string, string>> = {
  Button: 'button',
  TextInput: 'textbox',
  TextArea: 'textbox',
  RichEditor: 'textbox',
  Search: 'searchbox',
  PatternLock: 'textbox',
  Toggle: 'switch',
  Checkbox: 'checkbox',
  Radio: 'radio',
  CheckboxGroup: 'group',
  Slider: 'slider',
  Rating: 'slider',
  Gauge: 'slider',
  Progress: 'progressbar',
  LoadingProgress: 'progressbar',
  Image: 'img',
  SymbolGlyph: 'img',
  QRCode: 'img',
  Canvas: 'img',
  Video: 'video',
  List: 'list',
  ListItem: 'listitem',
  WaterFlow: 'list',
  FlowItem: 'listitem',
  Grid: 'grid',
  GridItem: 'listitem',
  Swiper: 'list',
  Tabs: 'tablist',
  TabBar: 'tablist',
  TabContent: 'tabpanel',
  Navigation: 'navigation',
  NavDestination: 'tabpanel',
  ToolBar: 'toolbar',
  Menu: 'menu',
  MenuItem: 'menuitem',
  Option: 'option',
  MenuItemGroup: 'group',
  Select: 'combobox',
  TextPicker: 'combobox',
  DatePicker: 'combobox',
  TimePicker: 'combobox',
  CalendarPicker: 'combobox',
  Dialog: 'dialog',
  AlertDialog: 'dialog',
  ActionSheet: 'dialog',
  CustomDialog: 'dialog',
  Divider: 'separator',
  ScrollBar: 'scrollbar',
  Hyperlink: 'link',
  Text: 'text',
  Span: 'text',
  TextClock: 'text',
  Marquee: 'text',
  RichText: 'text',
};

/** The roles of the tags a web page reports inside a `Web` component, in the lower case the inspector writes them. */
const WEB_ROLES: Readonly<Record<string, string>> = {
  a: 'link',
  img: 'img',
  input: 'textbox',
  textarea: 'textbox',
  select: 'combobox',
  option: 'option',
  checkbox: 'checkbox',
  radio: 'radio',
  heading: 'heading',
  paragraph: 'text',
  span: 'text',
  label: 'text',
  list: 'list',
  listitem: 'listitem',
};

/** The roles a node with a checked state plays. */
const CHECKED_ROLES: ReadonlySet<string> = new Set(['checkbox', 'radio', 'switch']);

/** The role a dump entry plays, with its parent's type when the type alone does not say. */
export function roleOf(type: string, parentType: string | undefined, attributes: Readonly<Record<string, string>>): string | undefined {
  if (type === 'Text' || type === 'Span') {
    if (parentType === 'TabBar') return 'tab';
    if (parentType === 'Menu' || parentType === 'MenuItemGroup' || parentType === 'Select' || parentType === 'SelectMenu') return 'option';
  }
  if (type === 'ListItem' || type === 'GridItem' || type === 'FlowItem') {
    return flag(attributes, 'selected') === true || flag(attributes, 'checkable') === true ? 'option' : 'listitem';
  }
  // A page inside a Web component reports its HTML tags in lower case (`button`, `img`, `a`): they play the same roles.
  const role = TYPE_ROLES[type] ?? WEB_ROLES[type] ?? TYPE_ROLES[type.charAt(0).toUpperCase() + type.slice(1)];
  if (role !== undefined) return role;
  // A container with a click of its own is a button by what it does, unless it only scrolls.
  if (flag(attributes, 'clickable') === true && flag(attributes, 'scrollable') !== true) return 'button';
  return undefined;
}

/** Whether a dump entry is a text field: what takes typed text. */
export function isTextField(type: string): boolean {
  return TEXT_FIELD_TYPES.has(type);
}

/**
 * Whether a text field's value is a secret. ArkUI's inspector reports a
 * password field neither by type nor by flag, so the field is read as
 * secure when its own id, key, hint, or description says it takes a
 * password, a PIN, or a secret.
 */
export function isSecureField(type: string, attributes: Readonly<Record<string, string>>): boolean {
  if (!isTextField(type)) return false;
  const said = ['id', 'key', 'hint', 'description', 'accessibilityText']
    .map((name) => attributes[name] ?? '')
    .join(' ');
  return /password|passwd|pwd|secret|passcode|pin\b|otp|verification|credential|token|密码|口令|验证码/iu.test(said);
}

/** What a field takes, for the secrets a test may fill into it. */
function inputPurposeOf(type: string, attributes: Readonly<Record<string, string>>): SemanticNode['inputPurpose'] {
  if (!isTextField(type)) return undefined;
  const said = ['id', 'key', 'hint', 'description'].map((name) => attributes[name] ?? '').join(' ');
  if (/one[-_ ]?time|otp|verification|\bcode\b|验证码/iu.test(said)) return 'one-time-code';
  if (/password|passwd|pwd|secret|passcode|pin\b|密码|口令/iu.test(said)) return 'password';
  if (/username|user[-_ ]?name|login[-_ ]?name|email|account|用户名|账号/iu.test(said)) return 'username';
  if (/secret|api[-_ ]?key|token|密钥/iu.test(said)) return 'generic-secret';
  return 'none';
}

/** Cuts a string to `limit` characters, keeping its start. */
function cut(value: string, limit: number): string {
  return [...value].length > limit ? [...value].slice(0, limit).join('') : value;
}

/** The roles a control is called by the text it holds: a button by its label, a row by its cells. */
const SELF_NAMED_ROLES: ReadonlySet<string> = new Set(['button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'link', 'switch', 'checkbox', 'radio', 'listitem', 'img', 'slider', 'combobox']);

/**
 * The name a node answers for: its own text, else its description, else
 * (for a control, and a text field) the text of the children it holds and
 * its hint. A plain container has none, so it is not a second match for
 * the text of everything below it.
 */
function accessibleName(node: RawNode, own: string | undefined, role: string | undefined, field: boolean): string | undefined {
  if (own !== undefined) return own;
  const description = text(node.attributes, 'description');
  if (description !== undefined) return description;
  if (role !== undefined && SELF_NAMED_ROLES.has(role)) {
    const collected: string[] = [];
    collectText(node, collected, 0);
    if (collected.length > 0) return collected.join(' ');
  }
  return field ? text(node.attributes, 'hint') : undefined;
}

function collectText(node: RawNode, into: string[], depth: number): void {
  // The text of a control's own labels; a nested list's rows are not its name.
  if (depth > 6 || into.length >= 12) return;
  for (const child of node.children) {
    const own = text(child.attributes, 'text');
    if (own !== undefined && (child.attributes['type'] === 'Text' || child.attributes['type'] === 'Span' || child.attributes['type'] === 'Button')) {
      into.push(own);
    }
    collectText(child, into, depth + 1);
  }
}

/** The state flags a node reports. */
function statesOf(role: string | undefined, attributes: Readonly<Record<string, string>>): SemanticNode['states'] {
  const states: Record<string, boolean> = {};
  const checkable = flag(attributes, 'checkable') === true || (role !== undefined && CHECKED_ROLES.has(role));
  if (checkable) states['checked'] = flag(attributes, 'checked') === true;
  if (flag(attributes, 'enabled') === false) states['disabled'] = true;
  if (flag(attributes, 'selected') === true) states['selected'] = true;
  if (flag(attributes, 'focused') === true) states['focused'] = true;
  if (flag(attributes, 'visible') === false) states['hidden'] = true;
  const box = bounds(attributes);
  if (box !== undefined && (box.width <= 0 || box.height <= 0)) states['hidden'] = true;
  return Object.keys(states).length === 0 ? undefined : states;
}

/** The attributes a test reads with `getAttribute`, each under the dump's own lower-case name. */
function attributesOf(node: RawNode): Record<string, string> {
  const out: Record<string, string> = {};
  const wanted = ['type', 'id', 'key', 'hint', 'description', 'clickable', 'longClickable', 'checkable', 'checked', 'scrollable', 'selected', 'enabled', 'visible', 'hashcode', 'zIndex', 'opacity'];
  for (const name of wanted) {
    const value = node.attributes[name];
    if (value !== undefined && value !== '') out[name] = value;
  }
  const hint = out['hint'];
  if (hint !== undefined) out['placeholder'] = hint;
  return out;
}

/** Whether a dump entry is left out of the projection: a blank spacer, or a childless node that says nothing and does nothing. */
function isNoise(node: RawNode): boolean {
  const { attributes } = node;
  const type = attributes['type'] ?? '';
  if (type === 'Blank') return true;
  if (node.children.length > 0) return false;
  if (text(attributes, 'text') !== undefined || text(attributes, 'id') !== undefined || text(attributes, 'description') !== undefined) return false;
  if (flag(attributes, 'clickable') === true || flag(attributes, 'checkable') === true || flag(attributes, 'scrollable') === true) return false;
  return TYPE_ROLES[type] === undefined;
}

/**
 * Projects a layout dump: one root, whose children are the windows of
 * `bundle` under their boxes, in the logical pixels of the display's
 * viewport. A node that says and does nothing is left out and its children
 * hoisted into its parent. Nodes past `maxNodes` are left out and the tree
 * reads as truncated. Each node's id comes from `idFor(identityOf(node))`,
 * so a control keeps its id while it stays on screen.
 */
export function project(layout: RawLayout, bundle: string, options: ProjectOptions): Projected {
  const details = new Map<SemanticNode, NodeDetails>();
  const all: SemanticNode[] = [];
  let listed = 0;
  let truncated = false;
  const windows = layout.windows.filter((window) => windowRoot(window).attributes['bundleName'] === bundle);
  // What the system put over everything: a permission request, a USB prompt. A test or the agent can dismiss it only if it is in the tree.
  const systemDialogs = layout.windows.filter((window) => !windows.includes(window) && holdsType(window, 'Dialog'));

  /** The nodes one dump entry projects to: none, itself, or its children hoisted. */
  const convert = (raw: RawNode, window: RawNode, parentType: string, parentId: string | undefined): SemanticNode[] => {
    const type = raw.attributes['type'] ?? '';
    const childType = type === '' ? parentType : type;
    const id = text(raw.attributes, 'id') ?? text(raw.attributes, 'key');
    if (isNoise(raw)) return raw.children.flatMap((child) => convert(child, window, childType, id ?? parentId));
    if (listed >= options.maxNodes) {
      truncated = true;
      return [];
    }
    listed += 1;
    const children = raw.children.flatMap((child) => convert(child, window, childType, id ?? parentId));
    const identity = options.identityOf(raw);
    const px = bounds(raw.attributes);
    const node = build(raw, parentType, children, options.idFor(identity), px, options.density, parentId);
    all.push(node);
    details.set(node, { identity, px, window, scrollable: flag(raw.attributes, 'scrollable') === true, tappable: isTappable(raw), type });
    return [node];
  };

  const root: SemanticNode = {
    ref: { id: ROOT_ID, revision: '' },
    role: 'window',
    rect: { x: 0, y: 0, width: round(layout.display.width, options.density), height: round(layout.display.height, options.density) },
    children: [...windows, ...systemDialogs].flatMap((window) => {
      const dialog = systemDialogs.includes(window);
      const node = convert(windowRoot(window), window, '', undefined)[0];
      // The dialog a system window holds is named by the window's title, so a test finds one dialog and not a nameless one inside it.
      if (node === undefined || !dialog) return node === undefined ? [] : [node];
      const title = cut(firstText(window) ?? 'System dialog', OBSERVED_NAME_LIMIT);
      let titled = node;
      const walk = (current: SemanticNode): void => {
        if (current.role === 'dialog') titled = current;
        for (const child of current.children ?? []) walk(child);
      };
      walk(node);
      const named: SemanticNode = { ...titled, role: 'dialog', name: title };
      all.splice(all.indexOf(titled), 1, named);
      details.set(named, details.get(titled) as NodeDetails);
      return titled === node ? [named] : replaceChild(node, titled, named);
    }),
  };
  return { root, all, details, truncated, windows, systemDialogs };
}

/** `parent` with `oldNode` replaced by `replacement` somewhere below it, as a new tree. */
function replaceChild(parent: SemanticNode, oldNode: SemanticNode, replacement: SemanticNode): SemanticNode {
  if ((parent.children ?? []).includes(oldNode)) return { ...parent, children: (parent.children ?? []).map((child) => (child === oldNode ? replacement : child)) };
  return { ...parent, children: (parent.children ?? []).map((child) => replaceChild(child, oldNode, replacement)) };
}

/** Whether a node's subtree holds one of `type`. */
function holdsType(node: RawNode, type: string): boolean {
  if (node.attributes['type'] === type) return true;
  return node.children.some((child) => holdsType(child, type));
}

/** The first text a window shows, as its title. */
function firstText(node: RawNode): string | undefined {
  return text(node.attributes, 'text') ?? node.children.map((child) => firstText(child)).find((found) => found !== undefined);
}

/** The one node a dump entry that is kept becomes, under the id its identity has. */
function build(raw: RawNode, parentType: string, children: readonly SemanticNode[], id: string, px: Rect | undefined, density: number, parentId: string | undefined): SemanticNode {
  const { attributes } = raw;
  const type = attributes['type'] ?? '';
  const role = roleOf(type, parentType, attributes);
  const own = text(attributes, 'text');
  const field = isTextField(type);
  const secure = isSecureField(type, attributes);
  // ArkUI's inspector repeats a component's id on each node inside it: only the component itself is addressed by it.
  const testId = text(attributes, 'id') ?? text(attributes, 'key');
  const named = testId === undefined || testId === parentId ? undefined : testId;
  const name = accessibleName(raw, own, role, field);
  const states = statesOf(role, attributes);
  const purpose = field ? inputPurposeOf(type, attributes) : undefined;
  return {
    ref: { id, revision: '' },
    ...(role === undefined ? {} : { role }),
    ...(name === undefined ? {} : { name: cut(name, OBSERVED_NAME_LIMIT) }),
    ...(field || own === undefined ? {} : { text: cut(own, OBSERVED_TEXT_LIMIT) }),
    ...(field && !secure && own !== undefined ? { value: cut(own, OBSERVED_TEXT_LIMIT) } : {}),
    ...(named === undefined ? {} : { testId: named }),
    ...(purpose === undefined ? {} : { inputPurpose: purpose }),
    ...(states === undefined && !secure ? {} : { states: { ...states, ...(secure ? { secure: true } : {}) } }),
    ...(px === undefined ? {} : { rect: toViewport(px, density) }),
    ...(named === undefined ? {} : { selector: `#${named}` }),
    attributes: attributesOf(raw),
    ...(children.length === 0 ? {} : { children }),
  };
}

/** Whether a control takes a tap by its type, as well as by what the dump says. */
function isTappable(raw: RawNode): boolean {
  return flag(raw.attributes, 'clickable') === true || flag(raw.attributes, 'checkable') === true || CONTROL_TYPES.has(raw.attributes['type'] ?? '');
}

/** A box in physical pixels as the engine reports it: logical pixels, rounded to a hundredth. */
function toViewport(px: Rect, density: number): Rect {
  return { x: round(px.x, density), y: round(px.y, density), width: round(px.width, density), height: round(px.height, density) };
}

function round(value: number, density: number): number {
  return Math.round((value / density) * 100) / 100;
}

/** A point in logical pixels as physical pixels, for the input tools. */
export function toPixels(point: { readonly x: number; readonly y: number }, density: number): { readonly x: number; readonly y: number } {
  return { x: Math.round(point.x * density), y: Math.round(point.y * density) };
}

/** How much of a node's box lies inside `viewport`: whether any of it does, and the share of its area that does. */
export function viewportIntersection(node: SemanticNode, details: ReadonlyMap<SemanticNode, NodeDetails>, viewport: Rect): { readonly intersects: boolean; readonly ratio?: number } {
  const px = details.get(node)?.px;
  if (px === undefined || px.width <= 0 || px.height <= 0) return { intersects: false, ratio: 0 };
  const inside = intersection(px, viewport);
  if (inside === undefined) return { intersects: false, ratio: 0 };
  return { intersects: true, ratio: (inside.width * inside.height) / (px.width * px.height) };
}
