// The plugin's public shape: a classic plugin with id `ask-hiba` and a non-routable widget for the app root.
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';

describe('@internal/plugin-ask-hiba entry point', () => {
  it('registers the classic plugin with id ask-hiba and exports only the plugin and the widget', () => {
    expect(entry.askHibaPlugin.getId()).toBe('ask-hiba');
    expect(typeof entry.AskHibaChatWidget).toBe('function');
    expect(Object.keys(entry).sort()).toEqual(['AskHibaChatWidget', 'askHibaPlugin']);
  });
});
