import { describe, expect, it } from 'vitest';
import { parseLayout } from '../../src/layout.ts';
import { ROOT_ID, isSecureField, project, roleOf, viewportIntersection } from '../../src/nodes.ts';
import { fixture } from '../helpers/fake-hdc.ts';

const options = { density: 3.125, identityOf: (node: { attributes: Record<string, string> }): string => node.attributes['hashcode'] ?? 'x', maxNodes: 2500 };
const projected = (name: string, bundle: string, maxNodes = 2500) => {
  const ids = new Map<string, string>();
  let sequence = 0;
  const layout = parseLayout(fixture(name))!;
  return project(layout, bundle, { ...options, maxNodes, idFor: (identity: string) => {
    if (!ids.has(identity)) ids.set(identity, `n${++sequence}`);
    return ids.get(identity)!;
  } });
};

describe('roleOf', () => {
  it('maps ArkUI components to the roles of the contract', () => {
    expect(roleOf('Button', undefined, {})).toBe('button');
    expect(roleOf('TextInput', undefined, {})).toBe('textbox');
    expect(roleOf('Toggle', undefined, {})).toBe('switch');
    expect(roleOf('Checkbox', undefined, {})).toBe('checkbox');
    expect(roleOf('Select', undefined, {})).toBe('combobox');
    expect(roleOf('Slider', undefined, {})).toBe('slider');
    expect(roleOf('Progress', undefined, {})).toBe('progressbar');
    expect(roleOf('Image', undefined, {})).toBe('img');
    expect(roleOf('List', undefined, {})).toBe('list');
    expect(roleOf('ListItem', undefined, {})).toBe('listitem');
    expect(roleOf('Divider', undefined, {})).toBe('separator');
    // A Web component is found by its id: the contract's roles name none for embedded content.
    expect(roleOf('Web', undefined, {})).toBeUndefined();
  });

  it('reads a role from what a node does when its type does not say', () => {
    expect(roleOf('Column', undefined, { clickable: 'true' })).toBe('button');
    expect(roleOf('Column', undefined, { clickable: 'false' })).toBeUndefined();
    expect(roleOf('Column', undefined, { clickable: 'true', scrollable: 'true' })).toBeUndefined();
    expect(roleOf('Text', 'TabBar', {})).toBe('tab');
    expect(roleOf('Text', 'Menu', {})).toBe('option');
    expect(roleOf('Text', 'Column', {})).toBe('text');
  });

  it('maps the tags of a web page inside a Web component', () => {
    expect(roleOf('heading', undefined, {})).toBe('heading');
    expect(roleOf('paragraph', undefined, {})).toBe('text');
    expect(roleOf('button', undefined, { clickable: 'true' })).toBe('button');
    expect(roleOf('a', undefined, { clickable: 'true' })).toBe('link');
    expect(roleOf('input', undefined, {})).toBe('textbox');
    expect(roleOf('img', undefined, {})).toBe('img');
  });

  it('reads the page of a web component under its node', () => {
    const layout = parseLayout(fixture('notes-web'))!;
    const tree = projected('notes-web', 'com.example.e2enotes');
    const web = tree.all.find((node) => node.testId === 'shopWeb')!;
    expect(web.role).toBeUndefined();
    expect(layout.web.size).toBeGreaterThan(4);
    const signIn = tree.all.find((node) => node.name === 'Sign in')!;
    expect(signIn.role).toBe('button');
    expect(signIn.rect!.width).toBeGreaterThan(50);
  });
});

describe('isSecureField', () => {
  it('reads a field as secure when its id, key, hint, or description names a secret', () => {
    expect(isSecureField('TextInput', { hint: '密码' })).toBe(true);
    expect(isSecureField('TextInput', { id: 'passwordInput' })).toBe(true);
    expect(isSecureField('TextArea', { key: 'otp' })).toBe(true);
    expect(isSecureField('TextInput', { id: 'mailSearchInput', hint: '搜索邮件' })).toBe(false);
    expect(isSecureField('Text', { id: 'password' })).toBe(false);
  });
});

