import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('../../bridge/tauri', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import { NO_ANSWER_TAGS, setTaskTags, tagAnnouncement, tagKeys, toggledTags } from './tagsTask';

const home = { label: 'Home' };
const phone = { label: 'Phone Call' };

afterEach(() => invoke.mockReset());

describe('tag toggles', () => {
  it('adds at the end and removes by key, ignoring case', () => {
    expect(toggledTags([home], phone)).toEqual([home, phone]);
    expect(toggledTags([home, phone], { label: 'HOME' })).toEqual([phone]);
    expect(toggledTags(undefined, home)).toEqual([home]);
    expect(tagKeys([phone])).toEqual(['phone call']);
  });
  it('announces the change', () => {
    expect(tagAnnouncement(home, true)).toBe('Home added');
    expect(tagAnnouncement(home, false)).toBe('Home removed');
  });
});

describe('setTaskTags', () => {
  it('sends the keys and returns what was kept', async () => {
    invoke.mockResolvedValue([{ label: 'Business Development' }]);
    await expect(setTaskTags('t1', ['biz dev'])).resolves.toEqual([{ label: 'Business Development' }]);
    expect(invoke).toHaveBeenCalledWith('wall2_task_tags', { id: 't1', tags: ['biz dev'] });
  });
  it('refuses a bad id or nine tags before the command', async () => {
    await expect(setTaskTags(' ', [])).rejects.toThrow('Unknown task');
    await expect(setTaskTags('t1', Array.from({ length: 9 }, (_, i) => `t${i}`))).rejects.toThrow('Too many tags');
    expect(invoke).not.toHaveBeenCalled();
  });
  it('turns errors into plain reasons', async () => {
    invoke.mockRejectedValueOnce('The service answered 500');
    await expect(setTaskTags('t1', [])).rejects.toThrow('The service answered 500');
    invoke.mockRejectedValueOnce('Could not reach the service');
    await expect(setTaskTags('t1', [])).rejects.toThrow(NO_ANSWER_TAGS);
    invoke.mockRejectedValueOnce(new Error(''));
    await expect(setTaskTags('t1', [])).rejects.toThrow('Could not set the tags');
  });
});
