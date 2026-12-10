/** @jest-environment jsdom */
/* oxlint-disable no-script-url -- these tests check that `javascript:` URLs are blocked. */

import * as Linking from 'expo-linking';
import { createElement } from 'react';

import { router } from '../imperative-api';
import { Stack } from '../layouts/Stack';
import { Link } from '../link/Link';
import { Redirect } from '../link/Redirect';
import { act, cleanup, fireEvent, renderRouter, screen } from '../testing-library';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

declare global {
  interface Window {
    // The test payloads set this flag when a `javascript:` URL runs.
    externalHrefRan?: boolean;
  }
}

afterEach(async () => {
  await cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
  delete window.externalHrefRan;
});

it.each([
  ['javascript://%0Awindow.externalHrefRan=true', 'javascript:'],
  ['JAVASCRIPT://%0Awindow.externalHrefRan=true', 'javascript:'],
  ['data://text/html,external', 'data:'],
  ['file:///etc/hosts', 'file:'],
])('does not open %s from router.push', async (href, protocol) => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});

  await renderRouter({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    index: () => null,
  });
  await act(() => router.push(href));
  jest.useRealTimers();

  expect(openURL).not.toHaveBeenCalled();
  expect(consoleWarn).toHaveBeenCalledWith(
    `Expo Router blocked a "${protocol}" URL because navigation does not allow this URL scheme. Use an http:, https: or app URL.`
  );
});

it('does not run a javascript: URL from router.replace', async () => {
  window.history.replaceState(null, '', '/');
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});

  await renderRouter({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    index: () => null,
  });
  await act(() => router.replace('javascript://%0Awindow.externalHrefRan=true'));
  jest.useRealTimers();
  // jsdom runs a `javascript:` navigation in a later task.
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(window.externalHrefRan).toBe(undefined);
  expect(window.location.href).toBe('http://localhost/');
  expect(consoleWarn).toHaveBeenCalledWith(
    'Expo Router blocked a "javascript:" URL because navigation does not allow this URL scheme. Use an http:, https: or app URL.'
  );
});

it('does not run a javascript: URL from Redirect', async () => {
  window.history.replaceState(null, '', '/gate');
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  await renderRouter(
    {
      _layout: () => <Stack screenOptions={{ headerShown: false }} />,
      gate: () => <Redirect href="javascript://%0Awindow.externalHrefRan=true" />,
    },
    { initialUrl: '/gate' }
  );
  jest.useRealTimers();
  // jsdom runs a `javascript:` navigation in a later task.
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(window.externalHrefRan).toBe(undefined);
  expect(window.location.href).toBe('http://localhost/gate');
});

it('does not open a javascript: URL when a Link is clicked', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  await renderRouter({
    _layout: () => <Stack screenOptions={{ headerShown: false }} />,
    index: () => (
      <Link href="javascript://%0Awindow.externalHrefRan=true">
        {createElement('Text', null, 'Open')}
      </Link>
    ),
  });
  await fireEvent(screen.getByText('Open'), 'click', {
    button: 0,
    currentTarget: { target: '' },
    preventDefault: jest.fn(),
  });
  jest.useRealTimers();

  expect(openURL).not.toHaveBeenCalled();
});