describe('project', () => {
  it('builds one root over the app windows, in logical pixels', () => {
    const tree = projected('mail-home', 'com.example.uitest_project');
    expect(tree.root.ref.id).toBe(ROOT_ID);
    expect(tree.root.role).toBe('window');
    expect(tree.root.rect).toEqual({ x: 0, y: 0, width: 345.6, height: 801.28 });
    expect(tree.root.children).toHaveLength(1);
    expect(tree.truncated).toBe(false);
    expect(tree.windows).toHaveLength(1);
  });

  it('gives each node its role, its name, its test id, and its box', () => {
    const tree = projected('mail-home', 'com.example.uitest_project');
    const byId = new Map(tree.all.filter((node) => node.testId !== undefined).map((node) => [node.testId!, node]));
    const search = byId.get('mailSearchInput')!;
    expect(search.role).toBe('textbox');
    expect(search.attributes?.['placeholder']).toBe('搜索邮件、联系人或主题');
    expect(search.inputPurpose).toBe('none');
    expect(search.rect!.height).toBeCloseTo(46.08, 2);
    const compose = byId.get('composeButton')!;
    expect(compose.role).toBe('button');
    expect(compose.name).toBe('+');
    const inbox = byId.get('folderInbox')!;
    expect(inbox.role).toBe('button');
    expect(inbox.name).toContain('收件箱');
    expect(inbox.name).toContain('18');
    expect(inbox.selector).toBe('#folderInbox');
    // A dump repeats a component's id on the nodes inside it; only the component is addressed by it.
    expect(tree.all.filter((node) => node.testId === 'mailSearchInput')).toHaveLength(1);
    const title = tree.all.find((node) => node.text === 'Northstar Mail')!;
    expect(title.role).toBe('text');
    expect(title.name).toBe('Northstar Mail');
  });

  it('reports the states a node has, and none for a node that has none', () => {
    const tree = projected('settings-home', 'com.huawei.hmos.settings');
    const toggle = tree.all.find((node) => node.testId === 'Setting.Wlan.WlanConfig.WlanSwitch.result' || node.attributes?.['type'] === 'Toggle');
    if (toggle !== undefined) expect(toggle.states?.checked).toBeTypeOf('boolean');
    const search = tree.all.find((node) => node.attributes?.['placeholder'] !== undefined)!;
    expect(search.states).toBeUndefined();
    expect(search.attributes?.['placeholder']).toBeDefined();
  });

  it('leaves out a node that says and does nothing, and hoists its children', () => {
    const tree = projected('mail-compose', 'com.example.uitest_project');
    expect(tree.all.some((node) => node.attributes?.['type'] === 'Blank')).toBe(false);
    const subject = tree.all.find((node) => node.testId === 'composeSubjectInput')!;
    expect(subject.role).toBe('textbox');
    expect(subject.value ?? '').toBe('');
  });

  it('never reports the value of a secure field', () => {
    const layout = parseLayout(fixture('mail-compose'))!;
    let secure: Record<string, string> | undefined;
    const walk = (node: { attributes: Record<string, string>; children: unknown[] }): void => {
      if (node.attributes['type'] === 'TextInput' && node.attributes['text'] === '') secure = node.attributes;
      for (const child of node.children as typeof node[]) walk(child);
    };
    walk(layout.windows[0]! as never);
    secure!['id'] = 'passwordInput';
    secure!['text'] = 'hunter2';
    const tree = project(layout, 'com.example.uitest_project', { ...options, idFor: () => 'n' });
    const field = tree.all.find((node) => node.testId === 'passwordInput')!;
    expect(field.states).toMatchObject({ secure: true });
    expect(field.value).toBeUndefined();
    expect(field.inputPurpose).toBe('password');
  });

  it('reads a screen past the node cap as truncated', () => {
    const tree = projected('settings-home', 'com.huawei.hmos.settings', 60);
    expect(tree.truncated).toBe(true);
    expect(tree.all.length).toBeLessThanOrEqual(60);
  });
});

describe('viewportIntersection', () => {
  it('measures how much of a box is inside the viewport', () => {
    const tree = projected('mail-home', 'com.example.uitest_project');
    const details = tree.details;
    const node = tree.all.find((candidate) => candidate.testId === 'composeButton')!;
    const whole = viewportIntersection(node, details, { x: 0, y: 0, width: 1080, height: 2504 });
    expect(whole).toEqual({ intersects: true, ratio: 1 });
    const half = viewportIntersection(node, details, { x: 0, y: 0, width: 1080, height: 241 });
    expect(half.intersects).toBe(true);
    expect(half.ratio!).toBeGreaterThan(0);
    expect(half.ratio!).toBeLessThan(1);
    expect(viewportIntersection(node, details, { x: 0, y: 0, width: 10, height: 10 })).toEqual({ intersects: false, ratio: 0 });
  });
});
