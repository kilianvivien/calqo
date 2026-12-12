import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LabsPane } from '@/app/shell/LabsPane';
import {
  DEFAULT_FEATURE_FLAGS,
  FEATURE_FLAGS,
  FLAGS_SETTINGS_KEY,
  isFeatureEnabled,
  normalizeFeatureFlags,
  useFlagsStore,
} from '@/lib/flags';
import { DEFAULT_MCP_SETTINGS, useMcpStore } from '@/lib/state/mcpStore';

const settingsMock = vi.hoisted(() => ({
  get: vi.fn<(key: string) => Promise<unknown>>(),
  set: vi.fn<(key: string, value: unknown) => Promise<void>>(),
  remove: vi.fn<(key: string) => Promise<void>>(),
}));
const bridgeMock = vi.hoisted(() => ({
  restartMcpServer: vi.fn(),
  syncMcpServer: vi.fn(),
}));

vi.mock('@/lib/adapters', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/adapters')>();
  return { ...original, appSettings: settingsMock };
});
vi.mock('@/lib/platform/runtime', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/lib/platform/runtime')>();
  return { ...original, isTauri: true };
});
vi.mock('@/editor/mcp/bridge', () => bridgeMock);

describe('feature flags', () => {
  beforeEach(() => {
    settingsMock.get.mockReset().mockResolvedValue(null);
    settingsMock.set.mockReset().mockResolvedValue(undefined);
    bridgeMock.syncMcpServer.mockReset();
    useFlagsStore.setState({
      flags: { ...DEFAULT_FEATURE_FLAGS },
      loaded: false,
    });
    useMcpStore.setState({
      settings: { ...DEFAULT_MCP_SETTINGS },
      loaded: true,
    });
  });

  it('defaults every flag off', () => {
    expect(FEATURE_FLAGS.every((flag) => !DEFAULT_FEATURE_FLAGS[flag])).toBe(
      true,
    );
  });

  it('normalizes stored values, dropping unknown keys and non-booleans', () => {
    const flags = normalizeFeatureFlags({
      adjustments: true,
      effects: 'yes',
      paths: true,
      notARealFlag: true,
    });
    expect(flags.adjustments).toBe(true);
    expect(flags.effects).toBe(false);
    expect(flags).not.toHaveProperty('paths');
    expect('notARealFlag' in flags).toBe(false);
    expect(normalizeFeatureFlags(null)).toEqual(DEFAULT_FEATURE_FLAGS);
  });

  it('loads persisted flags and persists changes', async () => {
    settingsMock.get.mockResolvedValue({ carousel: true });
    await useFlagsStore.getState().load();
    expect(isFeatureEnabled('carousel')).toBe(true);

    useFlagsStore.getState().setFlag('effects', true);
    await waitFor(() =>
      expect(settingsMock.set).toHaveBeenCalledWith(
        FLAGS_SETTINGS_KEY,
        expect.objectContaining({ carousel: true, effects: true }),
      ),
    );
  });

  it('preserves changes made while saved tool choices are loading', async () => {
    settingsMock.get.mockResolvedValue({ carousel: true, effects: true });
    const store = useFlagsStore.getState();
    const loading = store.load();
    store.setFlag('retouch', true);
    store.setFlag('effects', false);
    await loading;
    expect(settingsMock.get).toHaveBeenCalledTimes(1);
    const merged = { ...DEFAULT_FEATURE_FLAGS, carousel: true, retouch: true };
    expect(useFlagsStore.getState().flags).toEqual(merged);
    await waitFor(() =>
      expect(settingsMock.set).toHaveBeenCalledWith(FLAGS_SETTINGS_KEY, merged),
    );
  });

  it('Labs pane toggles a flag and drives the existing agent drawing setting', async () => {
    useFlagsStore.setState({ loaded: true });
    render(<LabsPane />);

    const adjustments = screen.getByRole('switch', { name: /Pro adjustments/ });
    fireEvent.click(adjustments);
    expect(useFlagsStore.getState().flags.adjustments).toBe(true);

    const agent = screen.getByRole('switch', { name: /Enable agent drawing/ });
    fireEvent.click(agent);
    expect(useMcpStore.getState().settings.enabled).toBe(true);
    expect(bridgeMock.syncMcpServer).toHaveBeenCalled();
  });
});
